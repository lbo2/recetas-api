import { Injectable } from '@nestjs/common';

/** Ajustes que el usuario puede cambiar en caliente. */
export interface RuntimeSettingsValues {
  timezone?: string;
  mealTimes?: { breakfast: string; lunch: string; dinner: string };
  mealDurationMinutes?: number;
  taskDurationMinutes?: number;
}

/**
 * Valores que sobreescriben al entorno en tiempo de ejecucion.
 *
 * Las variables del `.env` son el punto de partida; lo que el usuario guarda en
 * la pantalla de configuracion se persiste en MongoDB y se refleja aqui. Es un
 * contenedor sin dependencias a proposito: `AppConfigService` lo consulta y
 * `ConfigurationService` lo actualiza, sin que ninguno de los dos dependa del
 * otro.
 */
@Injectable()
export class RuntimeSettings {
  private values: RuntimeSettingsValues = {};

  get current(): RuntimeSettingsValues {
    return this.values;
  }

  replace(values: RuntimeSettingsValues): void {
    this.values = { ...values };
  }

  clear(): void {
    this.values = {};
  }
}
