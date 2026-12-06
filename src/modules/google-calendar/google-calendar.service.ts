import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { calendar_v3, google } from 'googleapis';
import { Model, Types } from 'mongoose';
import { DEFAULT_OWNER_ID } from '../../common/constants.js';
import { ConnectionStatus } from '../../common/enums/index.js';
import { DateTimeService } from '../../common/services/date-time.service.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { ConnectionStatusDto } from './dto/connection-status.dto.js';
import {
  GoogleCalendarConnection,
  GoogleCalendarConnectionDocument,
} from './schemas/google-calendar-connection.schema.js';
import { ExchangedCredentials, GoogleOAuthService } from './services/google-oauth.service.js';
import { TokenCipherService } from './services/token-cipher.service.js';

export interface CalendarClient {
  api: calendar_v3.Calendar;
  calendarId: string;
}

export interface AvailableCalendar {
  id: string;
  summary: string;
  description?: string | null;
  timeZone?: string | null;
  primary: boolean;
  accessRole: string;
  backgroundColor?: string | null;
}

interface GoogleApiError extends Error {
  code?: number | string;
  response?: { data?: { error?: string; error_description?: string } };
}

/** Errores que indican que las credenciales guardadas ya no sirven. */
function isAuthError(error: unknown): boolean {
  const apiError = error as GoogleApiError;
  const code = Number(apiError?.code);
  const googleError = apiError?.response?.data?.error;

  return (
    code === 401 ||
    googleError === 'invalid_grant' ||
    googleError === 'invalid_token' ||
    /invalid_grant/i.test(apiError?.message ?? '')
  );
}

/**
 * Administra la conexion con Google Calendar: estado, calendarios disponibles,
 * calendario seleccionado y desconexion.
 *
 * Es el unico punto donde se descifran los tokens, y los entrega envueltos en
 * un cliente de la API; ningun otro servicio los ve.
 */
@Injectable()
export class GoogleCalendarService {
  private readonly logger = new Logger(GoogleCalendarService.name);

  constructor(
    @InjectModel(GoogleCalendarConnection.name)
    private readonly connectionModel: Model<GoogleCalendarConnection>,
    private readonly oauth: GoogleOAuthService,
    private readonly cipher: TokenCipherService,
    private readonly dateTime: DateTimeService,
    private readonly config: AppConfigService,
  ) {}

  private get ownerId(): Types.ObjectId {
    return new Types.ObjectId(DEFAULT_OWNER_ID);
  }

  /** Conexion del dueno, sin los tokens. */
  async findConnection(): Promise<GoogleCalendarConnectionDocument | null> {
    return this.connectionModel.findOne({ ownerId: this.ownerId }).exec();
  }

  /** Conexion incluyendo los tokens cifrados. Solo para uso interno. */
  private async findConnectionWithTokens(): Promise<GoogleCalendarConnectionDocument | null> {
    return this.connectionModel
      .findOne({ ownerId: this.ownerId })
      .select('+accessTokenEncrypted +refreshTokenEncrypted')
      .exec();
  }

  /** Estado para el frontend. No incluye ningun token. */
  async getStatus(): Promise<ConnectionStatusDto> {
    const connection = await this.findConnection();

    return {
      configured: this.oauth.isConfigured && this.cipher.isConfigured,
      status: connection?.status ?? ConnectionStatus.Disconnected,
      googleEmail: connection?.googleEmail ?? null,
      calendarId: connection?.calendarId ?? null,
      calendarSummary: connection?.calendarSummary ?? null,
      autoSync: connection?.autoSync ?? this.config.google.autoSync,
      lastSyncAt: connection?.lastSyncAt ?? null,
      lastError: connection?.lastError ?? null,
      timezone: this.dateTime.zone,
      mealDurationMinutes: this.config.defaultMealDurationMinutes,
      taskDurationMinutes: this.config.defaultTaskDurationMinutes,
      defaultMealTimes: this.config.defaultMealTimes,
    };
  }

  /** URL de autorizacion para iniciar la conexion. */
  buildAuthUrl(): { url: string } {
    // Se comprueba la clave de cifrado antes de empezar: no tiene sentido
    // pedirle permisos al usuario si despues no se podran guardar los tokens.
    if (!this.cipher.isConfigured) {
      this.cipher.encrypt('comprobacion');
    }

    return { url: this.oauth.buildAuthUrl().url };
  }

  consumeState(state: string | undefined): void {
    this.oauth.consumeState(state);
  }

  /** Canjea el codigo de autorizacion. El client secret no sale de aqui. */
  async exchangeCode(code: string): Promise<ExchangedCredentials> {
    return this.oauth.exchangeCode(code);
  }

  /** Guarda las credenciales obtenidas y deja la conexion operativa. */
  async completeConnection(
    credentials: ExchangedCredentials,
  ): Promise<GoogleCalendarConnectionDocument> {
    const existing = await this.findConnectionWithTokens();

    // Google entrega el refresh token solo en la primera autorizacion; si esta
    // reconexion no lo trae, se conserva el que ya estaba guardado.
    const refreshTokenEncrypted = credentials.refreshToken
      ? this.cipher.encrypt(credentials.refreshToken)
      : (existing?.refreshTokenEncrypted ?? null);

    const connection = await this.connectionModel
      .findOneAndUpdate(
        { ownerId: this.ownerId },
        {
          $set: {
            ownerId: this.ownerId,
            googleEmail: credentials.email,
            accessTokenEncrypted: this.cipher.encrypt(credentials.accessToken),
            refreshTokenEncrypted,
            accessTokenExpiresAt: credentials.expiresAt,
            scope: credentials.scope,
            status: ConnectionStatus.Connected,
            lastError: null,
          },
          $setOnInsert: {
            // Se parte por el calendario principal; el usuario puede cambiarlo.
            calendarId: 'primary',
            calendarSummary: 'Calendario principal',
            autoSync: this.config.google.autoSync,
          },
        },
        { returnDocument: 'after', upsert: true },
      )
      .exec();

    this.logger.log(`Cuenta de Google conectada: ${credentials.email ?? '(correo desconocido)'}`);

    if (!refreshTokenEncrypted) {
      this.logger.warn(
        'La autorizacion no incluyo refresh token: el acceso caducara en una hora. ' +
          'Hay que revocar el acceso en la cuenta de Google y volver a conectar.',
      );
    }

    return connection;
  }

  /** Cliente de la API con el calendario seleccionado. */
  async getCalendarClient(): Promise<CalendarClient> {
    const connection = await this.findConnectionWithTokens();

    if (!connection || connection.status === ConnectionStatus.Disconnected) {
      throw new ConflictException({
        message: 'No hay una cuenta de Google conectada.',
        code: 'GOOGLE_NOT_CONNECTED',
      });
    }

    if (connection.status === ConnectionStatus.NeedsReauth) {
      throw new ConflictException({
        message: 'La autorizacion con Google caduco. Vuelve a conectar la cuenta.',
        code: 'GOOGLE_NEEDS_REAUTH',
      });
    }

    if (!connection.refreshTokenEncrypted && !connection.accessTokenEncrypted) {
      throw new ConflictException({
        message: 'La conexion con Google no tiene credenciales guardadas.',
        code: 'GOOGLE_NEEDS_REAUTH',
      });
    }

    const client = this.oauth.createAuthorizedClient(
      {
        accessToken: connection.accessTokenEncrypted
          ? this.cipher.decrypt(connection.accessTokenEncrypted)
          : null,
        refreshToken: connection.refreshTokenEncrypted
          ? this.cipher.decrypt(connection.refreshTokenEncrypted)
          : null,
        expiresAt: connection.accessTokenExpiresAt ?? null,
      },
      (tokens) => {
        if (!tokens.accessToken) return;

        // La renovacion ocurre dentro de googleapis; aqui solo se persiste el
        // token nuevo, cifrado. No se espera el resultado para no bloquear la
        // llamada en curso.
        void this.connectionModel
          .updateOne(
            { ownerId: this.ownerId },
            {
              $set: {
                accessTokenEncrypted: this.cipher.encrypt(tokens.accessToken),
                accessTokenExpiresAt: tokens.expiresAt,
              },
            },
          )
          .exec()
          .catch((error: unknown) =>
            this.logger.error(
              'No se pudo guardar el token renovado: ' +
                (error instanceof Error ? error.message : String(error)),
            ),
          );
      },
    );

    return {
      api: google.calendar({ version: 'v3', auth: client }),
      calendarId: connection.calendarId ?? 'primary',
    };
  }

  /** Calendarios en los que el usuario puede escribir. */
  async listCalendars(): Promise<AvailableCalendar[]> {
    const { api } = await this.getCalendarClient();

    try {
      const response = await api.calendarList.list({ maxResults: 250, showHidden: false });

      return (response.data.items ?? [])
        // Sin permiso de escritura no se podrian crear los eventos.
        .filter((item) => item.accessRole === 'owner' || item.accessRole === 'writer')
        .map((item) => ({
          id: item.id ?? '',
          summary: item.summaryOverride ?? item.summary ?? '(sin nombre)',
          description: item.description ?? null,
          timeZone: item.timeZone ?? null,
          primary: item.primary === true,
          accessRole: item.accessRole ?? 'reader',
          backgroundColor: item.backgroundColor ?? null,
        }))
        .filter((item) => item.id.length > 0)
        .sort((a, b) => Number(b.primary) - Number(a.primary) || a.summary.localeCompare(b.summary));
    } catch (error) {
      await this.handleApiError(error);
      throw error;
    }
  }

  /** Cambia el calendario de destino. */
  async selectCalendar(calendarId: string): Promise<GoogleCalendarConnectionDocument> {
    const connection = await this.requireConnection();
    const calendars = await this.listCalendars();
    const chosen = calendars.find((calendar) => calendar.id === calendarId);

    if (!chosen) {
      throw new NotFoundException({
        message:
          `El calendario ${calendarId} no existe o no tienes permiso para escribir en el.`,
        code: 'CALENDAR_NOT_AVAILABLE',
      });
    }

    connection.calendarId = chosen.id;
    connection.calendarSummary = chosen.summary;
    connection.calendarTimeZone = chosen.timeZone ?? null;

    await connection.save();
    this.logger.log(`Calendario de destino: ${chosen.summary} (${chosen.id})`);

    return connection;
  }

  async setAutoSync(enabled: boolean): Promise<GoogleCalendarConnectionDocument> {
    const connection = await this.requireConnection();
    connection.autoSync = enabled;
    return connection.save();
  }

  /** Revoca el acceso en Google y borra las credenciales locales. */
  async disconnect(): Promise<void> {
    const connection = await this.findConnectionWithTokens();
    if (!connection) return;

    const token = connection.refreshTokenEncrypted ?? connection.accessTokenEncrypted;
    if (token) {
      await this.oauth.revoke(this.cipher.decrypt(token));
    }

    connection.set({
      accessTokenEncrypted: null,
      refreshTokenEncrypted: null,
      accessTokenExpiresAt: null,
      scope: null,
      status: ConnectionStatus.Disconnected,
      lastError: null,
    });

    await connection.save();
    this.logger.log('Cuenta de Google desconectada');
  }

  /** `true` si hay conexion operativa y la sincronizacion automatica esta activa. */
  async isAutoSyncEnabled(): Promise<boolean> {
    if (!this.oauth.isConfigured) return false;

    const connection = await this.findConnection();
    return (
      connection?.status === ConnectionStatus.Connected &&
      connection.autoSync &&
      this.config.google.autoSync
    );
  }

  async recordSyncRun(error?: string | null): Promise<void> {
    await this.connectionModel
      .updateOne(
        { ownerId: this.ownerId },
        {
          $set: {
            lastSyncAt: this.dateTime.toDate(this.dateTime.now()),
            lastError: error ?? null,
          },
        },
      )
      .exec();
  }

  /**
   * Traduce los errores de Google.
   *
   * Si el problema es de autorizacion, la conexion queda marcada para que el
   * usuario sepa que tiene que reconectar y se lanza un conflicto; cualquier
   * otro error se deja pasar para que lo trate quien llamo.
   */
  async handleApiError(error: unknown): Promise<void> {
    if (!isAuthError(error)) return;

    const detail =
      (error as GoogleApiError)?.response?.data?.error_description ??
      (error instanceof Error ? error.message : String(error));

    await this.connectionModel
      .updateOne(
        { ownerId: this.ownerId },
        { $set: { status: ConnectionStatus.NeedsReauth, lastError: detail } },
      )
      .exec();

    this.logger.error(`Google rechazo las credenciales: ${detail}`);

    throw new ConflictException({
      message: 'La autorizacion con Google caduco o fue revocada. Vuelve a conectar la cuenta.',
      code: 'GOOGLE_NEEDS_REAUTH',
    });
  }

  private async requireConnection(): Promise<GoogleCalendarConnectionDocument> {
    const connection = await this.findConnection();

    if (!connection || connection.status === ConnectionStatus.Disconnected) {
      throw new ConflictException({
        message: 'No hay una cuenta de Google conectada.',
        code: 'GOOGLE_NOT_CONNECTED',
      });
    }

    return connection;
  }
}
