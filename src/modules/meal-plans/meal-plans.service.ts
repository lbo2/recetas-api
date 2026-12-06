import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { QueryFilter } from 'mongoose';
import { DEFAULT_OWNER_ID } from '../../common/constants.js';
import { buildPaginatedResult, PaginatedResultDto, SortOrder } from '../../common/dto/index.js';
import {
  MealType,
  MEAL_TYPE_ORDER,
  PreparationTaskType,
  SyncStatus,
  TaskStatus,
} from '../../common/enums/index.js';
import { DateTimeService } from '../../common/services/date-time.service.js';
import { IsoDate } from '../../common/utils/datetime.util.js';
import { MealAssignment } from '../meal-assignments/schemas/meal-assignment.schema.js';
import { CalendarDeletionQueueService } from '../google-calendar/services/calendar-deletion-queue.service.js';
import { CalendarSyncService } from '../google-calendar/services/calendar-sync.service.js';
import { PreparationTask } from '../preparation-tasks/schemas/preparation-task.schema.js';
import { TaskGeneratorService } from '../preparation-tasks/task-generator.service.js';
import { Recipe } from '../recipes/schemas/recipe.schema.js';
import {
  AssignmentViewDto,
  BoardTaskDto,
  CopyMealPlanDto,
  CreateMealPlanDto,
  QueryMealPlansDto,
  UpdateMealPlanDto,
  WeekBoardDto,
} from './dto/index.js';
import { MealPlan, MealPlanDocument } from './schemas/meal-plan.schema.js';

/**
 * Forma minima que necesita el mapeo del tablero. Se declara aparte porque
 * `populate()` cambia el tipo del documento de Mongoose y describir aqui solo
 * lo que se lee resulta mas claro que pelear con esos genericos.
 */
interface AssignmentWithRecipe {
  _id: Types.ObjectId;
  mealPlanId: Types.ObjectId;
  date: string;
  mealType: MealType;
  startTime: string;
  startAt: Date;
  durationMinutes: number;
  servings?: number | null;
  notes?: string | null;
  syncStatus: SyncStatus;
  googleEventId?: string | null;
  /** Receta poblada por `populate('recipeId')`. */
  recipeId: unknown;
}

/** Campos de la tarea que necesita el tablero. */
interface BoardTask {
  _id: Types.ObjectId;
  name: string;
  type: PreparationTaskType;
  status: TaskStatus;
  scheduledDate: string;
  scheduledTime: string;
  mealAssignmentId: Types.ObjectId;
  mealDate: string;
  mealType: MealType;
  recipeName: string;
  syncStatus: SyncStatus;
}

export interface ResolvedWeek {
  weekStartDate: IsoDate;
  weekEndDate: IsoDate;
  weekStart: Date;
}

export interface CopyResult {
  targetMealPlanId: string;
  targetWeekStartDate: IsoDate;
  copied: number;
  skipped: number;
  removed: number;
  tasksCreated: number;
}

@Injectable()
export class MealPlansService {
  private readonly logger = new Logger(MealPlansService.name);

  constructor(
    @InjectModel(MealPlan.name) private readonly mealPlanModel: Model<MealPlan>,
    /**
     * El modelo de asignaciones se inyecta directamente, sin pasar por
     * `MealAssignmentsService`: las asignaciones necesitan a este servicio para
     * resolver su semana, y depender mutuamente de los servicios crearia un
     * ciclo. Aqui solo se leen y se borran en cascada.
     */
    @InjectModel(MealAssignment.name)
    private readonly assignmentModel: Model<MealAssignment>,
    @InjectModel(PreparationTask.name)
    private readonly taskModel: Model<PreparationTask>,
    private readonly taskGenerator: TaskGeneratorService,
    private readonly calendarSync: CalendarSyncService,
    private readonly deletionQueue: CalendarDeletionQueueService,
    private readonly dateTime: DateTimeService,
  ) {}

  private get ownerId(): Types.ObjectId {
    return new Types.ObjectId(DEFAULT_OWNER_ID);
  }

  /** Normaliza cualquier dia al lunes de su semana. */
  resolveWeek(date: IsoDate): ResolvedWeek {
    const monday = this.dateTime.startOfWeek(date);

    return {
      weekStartDate: monday.toFormat('yyyy-MM-dd'),
      weekEndDate: monday.plus({ days: 6 }).toFormat('yyyy-MM-dd'),
      weekStart: this.dateTime.toDate(monday),
    };
  }

  /**
   * Devuelve la planificacion de la semana a la que pertenece `date`, creandola
   * si no existe. El upsert sobre el indice unico evita duplicados si llegan
   * dos asignaciones simultaneas de la misma semana.
   */
  async findOrCreateForDate(date: IsoDate): Promise<MealPlanDocument> {
    const week = this.resolveWeek(date);

    const plan = await this.mealPlanModel
      .findOneAndUpdate(
        { ownerId: this.ownerId, weekStartDate: week.weekStartDate },
        {
          $setOnInsert: {
            ownerId: this.ownerId,
            weekStartDate: week.weekStartDate,
            weekEndDate: week.weekEndDate,
            weekStart: week.weekStart,
          },
        },
        { returnDocument: 'after', upsert: true },
      )
      .exec();

    return plan;
  }

  async create(dto: CreateMealPlanDto): Promise<MealPlanDocument> {
    const plan = await this.findOrCreateForDate(dto.weekStartDate);

    if (dto.name !== undefined || dto.notes !== undefined) {
      if (dto.name !== undefined) plan.name = dto.name;
      if (dto.notes !== undefined) plan.notes = dto.notes;
      await plan.save();
    }

    return plan;
  }

  async findAll(query: QueryMealPlansDto): Promise<PaginatedResultDto<MealPlanDocument>> {
    const filter: QueryFilter<MealPlan> = { ownerId: this.ownerId };

    if (query.from || query.to) {
      filter.weekStartDate = {
        ...(query.from ? { $gte: query.from } : {}),
        ...(query.to ? { $lte: query.to } : {}),
      };
    }

    const direction = query.order === SortOrder.Asc ? 1 : -1;

    const [items, total] = await Promise.all([
      this.mealPlanModel
        .find(filter)
        .sort({ weekStartDate: direction })
        .skip(query.skip)
        .limit(query.limit)
        .exec(),
      this.mealPlanModel.countDocuments(filter).exec(),
    ]);

    return buildPaginatedResult(items, total, query.page, query.limit);
  }

  async findOne(id: string): Promise<MealPlanDocument> {
    const plan = await this.mealPlanModel.findOne({ _id: id, ownerId: this.ownerId }).exec();

    if (!plan) {
      throw new NotFoundException({
        message: `No existe una planificacion con el identificador ${id}.`,
        code: 'MEAL_PLAN_NOT_FOUND',
      });
    }

    return plan;
  }

  async update(id: string, dto: UpdateMealPlanDto): Promise<MealPlanDocument> {
    const plan = await this.mealPlanModel
      .findOneAndUpdate({ _id: id, ownerId: this.ownerId }, { $set: dto }, { returnDocument: 'after' })
      .exec();

    if (!plan) {
      throw new NotFoundException({
        message: `No existe una planificacion con el identificador ${id}.`,
        code: 'MEAL_PLAN_NOT_FOUND',
      });
    }

    return plan;
  }

  /**
   * Elimina la planificacion y, en cascada, sus comidas. Las tareas de
   * preparacion asociadas se eliminan en la etapa 4 por el mismo camino.
   */
  async remove(id: string): Promise<{ removedAssignments: number; removedTasks: number }> {
    const plan = await this.findOne(id);

    /*
     * Primero se encolan los borrados de los eventos del calendario, porque los
     * identificadores remotos viven en los documentos que estan por eliminarse.
     */
    const [assignments, tasks] = await Promise.all([
      this.assignmentModel
        .find({ ownerId: this.ownerId, mealPlanId: plan._id })
        .select('googleEventId date mealType')
        .exec(),
      this.taskModel
        .find({ ownerId: this.ownerId, mealPlanId: plan._id })
        .select('googleEventId name')
        .exec(),
    ]);

    await this.deletionQueue.enqueueForCurrentCalendar([
      ...assignments.map((assignment) => ({
        eventId: assignment.googleEventId,
        source: 'meal' as const,
        label: `${assignment.mealType} del ${assignment.date}`,
      })),
      ...tasks.map((task) => ({
        eventId: task.googleEventId,
        source: 'task' as const,
        label: task.name,
      })),
    ]);

    // Las tareas despues: si algo falla, no quedan recordatorios apuntando a
    // comidas que ya no existen.
    const removedTasks = await this.taskGenerator.removeForMealPlan(plan._id);

    const result = await this.assignmentModel
      .deleteMany({ ownerId: this.ownerId, mealPlanId: plan._id })
      .exec();

    await this.mealPlanModel.deleteOne({ _id: plan._id, ownerId: this.ownerId }).exec();

    this.logger.log(
      `Planificacion ${plan.weekStartDate} eliminada con ${result.deletedCount} comidas ` +
        `y ${removedTasks} tareas`,
    );

    this.calendarSync.triggerBackgroundSync('semana eliminada');

    return { removedAssignments: result.deletedCount, removedTasks };
  }

  /**
   * Borra la planificacion si se quedo sin comidas y el usuario no le puso
   * nombre ni observaciones.
   *
   * El contenedor de la semana se crea solo al asignar la primera comida, de
   * modo que tambien debe desaparecer solo cuando se quita la ultima: de lo
   * contrario el listado de semanas se llena de planificaciones vacias. Si la
   * semana tiene nombre o notas, eso es informacion del usuario y se conserva.
   */
  async removeIfEmpty(mealPlanId: Types.ObjectId): Promise<boolean> {
    const plan = await this.mealPlanModel
      .findOne({ _id: mealPlanId, ownerId: this.ownerId })
      .exec();

    if (!plan || plan.name || plan.notes) return false;

    const remaining = await this.assignmentModel
      .countDocuments({ ownerId: this.ownerId, mealPlanId })
      .exec();

    if (remaining > 0) return false;

    await this.mealPlanModel.deleteOne({ _id: mealPlanId, ownerId: this.ownerId }).exec();
    this.logger.log(`Planificacion vacia ${plan.weekStartDate} eliminada`);

    return true;
  }

  /**
   * Tablero de la semana a la que pertenece `date`, exista o no la
   * planificacion. Sin fecha, la semana actual en la zona de la aplicacion: no
   * se puede usar la fecha UTC del servidor porque cerca de medianoche cae en
   * otro dia y, en los bordes, en otra semana.
   */
  async getWeekBoard(date?: IsoDate): Promise<WeekBoardDto> {
    const week = this.resolveWeek(date ?? this.dateTime.today());
    const days = this.dateTime.weekDays(week.weekStartDate);
    const today = this.dateTime.today();

    const [plan, assignments] = await Promise.all([
      this.mealPlanModel
        .findOne({ ownerId: this.ownerId, weekStartDate: week.weekStartDate })
        .exec(),
      this.assignmentModel
        .find({
          ownerId: this.ownerId,
          date: { $gte: week.weekStartDate, $lte: week.weekEndDate },
        })
        .sort({ date: 1, startAt: 1 })
        .populate(
          'recipeId',
          'name category imageUrl servings prepTimeMinutes cookTimeMinutes preparationTasks',
        )
        .lean<AssignmentWithRecipe[]>()
        .exec(),
    ]);

    /*
     * Se traen dos conjuntos de tareas con una sola consulta:
     *
     *  - las programadas dentro de la semana, que son las que el usuario tiene
     *    que ejecutar estos dias (el remojo del martes para la comida del
     *    miercoles);
     *  - las de las comidas de la semana, aunque caigan fuera de ella, para
     *    poder contar las pendientes de cada comida.
     */
    const assignmentIds = assignments.map((assignment) => assignment._id);
    const tasks = await this.taskModel
      .find({
        ownerId: this.ownerId,
        $or: [
          { scheduledDate: { $gte: week.weekStartDate, $lte: week.weekEndDate } },
          ...(assignmentIds.length > 0 ? [{ mealAssignmentId: { $in: assignmentIds } }] : []),
        ],
      })
      .sort({ scheduledAt: 1 })
      .lean<BoardTask[]>()
      .exec();

    const tasksByAssignment = new Map<string, BoardTask[]>();
    for (const task of tasks) {
      const key = String(task.mealAssignmentId);
      const list = tasksByAssignment.get(key);
      if (list) list.push(task);
      else tasksByAssignment.set(key, [task]);
    }

    const tasksByDate = new Map<IsoDate, BoardTaskDto[]>(days.map((day) => [day, []]));
    for (const task of tasks) {
      tasksByDate.get(task.scheduledDate)?.push(this.toBoardTask(task));
    }

    const byDate = new Map<IsoDate, AssignmentViewDto[]>(days.map((day) => [day, []]));

    for (const assignment of assignments) {
      const assignmentTasks = tasksByAssignment.get(String(assignment._id)) ?? [];
      const view = this.toAssignmentView(assignment, assignmentTasks);
      byDate.get(assignment.date)?.push(view);
    }

    // Dentro de un dia, el orden es desayuno, almuerzo y cena.
    const mealOrder = new Map<MealType, number>(
      MEAL_TYPE_ORDER.map((type, index) => [type, index]),
    );
    for (const list of byDate.values()) {
      list.sort(
        (a, b) =>
          (mealOrder.get(a.mealType) ?? 99) - (mealOrder.get(b.mealType) ?? 99) ||
          a.startTime.localeCompare(b.startTime),
      );
    }

    const weekTasks = days.flatMap((day) => tasksByDate.get(day) ?? []);

    return {
      weekStartDate: week.weekStartDate,
      weekEndDate: week.weekEndDate,
      mealPlanId: plan ? String(plan._id) : null,
      name: plan?.name ?? null,
      notes: plan?.notes ?? null,
      assignmentCount: assignments.length,
      taskCount: weekTasks.length,
      pendingTaskCount: weekTasks.filter((task) => task.status === TaskStatus.Pending).length,
      days: days.map((day, index) => {
        const dayTasks = tasksByDate.get(day) ?? [];

        return {
          date: day,
          weekday: index + 1,
          isToday: day === today,
          assignments: byDate.get(day) ?? [],
          tasks: dayTasks,
          pendingTaskCount: dayTasks.filter((task) => task.status === TaskStatus.Pending).length,
        };
      }),
    };
  }

  /**
   * Copia las comidas de una semana a otra, conservando el dia de la semana y
   * la hora de cada una.
   *
   * Es idempotente: el indice unico por dia, tipo de comida y receta hace que
   * repetir la operacion no duplique comidas, y las repetidas se informan como
   * omitidas.
   */
  async copy(id: string, dto: CopyMealPlanDto): Promise<CopyResult> {
    const source = await this.findOne(id);
    const targetWeek = this.resolveWeek(dto.targetWeekStartDate);

    if (targetWeek.weekStartDate === source.weekStartDate) {
      return {
        targetMealPlanId: String(source._id),
        targetWeekStartDate: targetWeek.weekStartDate,
        copied: 0,
        skipped: 0,
        removed: 0,
        tasksCreated: 0,
      };
    }

    const target = await this.findOrCreateForDate(targetWeek.weekStartDate);

    let removed = 0;
    if (dto.replaceExisting) {
      const result = await this.assignmentModel
        .deleteMany({ ownerId: this.ownerId, mealPlanId: target._id })
        .exec();
      removed = result.deletedCount;
    }

    const sourceAssignments = await this.assignmentModel
      .find({ ownerId: this.ownerId, mealPlanId: source._id })
      .sort({ date: 1, startAt: 1 })
      .exec();

    const sourceDays = this.dateTime.weekDays(source.weekStartDate);
    const targetDays = this.dateTime.weekDays(targetWeek.weekStartDate);

    let copied = 0;
    let skipped = 0;

    for (const assignment of sourceAssignments) {
      const dayIndex = sourceDays.indexOf(assignment.date);
      if (dayIndex === -1) continue;

      const targetDate = targetDays[dayIndex];

      // El instante se recalcula para la fecha nueva: no se puede desplazar el
      // original porque entre las dos semanas puede haber un cambio de horario.
      const startAt = this.dateTime.toDate(
        this.dateTime.fromWallClock(targetDate, assignment.startTime),
      );

      const result = await this.assignmentModel
        .updateOne(
          {
            ownerId: this.ownerId,
            date: targetDate,
            mealType: assignment.mealType,
            recipeId: assignment.recipeId,
          },
          {
            $setOnInsert: {
              ownerId: this.ownerId,
              mealPlanId: target._id,
              recipeId: assignment.recipeId,
              date: targetDate,
              mealType: assignment.mealType,
              startTime: assignment.startTime,
              startAt,
              durationMinutes: assignment.durationMinutes,
              servings: assignment.servings ?? null,
              notes: assignment.notes ?? null,
            },
          },
          { upsert: true },
        )
        .exec();

      if (result.upsertedCount > 0) copied += 1;
      else skipped += 1;
    }

    // Las comidas copiadas necesitan sus propias tareas, con las fechas
    // recalculadas para la semana nueva. La generacion es idempotente, de modo
    // que repetir la copia no duplica recordatorios.
    const tasks = await this.taskGenerator.syncForMealPlan(target._id);

    this.logger.log(
      `Semana ${source.weekStartDate} copiada a ${targetWeek.weekStartDate}: ` +
        `${copied} comidas nuevas, ${skipped} omitidas, ${removed} reemplazadas, ` +
        `${tasks.created} tareas generadas`,
    );

    this.calendarSync.triggerBackgroundSync('semana copiada');

    return {
      targetMealPlanId: String(target._id),
      targetWeekStartDate: targetWeek.weekStartDate,
      copied,
      skipped,
      removed,
      tasksCreated: tasks.created,
    };
  }

  private toBoardTask(task: BoardTask): BoardTaskDto {
    return {
      id: String(task._id),
      name: task.name,
      type: task.type,
      status: task.status,
      scheduledDate: task.scheduledDate,
      scheduledTime: task.scheduledTime,
      mealAssignmentId: String(task.mealAssignmentId),
      mealDate: task.mealDate,
      mealType: task.mealType,
      recipeName: task.recipeName,
      syncStatus: task.syncStatus,
    };
  }

  /** Aplana una asignacion con su receta poblada al formato del tablero. */
  private toAssignmentView(
    assignment: AssignmentWithRecipe,
    tasks: BoardTask[],
  ): AssignmentViewDto {
    const recipe = assignment.recipeId as unknown as Recipe & { _id: Types.ObjectId };

    return {
      id: String(assignment._id),
      mealPlanId: String(assignment.mealPlanId),
      date: assignment.date,
      mealType: assignment.mealType,
      startTime: assignment.startTime,
      startAt: assignment.startAt,
      durationMinutes: assignment.durationMinutes,
      servings: assignment.servings ?? null,
      notes: assignment.notes ?? null,
      syncStatus: assignment.syncStatus,
      googleEventId: assignment.googleEventId ?? null,
      recipe: {
        id: String(recipe._id),
        name: recipe.name,
        category: recipe.category,
        imageUrl: recipe.imageUrl ?? null,
        servings: recipe.servings,
        totalTimeMinutes: (recipe.prepTimeMinutes ?? 0) + (recipe.cookTimeMinutes ?? 0),
        preparationTaskCount: recipe.preparationTasks?.length ?? 0,
      },
      taskCount: tasks.length,
      pendingTaskCount: tasks.filter((task) => task.status === TaskStatus.Pending).length,
    };
  }
}
