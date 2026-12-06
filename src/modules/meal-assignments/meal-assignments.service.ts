import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { QueryFilter } from 'mongoose';
import { DEFAULT_OWNER_ID } from '../../common/constants.js';
import { buildPaginatedResult, PaginatedResultDto, SortOrder } from '../../common/dto/index.js';
import { MealType } from '../../common/enums/index.js';
import { DateTimeService } from '../../common/services/date-time.service.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { CalendarDeletionQueueService } from '../google-calendar/services/calendar-deletion-queue.service.js';
import { CalendarSyncService } from '../google-calendar/services/calendar-sync.service.js';
import { MealPlansService } from '../meal-plans/meal-plans.service.js';
import { TaskGeneratorService } from '../preparation-tasks/task-generator.service.js';
import { RecipesService } from '../recipes/recipes.service.js';
import { CreateMealAssignmentDto } from './dto/create-meal-assignment.dto.js';
import { QueryMealAssignmentsDto } from './dto/query-meal-assignments.dto.js';
import { UpdateMealAssignmentDto } from './dto/update-meal-assignment.dto.js';
import { PreparationTask } from '../preparation-tasks/schemas/preparation-task.schema.js';
import { MealAssignment, MealAssignmentDocument } from './schemas/meal-assignment.schema.js';

interface MongoDuplicateKeyError {
  code?: number;
}

const DUPLICATE_KEY = 11000;

@Injectable()
export class MealAssignmentsService {
  private readonly logger = new Logger(MealAssignmentsService.name);

  constructor(
    @InjectModel(MealAssignment.name)
    private readonly assignmentModel: Model<MealAssignment>,
    @InjectModel(PreparationTask.name)
    private readonly taskModel: Model<PreparationTask>,
    private readonly mealPlansService: MealPlansService,
    private readonly recipesService: RecipesService,
    private readonly taskGenerator: TaskGeneratorService,
    private readonly calendarSync: CalendarSyncService,
    private readonly deletionQueue: CalendarDeletionQueueService,
    private readonly dateTime: DateTimeService,
    private readonly config: AppConfigService,
  ) {}

  private get ownerId(): Types.ObjectId {
    return new Types.ObjectId(DEFAULT_OWNER_ID);
  }

  /** Hora por defecto de cada tipo de comida, configurable por entorno. */
  private defaultStartTime(mealType: MealType): string {
    const times = this.config.defaultMealTimes;

    switch (mealType) {
      case MealType.Breakfast:
        return times.breakfast;
      case MealType.Lunch:
        return times.lunch;
      case MealType.Dinner:
        return times.dinner;
    }
  }

  async create(dto: CreateMealAssignmentDto): Promise<MealAssignmentDocument> {
    // Valida que la receta exista y pertenezca al dueno; lanza 404 si no.
    await this.recipesService.findOne(dto.recipeId);

    const plan = await this.mealPlansService.findOrCreateForDate(dto.date);
    const startTime = dto.startTime ?? this.defaultStartTime(dto.mealType);

    try {
      const assignment = await this.assignmentModel.create({
        ownerId: this.ownerId,
        mealPlanId: plan._id,
        recipeId: new Types.ObjectId(dto.recipeId),
        date: dto.date,
        mealType: dto.mealType,
        startTime,
        startAt: this.dateTime.toDate(this.dateTime.fromWallClock(dto.date, startTime)),
        durationMinutes: dto.durationMinutes ?? this.config.defaultMealDurationMinutes,
        servings: dto.servings ?? null,
        notes: dto.notes ?? null,
      });

      // Las tareas de preparacion se generan aqui, en el backend, en cuanto la
      // comida existe. El frontend nunca calcula fechas de recordatorios.
      const tasks = await this.taskGenerator.syncForAssignment(assignment._id);

      this.logger.log(
        `Receta ${dto.recipeId} asignada al ${dto.date} (${dto.mealType}) a las ${startTime}; ` +
          `${tasks.created} ${tasks.created === 1 ? 'tarea generada' : 'tareas generadas'}`,
      );

      // El calendario se actualiza en segundo plano: la respuesta al usuario no
      // depende de que Google responda.
      this.calendarSync.triggerBackgroundSync('comida creada');

      return assignment;
    } catch (error) {
      throw this.translateDuplicate(error, dto.date);
    }
  }

  async findAll(
    query: QueryMealAssignmentsDto,
  ): Promise<PaginatedResultDto<MealAssignmentDocument>> {
    const filter: QueryFilter<MealAssignment> = { ownerId: this.ownerId };

    if (query.from || query.to) {
      filter.date = {
        ...(query.from ? { $gte: query.from } : {}),
        ...(query.to ? { $lte: query.to } : {}),
      };
    }
    if (query.mealType) filter.mealType = query.mealType;
    if (query.recipeId) filter.recipeId = new Types.ObjectId(query.recipeId);
    if (query.mealPlanId) filter.mealPlanId = new Types.ObjectId(query.mealPlanId);

    const direction = query.order === SortOrder.Asc ? 1 : -1;

    const [items, total] = await Promise.all([
      this.assignmentModel
        .find(filter)
        .sort({ startAt: direction })
        .skip(query.skip)
        .limit(query.limit)
        .populate('recipeId', 'name category imageUrl servings prepTimeMinutes cookTimeMinutes')
        .exec(),
      this.assignmentModel.countDocuments(filter).exec(),
    ]);

    return buildPaginatedResult(items, total, query.page, query.limit);
  }

  async findOne(id: string): Promise<MealAssignmentDocument> {
    const assignment = await this.assignmentModel
      .findOne({ _id: id, ownerId: this.ownerId })
      .populate('recipeId', 'name category imageUrl servings prepTimeMinutes cookTimeMinutes')
      .exec();

    if (!assignment) {
      throw new NotFoundException({
        message: `No existe una comida asignada con el identificador ${id}.`,
        code: 'MEAL_ASSIGNMENT_NOT_FOUND',
      });
    }

    return assignment;
  }

  /**
   * Actualiza una comida. Si cambia el dia o la hora se recalcula el instante
   * en la zona de la aplicacion, y si el nuevo dia cae en otra semana la comida
   * se mueve a la planificacion correspondiente.
   */
  async update(id: string, dto: UpdateMealAssignmentDto): Promise<MealAssignmentDocument> {
    const assignment = await this.assignmentModel
      .findOne({ _id: id, ownerId: this.ownerId })
      .exec();

    if (!assignment) {
      throw new NotFoundException({
        message: `No existe una comida asignada con el identificador ${id}.`,
        code: 'MEAL_ASSIGNMENT_NOT_FOUND',
      });
    }

    if (dto.recipeId && dto.recipeId !== String(assignment.recipeId)) {
      await this.recipesService.findOne(dto.recipeId);
      assignment.recipeId = new Types.ObjectId(dto.recipeId);
    }

    const date = dto.date ?? assignment.date;
    const mealType = dto.mealType ?? assignment.mealType;
    // Al cambiar el tipo de comida sin indicar hora, se adopta la hora por
    // defecto del tipo nuevo; mantener la anterior seria desconcertante.
    const startTime =
      dto.startTime ??
      (dto.mealType && dto.mealType !== assignment.mealType
        ? this.defaultStartTime(dto.mealType)
        : assignment.startTime);

    const dayChanged = date !== assignment.date;

    assignment.date = date;
    assignment.mealType = mealType;
    assignment.startTime = startTime;
    assignment.startAt = this.dateTime.toDate(this.dateTime.fromWallClock(date, startTime));

    if (dto.durationMinutes !== undefined) assignment.durationMinutes = dto.durationMinutes;
    if (dto.servings !== undefined) assignment.servings = dto.servings ?? null;
    if (dto.notes !== undefined) assignment.notes = dto.notes ?? null;

    if (dayChanged) {
      const plan = await this.mealPlansService.findOrCreateForDate(date);
      assignment.mealPlanId = plan._id;
    }

    try {
      const saved = await assignment.save();

      // Mover la comida o cambiar su receta recalcula las tareas pendientes.
      // Las completadas o canceladas quedan intactas.
      await this.taskGenerator.syncForAssignment(saved._id);

      this.calendarSync.triggerBackgroundSync('comida modificada');

      return saved;
    } catch (error) {
      throw this.translateDuplicate(error, date);
    }
  }

  /**
   * Quita una comida de la planificacion y, con ella, sus tareas: los
   * recordatorios existian solo para esa comida.
   */
  async remove(id: string): Promise<{ removedTasks: number }> {
    const assignment = await this.assignmentModel
      .findOne({ _id: id, ownerId: this.ownerId })
      .exec();

    if (!assignment) {
      throw new NotFoundException({
        message: `No existe una comida asignada con el identificador ${id}.`,
        code: 'MEAL_ASSIGNMENT_NOT_FOUND',
      });
    }

    /*
     * Los eventos del calendario se encolan para borrar ANTES de eliminar los
     * documentos: una vez borrados se perderia el identificador remoto y el
     * evento quedaria huerfano en el calendario del usuario.
     */
    const tasks = await this.taskModel
      .find({ ownerId: this.ownerId, mealAssignmentId: assignment._id })
      .select('googleEventId name')
      .exec();

    await this.deletionQueue.enqueueForCurrentCalendar([
      {
        eventId: assignment.googleEventId,
        source: 'meal',
        label: `${assignment.mealType} del ${assignment.date}`,
      },
      ...tasks.map((task) => ({
        eventId: task.googleEventId,
        source: 'task' as const,
        label: task.name,
      })),
    ]);

    const removedTasks = await this.taskGenerator.removeForAssignment(assignment._id);
    await this.assignmentModel.deleteOne({ _id: assignment._id, ownerId: this.ownerId }).exec();

    // Si era la ultima comida de la semana, el contenedor tampoco tiene razon
    // de ser: se creo solo al asignar la primera.
    await this.mealPlansService.removeIfEmpty(assignment.mealPlanId);

    this.logger.log(
      `Comida ${id} eliminada junto con ${removedTasks} ` +
        `${removedTasks === 1 ? 'tarea' : 'tareas'}`,
    );

    // Vacia la cola de borrados que se acaba de llenar.
    this.calendarSync.triggerBackgroundSync('comida eliminada');

    return { removedTasks };
  }

  /** Comidas desde ahora en adelante, para el panel de inicio. */
  async findUpcoming(limit = 5): Promise<MealAssignmentDocument[]> {
    return this.assignmentModel
      .find({ ownerId: this.ownerId, startAt: { $gte: this.dateTime.toDate(this.dateTime.now()) } })
      .sort({ startAt: 1 })
      .limit(limit)
      .populate('recipeId', 'name category imageUrl')
      .exec();
  }

  /**
   * Traduce el error de clave duplicada a un 409 con un mensaje util. La regla
   * la impone el indice unico: la misma receta no se asigna dos veces al mismo
   * dia y tipo de comida.
   */
  private translateDuplicate(error: unknown, date: string): unknown {
    if ((error as MongoDuplicateKeyError)?.code === DUPLICATE_KEY) {
      return new ConflictException({
        message: `Esa receta ya esta asignada al ${date} para esta comida.`,
        code: 'MEAL_ASSIGNMENT_DUPLICATE',
      });
    }
    return error;
  }
}
