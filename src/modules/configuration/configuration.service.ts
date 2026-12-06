import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { DEFAULT_OWNER_ID } from '../../common/constants.js';
import { DateTimeService } from '../../common/services/date-time.service.js';
import { fromWallClock } from '../../common/utils/datetime.util.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { RuntimeSettings } from '../../config/runtime-settings.js';
import { CalendarSyncService } from '../google-calendar/services/calendar-sync.service.js';
import { MealAssignment } from '../meal-assignments/schemas/meal-assignment.schema.js';
import { TaskGeneratorService } from '../preparation-tasks/task-generator.service.js';
import { ConfigurationDto, ConfigurationUpdateResultDto } from './dto/configuration.dto.js';
import { UpdateConfigurationDto } from './dto/update-configuration.dto.js';
import { AppSettings, AppSettingsDocument } from './schemas/app-settings.schema.js';

@Injectable()
export class ConfigurationService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ConfigurationService.name);

  constructor(
    @InjectModel(AppSettings.name)
    private readonly settingsModel: Model<AppSettings>,
    @InjectModel(MealAssignment.name)
    private readonly assignmentModel: Model<MealAssignment>,
    private readonly runtime: RuntimeSettings,
    private readonly config: AppConfigService,
    private readonly dateTime: DateTimeService,
    private readonly taskGenerator: TaskGeneratorService,
    private readonly calendarSync: CalendarSyncService,
  ) {}

  private get ownerId(): Types.ObjectId {
    return new Types.ObjectId(DEFAULT_OWNER_ID);
  }

  /**
   * Al arrancar se cargan las preferencias guardadas. Hasta que esto ocurre,
   * la aplicacion usa los valores del entorno.
   */
  async onApplicationBootstrap(): Promise<void> {
    try {
      const settings = await this.loadOrSeed();
      this.applyToRuntime(settings);

      this.logger.log(
        `Preferencias cargadas: zona ${settings.timezone}, comidas a las ` +
          `${settings.mealTimes.breakfast}/${settings.mealTimes.lunch}/${settings.mealTimes.dinner}`,
      );
    } catch (error) {
      // Si la base no responde al arrancar, se sigue con el entorno.
      this.logger.warn(
        'No se pudieron cargar las preferencias guardadas, se usan las del entorno: ' +
          (error instanceof Error ? error.message : String(error)),
      );
    }
  }

  /** Lee las preferencias, creandolas desde el entorno la primera vez. */
  private async loadOrSeed(): Promise<AppSettingsDocument> {
    const defaults = this.config.environmentDefaults;

    return this.settingsModel
      .findOneAndUpdate(
        { ownerId: this.ownerId },
        {
          $setOnInsert: {
            ownerId: this.ownerId,
            timezone: defaults.timezone,
            mealTimes: defaults.mealTimes,
            mealDurationMinutes: defaults.mealDurationMinutes,
            taskDurationMinutes: defaults.taskDurationMinutes,
          },
        },
        { returnDocument: 'after', upsert: true },
      )
      .exec();
  }

  private applyToRuntime(settings: AppSettingsDocument): void {
    this.runtime.replace({
      timezone: settings.timezone,
      mealTimes: {
        breakfast: settings.mealTimes.breakfast,
        lunch: settings.mealTimes.lunch,
        dinner: settings.mealTimes.dinner,
      },
      mealDurationMinutes: settings.mealDurationMinutes,
      taskDurationMinutes: settings.taskDurationMinutes,
    });
  }

  async get(): Promise<ConfigurationDto> {
    const settings = await this.loadOrSeed();
    const environmentDefaults = this.config.environmentDefaults;

    const current = {
      timezone: settings.timezone,
      mealTimes: settings.mealTimes,
      mealDurationMinutes: settings.mealDurationMinutes,
      taskDurationMinutes: settings.taskDurationMinutes,
    };

    return {
      current,
      environmentDefaults,
      customized: JSON.stringify(current) !== JSON.stringify(environmentDefaults),
    };
  }

  /**
   * Guarda las preferencias.
   *
   * Cambiar la zona horaria obliga a recalcular los instantes derivados: el dia
   * y la hora de pared son el dato de negocio, y `startAt` y `scheduledAt` son
   * una conversion. Sin recalcular, una comida planificada "el miercoles a las
   * 13:00" seguiria apuntando al instante de la zona anterior.
   */
  async update(dto: UpdateConfigurationDto): Promise<ConfigurationUpdateResultDto> {
    const settings = await this.loadOrSeed();

    const previousTimezone = settings.timezone;
    const previousTaskDuration = settings.taskDurationMinutes;

    if (dto.timezone) settings.timezone = dto.timezone;
    if (dto.mealTimes) {
      settings.mealTimes = {
        breakfast: dto.mealTimes.breakfast ?? settings.mealTimes.breakfast,
        lunch: dto.mealTimes.lunch ?? settings.mealTimes.lunch,
        dinner: dto.mealTimes.dinner ?? settings.mealTimes.dinner,
      };
    }
    if (dto.mealDurationMinutes !== undefined) {
      settings.mealDurationMinutes = dto.mealDurationMinutes;
    }
    if (dto.taskDurationMinutes !== undefined) {
      settings.taskDurationMinutes = dto.taskDurationMinutes;
    }

    await settings.save();
    this.applyToRuntime(settings);

    const timezoneChanged = settings.timezone !== previousTimezone;
    const taskDurationChanged = settings.taskDurationMinutes !== previousTaskDuration;

    let recalculatedMeals = 0;
    let recalculatedTasks = 0;

    if (timezoneChanged) {
      recalculatedMeals = await this.recalculateMealInstants(settings.timezone);
      this.logger.log(
        `Zona horaria cambiada de ${previousTimezone} a ${settings.timezone}: ` +
          `${recalculatedMeals} comidas recalculadas`,
      );
    }

    if (timezoneChanged || taskDurationChanged) {
      recalculatedTasks = await this.regeneratePendingTasks();
    }

    if (timezoneChanged || taskDurationChanged) {
      // Los eventos del calendario quedaron en el instante anterior.
      this.calendarSync.triggerBackgroundSync('configuracion actualizada');
    }

    return {
      configuration: await this.get(),
      recalculatedMeals,
      recalculatedTasks,
    };
  }

  /**
   * Recalcula `startAt` de todas las comidas a partir de su dia y hora locales,
   * que no cambian. Se procesan todas, incluidas las pasadas: el instante es un
   * valor derivado y dejarlo mal convertido no aporta nada.
   */
  private async recalculateMealInstants(timezone: string): Promise<number> {
    const assignments = await this.assignmentModel
      .find({ ownerId: this.ownerId })
      .select('date startTime startAt')
      .exec();

    let updated = 0;

    for (const assignment of assignments) {
      const startAt = fromWallClock(assignment.date, assignment.startTime, timezone)
        .toUTC()
        .toJSDate();

      if (startAt.getTime() === assignment.startAt.getTime()) continue;

      await this.assignmentModel
        .updateOne({ _id: assignment._id }, { $set: { startAt } })
        .exec();
      updated += 1;
    }

    return updated;
  }

  /** Vuelve a calcular las tareas pendientes de todas las comidas. */
  private async regeneratePendingTasks(): Promise<number> {
    const assignments = await this.assignmentModel
      .find({ ownerId: this.ownerId })
      .select('_id')
      .exec();

    let touched = 0;

    for (const assignment of assignments) {
      const result = await this.taskGenerator.syncForAssignment(assignment._id);
      touched += result.created + result.updated;
    }

    return touched;
  }

  /** Vuelve a los valores del archivo .env. */
  async resetToEnvironment(): Promise<ConfigurationUpdateResultDto> {
    const defaults = this.config.environmentDefaults;

    return this.update({
      timezone: defaults.timezone,
      mealTimes: defaults.mealTimes,
      mealDurationMinutes: defaults.mealDurationMinutes,
      taskDurationMinutes: defaults.taskDurationMinutes,
    });
  }

  /** Zona horaria en uso, para quien la necesite sin pasar por la config. */
  get timezone(): string {
    return this.dateTime.zone;
  }
}
