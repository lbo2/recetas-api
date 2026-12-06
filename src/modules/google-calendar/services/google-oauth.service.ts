import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { google } from 'googleapis';
import { randomBytes } from 'node:crypto';
import { AppConfigService } from '../../../config/app-config.service.js';

export type AuthorizedClient = InstanceType<typeof google.auth.OAuth2>;

export interface ExchangedCredentials {
  accessToken: string;
  refreshToken?: string | null;
  expiresAt: Date | null;
  scope: string | null;
  email: string | null;
}

/**
 * Permisos solicitados, al minimo necesario:
 *
 *  - `calendar.events` para crear, actualizar y borrar los eventos propios.
 *  - `calendar.readonly` para poder listar los calendarios y que el usuario
 *    elija donde sincronizar.
 *  - `openid` y `email` solo para mostrar con que cuenta quedo conectado.
 */
const SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.readonly',
];

/** Un intento de autorizacion caduca a los diez minutos. */
const STATE_TTL_MS = 10 * 60 * 1000;

/**
 * Maneja el flujo OAuth 2.0 con Google: construye la URL de autorizacion,
 * canjea el codigo por tokens y entrega clientes autorizados.
 *
 * El client secret y el refresh token viven solo aqui y en la base de datos
 * cifrada; nunca salen hacia el frontend.
 */
@Injectable()
export class GoogleOAuthService {
  private readonly logger = new Logger(GoogleOAuthService.name);

  /**
   * Parametros `state` emitidos y todavia validos, para impedir que un tercero
   * complete el flujo con un codigo ajeno (CSRF). Se guardan en memoria porque
   * su vida util es de minutos y la aplicacion corre en un solo proceso; con
   * varias instancias habria que moverlos a un almacen compartido.
   */
  private readonly pendingStates = new Map<string, number>();

  constructor(private readonly config: AppConfigService) {}

  get isConfigured(): boolean {
    return this.config.isGoogleConfigured;
  }

  get scopes(): string[] {
    return [...SCOPES];
  }

  private assertConfigured(): void {
    if (this.isConfigured) return;

    throw new ServiceUnavailableException({
      message:
        'La integracion con Google Calendar no esta configurada. Faltan GOOGLE_CLIENT_ID, ' +
        'GOOGLE_CLIENT_SECRET o GOOGLE_REDIRECT_URI en el entorno del servidor.',
      code: 'GOOGLE_NOT_CONFIGURED',
    });
  }

  private createClient(): AuthorizedClient {
    this.assertConfigured();
    const { clientId, clientSecret, redirectUri } = this.config.google;

    return new google.auth.OAuth2(clientId, clientSecret, redirectUri);
  }

  /** URL a la que hay que enviar al usuario para que autorice la aplicacion. */
  buildAuthUrl(): { url: string; state: string } {
    const client = this.createClient();
    const state = randomBytes(24).toString('base64url');

    this.rememberState(state);

    const url = client.generateAuthUrl({
      access_type: 'offline',
      scope: SCOPES,
      state,
      include_granted_scopes: true,
      /*
       * `consent` fuerza la pantalla de permisos en cada conexion. Es
       * deliberado: Google entrega el refresh token solo la primera vez que el
       * usuario autoriza, y sin el no se puede renovar el acceso. Al reconectar
       * una cuenta ya autorizada antes, sin esto llegaria un access token que
       * caduca en una hora y la sincronizacion dejaria de funcionar.
       */
      prompt: 'consent',
    });

    return { url, state };
  }

  private rememberState(state: string): void {
    const now = Date.now();

    // Se aprovecha para descartar los caducados.
    for (const [key, expiresAt] of this.pendingStates) {
      if (expiresAt <= now) this.pendingStates.delete(key);
    }

    this.pendingStates.set(state, now + STATE_TTL_MS);
  }

  /** Valida y consume el `state` recibido en la vuelta de Google. */
  consumeState(state: string | undefined): void {
    if (!state) {
      throw new BadRequestException({
        message: 'La respuesta de Google no incluye el parametro de seguridad.',
        code: 'OAUTH_STATE_MISSING',
      });
    }

    const expiresAt = this.pendingStates.get(state);
    this.pendingStates.delete(state);

    if (!expiresAt || expiresAt <= Date.now()) {
      throw new BadRequestException({
        message:
          'El intento de autorizacion no es valido o ya caduco. Vuelve a iniciar la conexion.',
        code: 'OAUTH_STATE_INVALID',
      });
    }
  }

  /** Canjea el codigo de autorizacion por los tokens de acceso. */
  async exchangeCode(code: string): Promise<ExchangedCredentials> {
    const client = this.createClient();

    try {
      const { tokens } = await client.getToken(code);

      if (!tokens.access_token) {
        throw new BadRequestException({
          message: 'Google no devolvio un token de acceso.',
          code: 'OAUTH_NO_ACCESS_TOKEN',
        });
      }

      let email: string | null = null;
      try {
        const info = await client.getTokenInfo(tokens.access_token);
        email = info.email ?? null;
      } catch {
        // Saber el correo es util pero no imprescindible para sincronizar.
        this.logger.warn('No se pudo obtener el correo de la cuenta conectada');
      }

      return {
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token ?? null,
        expiresAt: tokens.expiry_date ? new Date(tokens.expiry_date) : null,
        scope: tokens.scope ?? null,
        email,
      };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;

      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Fallo el canje del codigo de autorizacion: ${message}`);

      throw new BadRequestException({
        message: 'Google rechazo el codigo de autorizacion. Vuelve a intentar la conexion.',
        code: 'OAUTH_EXCHANGE_FAILED',
      });
    }
  }

  /**
   * Cliente listo para llamar a la API. Si el access token esta vencido,
   * googleapis lo renueva con el refresh token y emite `tokens`; el callback
   * recibe el token nuevo para volver a guardarlo cifrado.
   */
  createAuthorizedClient(
    credentials: { accessToken: string | null; refreshToken: string | null; expiresAt: Date | null },
    onTokensRefreshed: (tokens: { accessToken?: string; expiresAt: Date | null }) => void,
  ): AuthorizedClient {
    const client = this.createClient();

    client.setCredentials({
      access_token: credentials.accessToken ?? undefined,
      refresh_token: credentials.refreshToken ?? undefined,
      expiry_date: credentials.expiresAt ? credentials.expiresAt.getTime() : undefined,
    });

    client.on('tokens', (tokens) => {
      onTokensRefreshed({
        accessToken: tokens.access_token ?? undefined,
        expiresAt: tokens.expiry_date ? new Date(tokens.expiry_date) : null,
      });
    });

    return client;
  }

  /** Revoca el acceso en Google al desconectar la cuenta. */
  async revoke(token: string): Promise<void> {
    const client = this.createClient();

    try {
      await client.revokeToken(token);
    } catch (error) {
      // Si Google ya lo habia invalidado, desconectar localmente es suficiente.
      this.logger.warn(
        `No se pudo revocar el token en Google: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
