import { plainToInstance, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  Min,
  MinLength,
  validateSync,
} from 'class-validator';

export enum NodeEnv {
  Development = 'development',
  Production = 'production',
  Test = 'test',
}

/**
 * Esquema de las variables de entorno. La validacion se ejecuta al arrancar la
 * aplicacion: si falta una variable obligatoria el proceso no levanta, en lugar
 * de fallar mas tarde con un error poco descriptivo.
 */
export class EnvironmentVariables {
  @IsEnum(NodeEnv)
  @IsOptional()
  NODE_ENV: NodeEnv = NodeEnv.Development;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(65535)
  @IsOptional()
  PORT: number = 3000;

  @IsString()
  @IsOptional()
  API_PREFIX: string = 'api';

  /**
   * Interfaz en la que escucha el servidor. Detras de un proxy inverso conviene
   * `127.0.0.1`, para que la API no quede accesible directamente desde
   * internet en su puerto.
   */
  @IsString()
  @IsOptional()
  HOST: string = '0.0.0.0';

  /**
   * Numero de proxies de confianza delante de la aplicacion. Con un nginx por
   * delante se pone 1, y asi los logs registran la IP real del cliente en lugar
   * de la del proxy.
   */
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10)
  @IsOptional()
  TRUST_PROXY_HOPS: number = 0;

  /** Lista separada por comas; usar '*' para permitir cualquier origen. */
  @IsString()
  @IsOptional()
  CORS_ORIGINS: string = 'http://localhost:4200';

  @IsString()
  @MinLength(1)
  MONGODB_URI!: string;

  /**
   * Crear los indices al arrancar. Conviene en desarrollo; en produccion se
   * desactiva y se ejecuta `npm run indexes:sync` en cada despliegue, para no
   * reconstruirlos en cada reinicio. Si se deja vacio, se activa salvo en
   * produccion.
   */
  @Type(() => Boolean)
  @IsBoolean()
  @IsOptional()
  MONGODB_AUTO_INDEX?: boolean;

  @IsString()
  @IsOptional()
  APP_TIMEZONE: string = 'America/Santiago';

  @Type(() => Number)
  @IsInt()
  @Min(5)
  @IsOptional()
  DEFAULT_MEAL_DURATION_MINUTES: number = 60;

  @Type(() => Number)
  @IsInt()
  @Min(5)
  @IsOptional()
  DEFAULT_TASK_DURATION_MINUTES: number = 15;

  @IsString()
  @IsOptional()
  DEFAULT_BREAKFAST_TIME: string = '08:30';

  @IsString()
  @IsOptional()
  DEFAULT_LUNCH_TIME: string = '13:00';

  @IsString()
  @IsOptional()
  DEFAULT_DINNER_TIME: string = '20:30';

  @Type(() => Boolean)
  @IsBoolean()
  @IsOptional()
  SWAGGER_ENABLED: boolean = true;

  /**
   * Base de los enlaces que la API construye hacia la interfaz: el retorno del
   * flujo OAuth de Google y el enlace a la receta de cada evento del
   * calendario.
   *
   * Tiene que ser absoluta y traer el esquema. `new URL()` rechaza
   * `recetas.midominio.cl`, y un valor asi hacia fallar el callback de Google
   * con un 500 justo despues de que el usuario autorizaba la aplicacion. Se
   * valida al arrancar para que el error aparezca en el despliegue y no ahi.
   */
  @IsUrl({ require_protocol: true, require_tld: false })
  @IsOptional()
  FRONTEND_URL: string = 'http://localhost:4200';

  // --- Google Calendar (opcional hasta configurar la integracion) ---

  @IsString()
  @IsOptional()
  GOOGLE_CLIENT_ID?: string;

  @IsString()
  @IsOptional()
  GOOGLE_CLIENT_SECRET?: string;

  @IsString()
  @IsOptional()
  GOOGLE_REDIRECT_URI?: string;

  /**
   * Clave de 32 bytes en hexadecimal (64 caracteres) usada para cifrar los
   * tokens de Google con AES-256-GCM.
   */
  @IsString()
  @IsOptional()
  TOKEN_ENCRYPTION_KEY?: string;

  @Type(() => Boolean)
  @IsBoolean()
  @IsOptional()
  GOOGLE_SYNC_AUTO: boolean = true;

  @IsString()
  @IsOptional()
  LOG_LEVEL: string = 'info';
}

export function validateEnv(config: Record<string, unknown>): EnvironmentVariables {
  const normalized: Record<string, unknown> = { ...config };

  // class-transformer convierte cualquier string no vacio a `true`; normalizamos
  // los booleanos antes de validar para respetar 'false'/'0'.
  for (const key of ['SWAGGER_ENABLED', 'GOOGLE_SYNC_AUTO', 'MONGODB_AUTO_INDEX']) {
    const raw = normalized[key];
    if (typeof raw === 'string') {
      normalized[key] = !['false', '0', 'no', 'off', ''].includes(raw.trim().toLowerCase());
    }
  }

  // Un string vacio en el .env debe tratarse como ausente para que aplique el default.
  for (const [key, value] of Object.entries(normalized)) {
    if (value === '') delete normalized[key];
  }

  const instance = plainToInstance(EnvironmentVariables, normalized, {
    enableImplicitConversion: false,
    exposeDefaultValues: true,
  });

  const errors = validateSync(instance, {
    skipMissingProperties: false,
    whitelist: false,
    forbidNonWhitelisted: false,
  });

  if (errors.length > 0) {
    const detail = errors
      .map((error) => Object.values(error.constraints ?? {}).join(', '))
      .join('\n  - ');
    throw new Error(`Configuracion de entorno invalida:\n  - ${detail}`);
  }

  return instance;
}
