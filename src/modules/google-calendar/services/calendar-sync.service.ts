import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { DEFAULT_OWNER_ID } from '../../../common/constants.js';
import { SyncStatus, TaskStatus } from '../../../common/enums/index.js';
import { DateTimeService } from '../../../common/services/date-time.service.js';
import { IsoDate } from '../../../common/utils/datetime.util.js';
import { AppConfigService } from '../../../config/app-config.service.js';
import { MealAssignment } from '../../meal-assignments/schemas/meal-assignment.schema.js';
import { PreparationTask } from '../../preparation-tasks/schemas/preparation-task.schema.js';
import { Recipe } from '../../recipes/schemas/recipe.schema.js';
import { SyncCountsDto, SyncReportDto, SyncRequestDto } from '../dto/index.js';
import { CalendarClient, GoogleCalendarService } from '../google-calendar.service.js';
import {
  CalendarEventBuilderService,
  CalendarEventPayload,
} from './calendar-event-builder.service.js';
import { CalendarDeletionQueueService } from './calendar-deletion-queue.service.js';

interface GoogleApiError extends Error {
  code?: number | string;
  errors?: { reason?: string }[];
}

/** Ventana por defecto: una semana atras y dos meses adelante. */
const DEFAULT_PAST_DAYS = 7;
const DEFAULT_FUTURE_DAYS = 60;

const RETRY_ATTEMPTS = 3;
const RETRY_BASE_DELAY_MS = 400;

function statusOf(error: unknown): number {
  return Number((error as GoogleApiError)?.code);
}

/** Errores temporales: tiene sentido reintentar. */
function isTransient(error: unknown): boolean {
  const status = statusOf(error);
  if (status === 429 || (status >= 500 && status < 600)) return true;

  const message = error instanceof Error ? error.message : String(error);
  return /ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|network/i.test(message);
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

const emptyCounts = (): SyncCountsDto => ({ created: 0, updated: 0, unchanged: 0, failed: 0 });

/**
 * Sincroniza las comidas y las tareas con Google Calendar.
 *
 * Todo ocurre en el backend. Las garantias que ofrece:
 *
 *  - **Idempotencia.** El identificador del evento se deriva del identificador
 *    del documento, de modo que reintentar nunca duplica. Si un evento ya
 *    existe, la operacion se convierte en una actualizacion.
 *  - **Reintentos.** Los errores temporales de Google (429 y 5xx) se reintentan
 *    con espera creciente, y lo que falle queda marcado para que una tarea
 *    programada lo vuelva a intentar mas tarde.
 *  - **Estado visible.** Cada comida y cada tarea guardan su estado de
 *    sincronizacion y el ultimo error, que el frontend muestra al usuario.
 */
@Injectable()
export class CalendarSyncService {
  private readonly logger = new Logger(CalendarSyncService.name);

  /** Evita que dos sincronizaciones se pisen. */
  private running = false;

  constructor(
    @InjectModel(MealAssignment.name)
    private readonly assignmentModel: Model<MealAssignment>,
    @InjectModel(PreparationTask.name)
    private readonly taskModel: Model<PreparationTask>,
    @InjectModel(Recipe.name)
    private readonly recipeModel: Model<Recipe>,
    private readonly googleCalendar: GoogleCalendarService,
    private readonly builder: CalendarEventBuilderService,
    private readonly deletions: CalendarDeletionQueueService,
    private readonly dateTime: DateTimeService,
    private readonly config: AppConfigService,
  ) {}

  private get ownerId(): Types.ObjectId {
    return new Types.ObjectId(DEFAULT_OWNER_ID);
  }

  /**
   * Sincronizacion completa de una ventana de fechas. Es la que dispara el
   * boton de sincronizar del frontend, y empuja todo sin saltarse nada.
   */
  async syncNow(request: SyncRequestDto = {}): Promise<SyncReportDto> {
    const today = this.dateTime.now();
    const from = request.from ?? today.minus({ days: DEFAULT_PAST_DAYS }).toFormat('yyyy-MM-dd');
    const to = request.to ?? today.plus({ days: DEFAULT_FUTURE_DAYS }).toFormat('yyyy-MM-dd');

    const client = await this.googleCalendar.getCalendarClient();
    const report: SyncReportDto = {
      from,
      to,
      meals: emptyCounts(),
      tasks: emptyCounts(),
      deleted: 0,
      errors: [],
      calendarId: client.calendarId,
    };

    report.deleted = await this.drainDeletions(client, report.errors);
    await this.syncMeals(client, from, to, report, { skipUnchanged: false });
    await this.syncTasks(client, from, to, report, { skipUnchanged: false });

    await this.googleCalendar.recordSyncRun(report.errors[0] ?? null);

    this.logger.log(
      `Sincronizacion ${from}..${to}: comidas ${report.meals.created}+${report.meals.updated}, ` +
        `tareas ${report.tasks.created}+${report.tasks.updated}, ${report.deleted} borradas, ` +
        `${report.meals.failed + report.tasks.failed} con error`,
    );

    return report;
  }

  /**
   * Sincronizacion en segundo plano tras un cambio en la planificacion. No
   * bloquea ni hace fallar la operacion del usuario: si Google no responde, lo
   * afectado queda marcado y la tarea programada lo reintenta.
   */
  triggerBackgroundSync(reason: string): void {
    if (this.running) return;

    void this.runBackgroundSync(reason).catch((error: unknown) =>
      this.logger.warn(
        `Sincronizacion en segundo plano (${reason}) no completada: ${errorMessage(error)}`,
      ),
    );
  }

  private async runBackgroundSync(reason: string): Promise<void> {
    if (!(await this.googleCalendar.isAutoSyncEnabled())) return;
    if (this.running) return;

    this.running = true;
    try {
      const today = this.dateTime.now();
      const from = today.minus({ days: DEFAULT_PAST_DAYS }).toFormat('yyyy-MM-dd');
      const to = today.plus({ days: DEFAULT_FUTURE_DAYS }).toFormat('yyyy-MM-dd');

      const client = await this.googleCalendar.getCalendarClient();
      const report: SyncReportDto = {
        from,
        to,
        meals: emptyCounts(),
        tasks: emptyCounts(),
        deleted: 0,
        errors: [],
        calendarId: client.calendarId,
      };

      report.deleted = await this.drainDeletions(client, report.errors);
      // En segundo plano se omite lo que ya esta al dia, para no gastar cuota
      // de la API en elementos que no cambiaron.
      await this.syncMeals(client, from, to, report, { skipUnchanged: true });
      await this.syncTasks(client, from, to, report, { skipUnchanged: true });

      const touched =
        report.meals.created +
        report.meals.updated +
        report.tasks.created +
        report.tasks.updated +
        report.deleted;

      if (touched > 0 || report.errors.length > 0) {
        await this.googleCalendar.recordSyncRun(report.errors[0] ?? null);
        this.logger.log(
          `Sincronizacion automatica (${reason}): ${touched} eventos afectados, ` +
            `${report.errors.length} errores`,
        );
      }
    } finally {
      this.running = false;
    }
  }

  /**
   * Reintenta lo que quedo en estado de error y vacia la cola de borrados. Se
   * ejecuta cada quince minutos: los errores temporales de Google se resuelven
   * sin que el usuario tenga que hacer nada.
   */
  @Cron(CronExpression.EVERY_30_MINUTES)
  async retryFailed(): Promise<void> {
    if (!(await this.googleCalendar.isAutoSyncEnabled())) return;

    const [failedMeals, failedTasks, pendingDeletions] = await Promise.all([
      this.assignmentModel
        .countDocuments({ ownerId: this.ownerId, syncStatus: SyncStatus.Error })
        .exec(),
      this.taskModel.countDocuments({ ownerId: this.ownerId, syncStatus: SyncStatus.Error }).exec(),
      this.deletions.count(),
    ]);

    if (failedMeals + failedTasks + pendingDeletions === 0) return;

    this.logger.log(
      `Reintentando sincronizacion: ${failedMeals} comidas, ${failedTasks} tareas, ` +
        `${pendingDeletions} borrados pendientes`,
    );

    this.triggerBackgroundSync('reintento programado');
  }

  // --- Comidas --------------------------------------------------------------

  private async syncMeals(
    client: CalendarClient,
    from: IsoDate,
    to: IsoDate,
    report: SyncReportDto,
    options: { skipUnchanged: boolean },
  ): Promise<void> {
    const assignments = await this.assignmentModel
      .find({ ownerId: this.ownerId, date: { $gte: from, $lte: to } })
      .sort({ startAt: 1 })
      .exec();

    if (assignments.length === 0) return;

    const recipeIds = [...new Set(assignments.map((item) => String(item.recipeId)))];
    const recipes = await this.recipeModel
      .find({ _id: { $in: recipeIds } })
      .select('name servings prepTimeMinutes cookTimeMinutes')
      .exec();
    const recipeById = new Map(recipes.map((recipe) => [String(recipe._id), recipe]));

    const tasks = await this.taskModel
      .find({ ownerId: this.ownerId, mealAssignmentId: { $in: assignments.map((a) => a._id) } })
      .select('name scheduledDate scheduledTime status mealAssignmentId')
      .exec();
    const tasksByAssignment = new Map<string, typeof tasks>();
    for (const task of tasks) {
      const key = String(task.mealAssignmentId);
      const list = tasksByAssignment.get(key);
      if (list) list.push(task);
      else tasksByAssignment.set(key, [task]);
    }

    for (const assignment of assignments) {
      if (options.skipUnchanged && this.isUpToDate(assignment)) {
        report.meals.unchanged += 1;
        continue;
      }

      const recipe = recipeById.get(String(assignment.recipeId));
      if (!recipe) {
        report.meals.failed += 1;
        report.errors.push(`La comida del ${assignment.date} apunta a una receta inexistente.`);
        continue;
      }

      const payload = this.builder.buildMealEvent({
        id: String(assignment._id),
        date: assignment.date,
        mealType: assignment.mealType,
        startAt: assignment.startAt,
        durationMinutes: assignment.durationMinutes,
        servings: assignment.servings ?? null,
        notes: assignment.notes ?? null,
        recipe: {
          id: String(recipe._id),
          name: recipe.name,
          servings: recipe.servings,
          prepTimeMinutes: recipe.prepTimeMinutes,
          cookTimeMinutes: recipe.cookTimeMinutes,
        },
        tasks: (tasksByAssignment.get(String(assignment._id)) ?? []).map((task) => ({
          name: task.name,
          scheduledDate: task.scheduledDate,
          scheduledTime: task.scheduledTime,
          status: task.status,
        })),
      });

      try {
        const { eventId, action } = await this.upsertEvent(
          client,
          payload,
          assignment.googleEventId ?? null,
        );

        await this.assignmentModel
          .updateOne(
            { _id: assignment._id },
            {
              $set: {
                googleEventId: eventId,
                syncStatus: SyncStatus.Synced,
                syncError: null,
                lastSyncedAt: this.dateTime.toDate(this.dateTime.now()),
              },
            },
          )
          .exec();

        report.meals[action] += 1;
      } catch (error) {
        await this.googleCalendar.handleApiError(error);

        const message = errorMessage(error);
        report.meals.failed += 1;
        report.errors.push(`Comida del ${assignment.date}: ${message}`);

        await this.assignmentModel
          .updateOne(
            { _id: assignment._id },
            { $set: { syncStatus: SyncStatus.Error, syncError: message } },
          )
          .exec();
      }
    }
  }

  // --- Tareas ---------------------------------------------------------------

  private async syncTasks(
    client: CalendarClient,
    from: IsoDate,
    to: IsoDate,
    report: SyncReportDto,
    options: { skipUnchanged: boolean },
  ): Promise<void> {
    const tasks = await this.taskModel
      .find({ ownerId: this.ownerId, scheduledDate: { $gte: from, $lte: to } })
      .sort({ scheduledAt: 1 })
      .exec();

    for (const task of tasks) {
      /*
       * Una tarea cancelada no va a ocurrir: su evento se borra del calendario.
       * Las completadas se conservan, porque dejan constancia de lo que se
       * hizo ese dia.
       */
      if (task.status === TaskStatus.Cancelled) {
        if (task.googleEventId) {
          try {
            await this.deleteEvent(client, task.googleEventId);
            report.deleted += 1;
          } catch (error) {
            await this.googleCalendar.handleApiError(error);
            report.errors.push(`Tarea "${task.name}": ${errorMessage(error)}`);
          }

          await this.taskModel
            .updateOne(
              { _id: task._id },
              {
                $set: {
                  googleEventId: null,
                  syncStatus: SyncStatus.NotSynced,
                  syncError: null,
                  lastSyncedAt: null,
                },
              },
            )
            .exec();
        }
        continue;
      }

      if (options.skipUnchanged && this.isUpToDate(task)) {
        report.tasks.unchanged += 1;
        continue;
      }

      const payload = this.builder.buildTaskEvent({
        id: String(task._id),
        name: task.name,
        description: task.description ?? null,
        type: task.type,
        scheduledAt: task.scheduledAt,
        durationMinutes: task.durationMinutes,
        mealDate: task.mealDate,
        mealType: task.mealType,
        recipeName: task.recipeName,
        recipeId: String(task.recipeId),
        status: task.status,
      });

      try {
        const { eventId, action } = await this.upsertEvent(
          client,
          payload,
          task.googleEventId ?? null,
        );

        await this.taskModel
          .updateOne(
            { _id: task._id },
            {
              $set: {
                googleEventId: eventId,
                syncStatus: SyncStatus.Synced,
                syncError: null,
                lastSyncedAt: this.dateTime.toDate(this.dateTime.now()),
              },
            },
          )
          .exec();

        report.tasks[action] += 1;
      } catch (error) {
        await this.googleCalendar.handleApiError(error);

        const message = errorMessage(error);
        report.tasks.failed += 1;
        report.errors.push(`Tarea "${task.name}": ${message}`);

        await this.taskModel
          .updateOne(
            { _id: task._id },
            { $set: { syncStatus: SyncStatus.Error, syncError: message } },
          )
          .exec();
      }
    }
  }

  /**
   * Prepara el cambio de calendario de destino.
   *
   * Los eventos ya creados viven en el calendario anterior, de modo que se
   * encola su borrado y se limpia el estado local: la siguiente sincronizacion
   * los crea en el calendario nuevo. Sin esto quedarian duplicados, uno en cada
   * calendario.
   */
  async handleCalendarChange(previousCalendarId: string): Promise<number> {
    const [assignments, tasks] = await Promise.all([
      this.assignmentModel
        .find({ ownerId: this.ownerId, googleEventId: { $ne: null } })
        .select('googleEventId date mealType')
        .exec(),
      this.taskModel
        .find({ ownerId: this.ownerId, googleEventId: { $ne: null } })
        .select('googleEventId name')
        .exec(),
    ]);

    await this.deletions.enqueueMany([
      ...assignments.map((assignment) => ({
        calendarId: previousCalendarId,
        eventId: assignment.googleEventId as string,
        source: 'meal' as const,
        label: `${assignment.mealType} del ${assignment.date}`,
      })),
      ...tasks.map((task) => ({
        calendarId: previousCalendarId,
        eventId: task.googleEventId as string,
        source: 'task' as const,
        label: task.name,
      })),
    ]);

    await this.clearLocalSyncState();

    return assignments.length + tasks.length;
  }

  /**
   * Olvida los identificadores de eventos. Al reconectar, la sincronizacion
   * vuelve a crearlos; como el identificador es determinista, si siguen
   * existiendo se actualizan en lugar de duplicarse.
   */
  async clearLocalSyncState(): Promise<void> {
    const reset = {
      $set: {
        googleEventId: null,
        syncStatus: SyncStatus.NotSynced,
        syncError: null,
        lastSyncedAt: null,
      },
    };

    await Promise.all([
      this.assignmentModel.updateMany({ ownerId: this.ownerId }, reset).exec(),
      this.taskModel.updateMany({ ownerId: this.ownerId }, reset).exec(),
    ]);
  }

  /** Descarta los borrados encolados: se usa al desconectar la cuenta. */
  async discardPendingDeletions(): Promise<number> {
    return this.deletions.clear();
  }

  /** Cuantos elementos tienen la sincronizacion en error. */
  async countFailures(): Promise<{ meals: number; tasks: number; pendingDeletions: number }> {
    const [meals, tasks, pendingDeletions] = await Promise.all([
      this.assignmentModel
        .countDocuments({ ownerId: this.ownerId, syncStatus: SyncStatus.Error })
        .exec(),
      this.taskModel.countDocuments({ ownerId: this.ownerId, syncStatus: SyncStatus.Error }).exec(),
      this.deletions.count(),
    ]);

    return { meals, tasks, pendingDeletions };
  }

  // --- Borrados pendientes --------------------------------------------------

  private async drainDeletions(client: CalendarClient, errors: string[]): Promise<number> {
    const pending = await this.deletions.pending();
    let deleted = 0;

    for (const deletion of pending) {
      try {
        await this.withRetry(() =>
          client.api.events.delete({
            calendarId: deletion.calendarId,
            eventId: deletion.eventId,
          }),
        );
        await this.deletions.resolve(deletion._id);
        deleted += 1;
      } catch (error) {
        const status = statusOf(error);

        // Si el evento ya no existe, el objetivo esta cumplido.
        if (status === 404 || status === 410) {
          await this.deletions.resolve(deletion._id);
          deleted += 1;
          continue;
        }

        const message = errorMessage(error);
        await this.deletions.recordFailure(deletion._id, message);
        errors.push(`Borrado de evento ${deletion.eventId}: ${message}`);
      }
    }

    return deleted;
  }

  // --- Mecanica de los eventos ---------------------------------------------

  /**
   * Crea o actualiza el evento.
   *
   * El identificador es determinista, de modo que si el evento ya existe Google
   * responde 409 y la operacion se convierte en actualizacion. Es lo que impide
   * duplicados aunque se pierda el `googleEventId` guardado o se reintente a
   * mitad de camino.
   */
  private async upsertEvent(
    client: CalendarClient,
    payload: CalendarEventPayload,
    existingEventId: string | null,
  ): Promise<{ eventId: string; action: 'created' | 'updated' }> {
    const { api, calendarId } = client;

    if (existingEventId) {
      try {
        await this.withRetry(() =>
          api.events.update({ calendarId, eventId: existingEventId, requestBody: payload }),
        );
        return { eventId: existingEventId, action: 'updated' };
      } catch (error) {
        const status = statusOf(error);
        // 404 o 410: alguien borro el evento en Google. Se vuelve a crear.
        if (status !== 404 && status !== 410) throw error;
      }
    }

    try {
      const response = await this.withRetry(() =>
        api.events.insert({ calendarId, requestBody: payload }),
      );
      return { eventId: response.data.id ?? payload.id, action: 'created' };
    } catch (error) {
      const status = statusOf(error);

      if (status === 409) {
        // El identificador ya existe: es el mismo evento, se actualiza.
        await this.withRetry(() =>
          api.events.update({ calendarId, eventId: payload.id, requestBody: payload }),
        );
        return { eventId: payload.id, action: 'updated' };
      }

      /*
       * Google puede rechazar la reutilizacion del identificador de un evento
       * borrado hace poco. En ese caso se deja que asigne uno nuevo, que queda
       * guardado en la comida o la tarea.
       */
      if (status === 400) {
        const { id: _rejectedId, ...withoutId } = payload;
        const response = await this.withRetry(() =>
          api.events.insert({ calendarId, requestBody: withoutId }),
        );

        if (response.data.id) {
          this.logger.warn(
            `Google rechazo el identificador ${payload.id}; se uso ${response.data.id}`,
          );
          return { eventId: response.data.id, action: 'created' };
        }
      }

      throw error;
    }
  }

  private async deleteEvent(client: CalendarClient, eventId: string): Promise<void> {
    try {
      await this.withRetry(() =>
        client.api.events.delete({ calendarId: client.calendarId, eventId }),
      );
    } catch (error) {
      const status = statusOf(error);
      // Ya no existe: el resultado es el deseado.
      if (status === 404 || status === 410) return;
      throw error;
    }
  }

  /** Reintenta con espera creciente solo los errores temporales. */
  private async withRetry<T>(operation: () => Promise<T>): Promise<T> {
    let lastError: unknown;

    for (let attempt = 1; attempt <= RETRY_ATTEMPTS; attempt += 1) {
      try {
        return await operation();
      } catch (error) {
        lastError = error;

        if (!isTransient(error) || attempt === RETRY_ATTEMPTS) throw error;

        const delay = RETRY_BASE_DELAY_MS * 3 ** (attempt - 1);
        this.logger.warn(
          `Error temporal de Google (intento ${attempt}/${RETRY_ATTEMPTS}), ` +
            `reintentando en ${delay} ms: ${errorMessage(error)}`,
        );
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }

    throw lastError;
  }

  /** `true` si el evento ya refleja el estado actual del documento. */
  private isUpToDate(entity: {
    syncStatus: SyncStatus;
    googleEventId?: string | null;
    lastSyncedAt?: Date | null;
    updatedAt?: Date;
  }): boolean {
    return (
      entity.syncStatus === SyncStatus.Synced &&
      !!entity.googleEventId &&
      !!entity.lastSyncedAt &&
      !!entity.updatedAt &&
      entity.lastSyncedAt.getTime() >= entity.updatedAt.getTime()
    );
  }

  /** Duracion por defecto de un evento de comida, para el estado. */
  get mealDurationMinutes(): number {
    return this.config.defaultMealDurationMinutes;
  }
}
