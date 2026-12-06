import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { PinoLogger } from 'nestjs-pino';
import mongoose from 'mongoose';

export interface ErrorResponseBody {
  statusCode: number;
  error: string;
  message: string | string[];
  path: string;
  timestamp: string;
  /** Codigo estable para que el frontend distinga casos sin parsear mensajes. */
  code?: string;
  /**
   * Datos adicionales del error, cuando sirven para que el cliente reaccione.
   * Por ejemplo, el identificador del registro que ya existia en un conflicto
   * de duplicado, para poder usarlo en lugar de solo informar el fallo.
   */
  meta?: Record<string, unknown>;
}

interface MongoServerError extends Error {
  code?: number;
  keyValue?: Record<string, unknown>;
}

/**
 * Frase estandar de cada status. Se usa cuando la excepcion no trae una: el
 * nombre de la clase ("NotFoundException") no es informacion util para el
 * cliente.
 */
const REASON_PHRASES: Record<number, string> = {
  [HttpStatus.BAD_REQUEST]: 'Bad Request',
  [HttpStatus.UNAUTHORIZED]: 'Unauthorized',
  [HttpStatus.FORBIDDEN]: 'Forbidden',
  [HttpStatus.NOT_FOUND]: 'Not Found',
  [HttpStatus.CONFLICT]: 'Conflict',
  [HttpStatus.UNPROCESSABLE_ENTITY]: 'Unprocessable Entity',
  [HttpStatus.TOO_MANY_REQUESTS]: 'Too Many Requests',
  [HttpStatus.INTERNAL_SERVER_ERROR]: 'Internal Server Error',
  [HttpStatus.BAD_GATEWAY]: 'Bad Gateway',
  [HttpStatus.SERVICE_UNAVAILABLE]: 'Service Unavailable',
};

function reasonPhrase(status: number): string {
  return REASON_PHRASES[status] ?? 'Error';
}

/**
 * Traduce cualquier excepcion a una respuesta uniforme. Evita filtrar detalles
 * internos: los errores no controlados se registran completos y al cliente solo
 * se le devuelve un mensaje genarico con su status.
 */
@Injectable()
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(
    private readonly httpAdapterHost: HttpAdapterHost,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(AllExceptionsFilter.name);
  }

  catch(exception: unknown, host: ArgumentsHost): void {
    const { httpAdapter } = this.httpAdapterHost;
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<{ url?: string; method?: string }>();
    const path = httpAdapter.getRequestUrl(request) ?? request.url ?? '';

    const body = this.toResponseBody(exception, path);

    if (body.statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(
        { err: exception, path, method: request.method },
        'Error no controlado al procesar la solicitud',
      );
    } else {
      this.logger.warn(
        { statusCode: body.statusCode, code: body.code, path, method: request.method, message: body.message },
        'Solicitud rechazada',
      );
    }

    httpAdapter.reply(ctx.getResponse(), body, body.statusCode);
  }

  private toResponseBody(exception: unknown, path: string): ErrorResponseBody {
    const timestamp = new Date().toISOString();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const response = exception.getResponse();
      const { message, error } =
        typeof response === 'string'
          ? { message: response, error: reasonPhrase(status) }
          : {
              message:
                (response as { message?: string | string[] }).message ?? exception.message,
              error: (response as { error?: string }).error ?? reasonPhrase(status),
            };

      return {
        statusCode: status,
        error,
        message,
        code: (response as { code?: string }).code,
        meta: (response as { meta?: Record<string, unknown> }).meta,
        path,
        timestamp,
      };
    }

    if (exception instanceof mongoose.Error.CastError) {
      return {
        statusCode: HttpStatus.BAD_REQUEST,
        error: 'Bad Request',
        message: `El valor "${String(exception.value)}" no es valido para el campo "${exception.path}".`,
        code: 'INVALID_IDENTIFIER',
        path,
        timestamp,
      };
    }

    if (exception instanceof mongoose.Error.ValidationError) {
      return {
        statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
        error: 'Unprocessable Entity',
        message: Object.values(exception.errors).map((error) => error.message),
        code: 'SCHEMA_VALIDATION_FAILED',
        path,
        timestamp,
      };
    }

    const mongoError = exception as MongoServerError;
    if (mongoError?.name === 'MongoServerError' && mongoError.code === 11000) {
      const fields = Object.keys(mongoError.keyValue ?? {}).join(', ');
      return {
        statusCode: HttpStatus.CONFLICT,
        error: 'Conflict',
        message: fields
          ? `Ya existe un registro con el mismo valor en: ${fields}.`
          : 'Ya existe un registro con los mismos datos.',
        code: 'DUPLICATE_KEY',
        path,
        timestamp,
      };
    }

    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      error: 'Internal Server Error',
      message: 'Ocurrio un error inesperado al procesar la solicitud.',
      code: 'INTERNAL_ERROR',
      path,
      timestamp,
    };
  }
}
