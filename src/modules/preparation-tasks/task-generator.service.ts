import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { AnyBulkWriteOperation, Model, Types } from 'mongoose';
import { DEFAULT_OWNER_ID } from '../../common/constants.js';
import { SyncStatus, TaskStatus } from '../../common/enums/index.js';
import { DateTimeService } from '../../common/services/date-time.service.js';
import { IsoDate } from '../../common/utils/datetime.util.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { CalendarDeletionQueueService } from '../google-calendar/services/calendar-deletion-queue.service.js';
import { MealAssignment } from '../meal-assignments/schemas/meal-assignment.schema.js';
import { PreparationTaskTemplate } from '../recipes/schemas/preparation-task-template.schema.js';
import { Recipe } from '../recipes/schemas/recipe.schema.js';
import { PreparationTask } from './schemas/preparation-task.schema.js';

export interface TaskSyncResult {
  /** Tareas nuevas. */
  created: number;
  /** Tareas pendientes cuya fecha u hora se recalculo. */
  updated: number;
  /** Tareas completadas o canceladas que se dejaron intactas. */
  preserved: number;
  /** Tareas pendientes que ya no corresponden y se eliminaron. */
  removed: number;
}

const EMPTY_RESULT: TaskSyncResult = { created: 0, updated: 0, preserved: 0, removed: 0 };

type TemplateWithId = PreparationTaskTemplate & { _id: Types.ObjectId };

/**
 * Genera y mantiene al dia las tareas de preparacion.
 *
 * Toda la generacion ocurre aqui, en el backend: el frontend nunca calcula
 * fechas de recordatorios.
 *
 * Reglas:
 *
 *  - Por cada plantilla de la receta y cada comida existe exactamente una
 *    tarea. La clave `(mealAssignmentId, templateId)` tiene un indice unico, de
 *    modo que la operacion es idempotente y se puede repetir sin duplicar.
 *  - Las tareas completadas o canceladas no se tocan: ni se recalculan, ni se
 *    vuelven a crear, ni se borran. Representan algo que el usuario ya decidio.
 *  - Las tareas pendientes se recalculan cuando cambia la comida, y se eliminan
 *    si su plantilla desaparecio de la receta.
 */
@Injectable()
export class TaskGeneratorService {
  private readonly logger = new Logger(TaskGeneratorService.name);

  constructor(
    @InjectModel(PreparationTask.name)
    private readonly taskModel: Model<PreparationTask>,
    @InjectModel(MealAssignment.name)
    private readonly assignmentModel: Model<MealAssignment>,
    @InjectModel(Recipe.name)
    private readonly recipeModel: Model<Recipe>,
    private readonly deletionQueue: CalendarDeletionQueueService,
    private readonly dateTime: DateTimeService,
    private readonly config: AppConfigService,
  ) {}

  private get ownerId(): Types.ObjectId {
    return new Types.ObjectId(DEFAULT_OWNER_ID);
  }

  /**
   * Recalcula las tareas de una comida. Es la operacion que se invoca al
   * asignar una receta, al mover la comida y al copiar una semana.
   */
  async syncForAssignment(assignmentId: Types.ObjectId | string): Promise<TaskSyncResult> {
    const assignment = await this.assignmentModel
      .findOne({ _id: assignmentId, ownerId: this.ownerId })
      .exec();

    if (!assignment) return { ...EMPTY_RESULT };

    const recipe = await this.recipeModel
      .findOne({ _id: assignment.recipeId, ownerId: this.ownerId })
      .exec();

    if (!recipe) {
      // No deberia ocurrir: eliminar una receta en uso esta bloqueado. Si pasa,
      // se limpian las tareas pendientes huerfanas y se deja constancia.
      this.logger.warn(
        `La comida ${String(assignment._id)} apunta a la receta inexistente ` +
          `${String(assignment.recipeId)}; se eliminan sus tareas pendientes`,
      );
      const removed = await this.removePendingForAssignment(assignment._id);
      return { ...EMPTY_RESULT, removed };
    }

    const templates = (recipe.preparationTasks ?? []) as TemplateWithId[];
    const existing = await this.taskModel
      .find({ ownerId: this.ownerId, mealAssignmentId: assignment._id })
      .exec();

    const byTemplate = new Map(existing.map((task) => [String(task.templateId), task]));
    const operations: AnyBulkWriteOperation<PreparationTask>[] = [];

    let created = 0;
    let updated = 0;
    let preserved = 0;

    for (const template of templates) {
      const current = byTemplate.get(String(template._id));

      // Una tarea que el usuario ya completo o cancelo es historia: no se
      // recalcula ni se reescribe.
      if (current && current.status !== TaskStatus.Pending) {
        preserved += 1;

        /*
         * Unica excepcion: el vinculo con la planificacion semanal. Si la
         * comida se movio a otra semana, la tarea tiene que seguirla, porque
         * ese campo es el que usa el borrado en cascada de una semana. Dejarlo
         * desactualizado hace que al eliminar la semana antigua se borre una
         * tarea que ya no le pertenece. No es parte de lo que el usuario
         * decidio: su fecha, su hora y su estado siguen intactos.
         */
        if (String(current.mealPlanId) !== String(assignment.mealPlanId)) {
          operations.push({
            updateOne: {
              filter: { _id: current._id },
              update: { $set: { mealPlanId: assignment.mealPlanId } },
            },
          });
        }

        continue;
      }

      const scheduledAt = this.dateTime.calculateAnticipatedAt({
        mealAt: assignment.startAt,
        anticipationAmount: template.anticipationAmount,
        anticipationUnit: template.anticipationUnit,
        suggestedTime: template.suggestedTime ?? null,
      });

      const wallClock = this.dateTime.toWallClock(scheduledAt);
      const scheduledDate = this.dateTime.toDate(scheduledAt);

      const fields: Record<string, unknown> = {
        ownerId: this.ownerId,
        mealAssignmentId: assignment._id,
        mealPlanId: assignment.mealPlanId,
        recipeId: recipe._id,
        templateId: template._id,
        name: template.name,
        description: template.description ?? null,
        type: template.type,
        scheduledAt: scheduledDate,
        scheduledDate: wallClock.date,
        scheduledTime: wallClock.time,
        durationMinutes: this.config.defaultTaskDurationMinutes,
        anticipationAmount: template.anticipationAmount,
        anticipationUnit: template.anticipationUnit,
        suggestedTime: template.suggestedTime ?? null,
        mealDate: assignment.date,
        mealType: assignment.mealType,
        recipeName: recipe.name,
      };

      const onInsert: Record<string, unknown> = {
        status: TaskStatus.Pending,
        completedAt: null,
        googleEventId: null,
        syncError: null,
        lastSyncedAt: null,
      };

      if (current) {
        const rescheduled = current.scheduledAt.getTime() !== scheduledDate.getTime();

        // Si la tarea ya tenia un evento en el calendario y cambio de momento,
        // queda pendiente de volver a sincronizarse.
        if (rescheduled && current.googleEventId) {
          fields.syncStatus = SyncStatus.Pending;
        }
        if (rescheduled) updated += 1;
      } else {
        onInsert.syncStatus = SyncStatus.NotSynced;
        created += 1;
      }

      operations.push({
        updateOne: {
          filter: {
            ownerId: this.ownerId,
            mealAssignmentId: assignment._id,
            templateId: template._id,
          },
          update: { $set: fields, $setOnInsert: onInsert },
          upsert: true,
        },
      });
    }

    // Tareas pendientes cuya plantilla ya no existe en la receta, o que quedaron
    // de una receta anterior si la comida cambio de receta.
    const validTemplateIds = new Set(templates.map((template) => String(template._id)));
    const obsolete = existing.filter(
      (task) =>
        task.status === TaskStatus.Pending &&
        (!validTemplateIds.has(String(task.templateId)) ||
          String(task.recipeId) !== String(recipe._id)),
    );

    if (obsolete.length > 0) {
      // Si alguna ya tenia evento en el calendario, hay que borrarlo tambien.
      await this.deletionQueue.enqueueForCurrentCalendar(
        obsolete.map((task) => ({
          eventId: task.googleEventId,
          source: 'task' as const,
          label: task.name,
        })),
      );

      operations.push({
        deleteMany: { filter: { _id: { $in: obsolete.map((task) => task._id) } } },
      });
    }

    if (operations.length > 0) {
      await this.taskModel.bulkWrite(operations, { ordered: false });
    }

    const result: TaskSyncResult = { created, updated, preserved, removed: obsolete.length };

    if (created > 0 || updated > 0 || obsolete.length > 0) {
      this.logger.log(
        `Tareas de la comida ${String(assignment._id)} (${recipe.name}, ${assignment.date}): ` +
          `${created} nuevas, ${updated} recalculadas, ${preserved} intactas, ` +
          `${obsolete.length} eliminadas`,
      );
    }

    return result;
  }

  /** Recalcula las tareas de todas las comidas de una planificacion. */
  async syncForMealPlan(mealPlanId: Types.ObjectId | string): Promise<TaskSyncResult> {
    const assignments = await this.assignmentModel
      .find({ ownerId: this.ownerId, mealPlanId })
      .select('_id')
      .exec();

    return this.accumulate(assignments.map((assignment) => assignment._id));
  }

  /**
   * Recalcula las tareas de las comidas de una receta a partir de una fecha.
   * Es el camino explicito para aplicar a la planificacion futura un cambio en
   * las tareas previas de la receta, sin tocar lo ya cocinado.
   */
  async syncForRecipe(
    recipeId: Types.ObjectId | string,
    fromDate?: IsoDate,
  ): Promise<TaskSyncResult> {
    const assignments = await this.assignmentModel
      .find({
        ownerId: this.ownerId,
        recipeId,
        ...(fromDate ? { date: { $gte: fromDate } } : {}),
      })
      .select('_id')
      .exec();

    return this.accumulate(assignments.map((assignment) => assignment._id));
  }

  /**
   * Elimina las tareas de una comida que se esta eliminando. Se borran todas,
   * incluidas las completadas: la comida que les daba sentido dejo de existir y
   * mantenerlas dejaria referencias sin destino.
   */
  async removeForAssignment(assignmentId: Types.ObjectId | string): Promise<number> {
    const tasks = await this.taskModel
      .find({ ownerId: this.ownerId, mealAssignmentId: assignmentId })
      .select('googleEventId name')
      .exec();

    await this.deletionQueue.enqueueForCurrentCalendar(
      tasks.map((task) => ({
        eventId: task.googleEventId,
        source: 'task' as const,
        label: task.name,
      })),
    );

    const result = await this.taskModel
      .deleteMany({ ownerId: this.ownerId, mealAssignmentId: assignmentId })
      .exec();

    return result.deletedCount;
  }

  async removeForMealPlan(mealPlanId: Types.ObjectId | string): Promise<number> {
    const tasks = await this.taskModel
      .find({ ownerId: this.ownerId, mealPlanId })
      .select('googleEventId name')
      .exec();

    await this.deletionQueue.enqueueForCurrentCalendar(
      tasks.map((task) => ({
        eventId: task.googleEventId,
        source: 'task' as const,
        label: task.name,
      })),
    );

    const result = await this.taskModel.deleteMany({ ownerId: this.ownerId, mealPlanId }).exec();

    return result.deletedCount;
  }

  private async removePendingForAssignment(assignmentId: Types.ObjectId): Promise<number> {
    const result = await this.taskModel
      .deleteMany({
        ownerId: this.ownerId,
        mealAssignmentId: assignmentId,
        status: TaskStatus.Pending,
      })
      .exec();

    return result.deletedCount;
  }

  private async accumulate(ids: Types.ObjectId[]): Promise<TaskSyncResult> {
    const total: TaskSyncResult = { ...EMPTY_RESULT };

    for (const id of ids) {
      const result = await this.syncForAssignment(id);
      total.created += result.created;
      total.updated += result.updated;
      total.preserved += result.preserved;
      total.removed += result.removed;
    }

    return total;
  }
}
