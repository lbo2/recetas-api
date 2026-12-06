import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EnvironmentVariables, NodeEnv } from './env.validation.js';
import { RuntimeSettings } from './runtime-settings.js';

/**
 * Acceso tipado a la configuracion. El resto de la aplicacion nunca lee
 * `process.env` directamente.
 *
 * Para los ajustes que el usuario puede editar (zona horaria, horarios por
 * defecto y duraciones) el valor guardado en la base manda sobre el del
 * entorno, que queda como punto de partida.
 */
@Injectable()
export class AppConfigService {
  constructor(
    private readonly config: ConfigService<EnvironmentVariables, true>,
    private readonly runtime: RuntimeSettings,
  ) {}

  private get<K extends keyof EnvironmentVariables>(key: K): EnvironmentVariables[K] {
    return this.config.get(key, { infer: true });
  }

  get nodeEnv(): NodeEnv {
    return this.get('NODE_ENV');
  }

  get isProduction(): boolean {
    return this.nodeEnv === NodeEnv.Production;
  }

  get port(): number {
    return Number(this.get('PORT'));
  }

  get apiPrefix(): string {
    return this.get('API_PREFIX');
  }

  get host(): string {
    return this.get('HOST');
  }

  get trustProxyHops(): number {
    return Number(this.get('TRUST_PROXY_HOPS'));
  }

  get corsOrigins(): string[] | true {
    const raw = this.get('CORS_ORIGINS');
    if (raw.trim() === '*') return true;
    return raw
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0);
  }

  get mongodbUri(): string {
    return this.get('MONGODB_URI');
  }

  /**
   * Si Mongoose crea los indices al arrancar. Sin valor explicito, se activa
   * salvo en produccion, donde se crean con `npm run indexes:sync`.
   */
  get mongodbAutoIndex(): boolean {
    return this.get('MONGODB_AUTO_INDEX') ?? !this.isProduction;
  }

  get timezone(): string {
    return this.runtime.current.timezone ?? this.get('APP_TIMEZONE');
  }

  /** Zona horaria del entorno, ignorando lo que el usuario haya guardado. */
  get timezoneFromEnv(): string {
    return this.get('APP_TIMEZONE');
  }

  get defaultMealDurationMinutes(): number {
    return (
      this.runtime.current.mealDurationMinutes ?? Number(this.get('DEFAULT_MEAL_DURATION_MINUTES'))
    );
  }

  get defaultTaskDurationMinutes(): number {
    return (
      this.runtime.current.taskDurationMinutes ?? Number(this.get('DEFAULT_TASK_DURATION_MINUTES'))
    );
  }

  get defaultMealTimes(): Record<'breakfast' | 'lunch' | 'dinner', string> {
    return (
      this.runtime.current.mealTimes ?? {
        breakfast: this.get('DEFAULT_BREAKFAST_TIME'),
        lunch: this.get('DEFAULT_LUNCH_TIME'),
        dinner: this.get('DEFAULT_DINNER_TIME'),
      }
    );
  }

  /** Valores del entorno, que son los de partida si no hay nada guardado. */
  get environmentDefaults(): {
    timezone: string;
    mealTimes: Record<'breakfast' | 'lunch' | 'dinner', string>;
    mealDurationMinutes: number;
    taskDurationMinutes: number;
  } {
    return {
      timezone: this.get('APP_TIMEZONE'),
      mealTimes: {
        breakfast: this.get('DEFAULT_BREAKFAST_TIME'),
        lunch: this.get('DEFAULT_LUNCH_TIME'),
        dinner: this.get('DEFAULT_DINNER_TIME'),
      },
      mealDurationMinutes: Number(this.get('DEFAULT_MEAL_DURATION_MINUTES')),
      taskDurationMinutes: Number(this.get('DEFAULT_TASK_DURATION_MINUTES')),
    };
  }

  get swaggerEnabled(): boolean {
    return Boolean(this.get('SWAGGER_ENABLED'));
  }

  get frontendUrl(): string {
    return this.get('FRONTEND_URL');
  }

  get logLevel(): string {
    return this.get('LOG_LEVEL');
  }

  get google(): {
    clientId?: string;
    clientSecret?: string;
    redirectUri?: string;
    autoSync: boolean;
  } {
    return {
      clientId: this.get('GOOGLE_CLIENT_ID'),
      clientSecret: this.get('GOOGLE_CLIENT_SECRET'),
      redirectUri: this.get('GOOGLE_REDIRECT_URI'),
      autoSync: Boolean(this.get('GOOGLE_SYNC_AUTO')),
    };
  }

  /** `true` solo si estan presentes las tres credenciales de OAuth. */
  get isGoogleConfigured(): boolean {
    const { clientId, clientSecret, redirectUri } = this.google;
    return Boolean(clientId && clientSecret && redirectUri);
  }

  get tokenEncryptionKey(): string | undefined {
    return this.get('TOKEN_ENCRYPTION_KEY');
  }
}
