import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { QueryFilter } from 'mongoose';
import { DEFAULT_OWNER_ID } from '../../common/constants.js';
import { buildPaginatedResult, PaginatedResultDto, SortOrder } from '../../common/dto/index.js';
import { TaskStatus } from '../../common/enums/index.js';
import { DateTimeService } from '../../common/services/date-time.service.js';
import { CalendarSyncService } from '../google-calendar/services/calendar-sync.service.js';
import {
  GroupedTasksDto,
  QueryPreparationTasksDto,
  RegenerateTasksDto,
  TaskDayGroupDto,
} from './dto/index.js';
import { PreparationTask, PreparationTaskDocument } from './schemas/preparation-task.schema.js';
import { TaskGeneratorService, TaskSyncResult } from './task-generator.service.js';

@Injectable()
export class PreparationTasksService {
  constructor(
    @InjectModel(PreparationTask.name)
    private readonly taskModel: Model<PreparationTask>,
    private readonly generator: TaskGeneratorService,
    private readonly calendarSync: CalendarSyncService,
    private readonly dateTime: DateTimeService,
  ) {}

  private get ownerId(): Types.ObjectId {
    return new Types.ObjectId(DEFAULT_OWNER_ID);
  }

  async findAll(
    query: QueryPreparationTasksDto,
  ): Promise<PaginatedResultDto<PreparationTaskDocument>> {
    const filter = this.buildFilter(query);
    const direction = query.order === SortOrder.Asc ? 1 : -1;

    const [items, total] = await Promise.all([
      this.taskModel
        .find(filter)
        .sort({ scheduledAt: direction })
        .skip(query.skip)
        .limit(query.limit)
        .exec(),
      this.taskModel.countDocuments(filter).exec(),
    ]);

    return buildPaginatedResult(items, total, query.page, query.limit);
  }

  /** Tareas agrupadas por dia, que es como las muestra la vista de tareas. */
  async findGrouped(query: QueryPreparationTasksDto): Promise<GroupedTasksDto> {
    const filter = this.buildFilter(query);
    const direction = query.order === SortOrder.Asc ? 1 : -1;

    const tasks = await this.taskModel
      .find(filter)
      .sort({ scheduledAt: direction })
      .limit(500)
      .exec();

    const today = this.dateTime.today();
    const byDate = new Map<string, PreparationTaskDocument[]>();

    for (const task of tasks) {
      const group = byDate.get(task.scheduledDate);
      if (group) group.push(task);
      else byDate.set(task.scheduledDate, [task]);
    }

    const groups: TaskDayGroupDto[] = [...byDate.entries()].map(([date, dayTasks]) => ({
      date,
      isToday: date === today,
      isPast: date < today,
      tasks: dayTasks,
      pendingCount: dayTasks.filter((task) => task.status === TaskStatus.Pending).length,
    }));

    return {
      groups,
      total: tasks.length,
      pendingTotal: groups.reduce((sum, group) => sum + group.pendingCount, 0),
    };
  }

  /** Tareas pendientes desde ahora hasta dentro de `days` dias. */
  async findUpcoming(days = 7, limit = 50): Promise<PreparationTaskDocument[]> {
    const now = this.dateTime.now();

    return this.taskModel
      .find({
        ownerId: this.ownerId,
        status: TaskStatus.Pending,
        scheduledAt: {
          $gte: this.dateTime.toDate(now.startOf('day')),
          $lte: this.dateTime.toDate(now.plus({ days }).endOf('day')),
        },
      })
      .sort({ scheduledAt: 1 })
      .limit(limit)
      .exec();
  }

  /** Tareas pendientes cuya hora ya paso y siguen sin marcarse. */
  async findOverdue(limit = 50): Promise<PreparationTaskDocument[]> {
    return this.taskModel
      .find({
        ownerId: this.ownerId,
        status: TaskStatus.Pending,
        scheduledAt: { $lt: this.dateTime.toDate(this.dateTime.now()) },
      })
      .sort({ scheduledAt: 1 })
      .limit(limit)
      .exec();
  }

  async findOne(id: string): Promise<PreparationTaskDocument> {
    const task = await this.taskModel.findOne({ _id: id, ownerId: this.ownerId }).exec();

    if (!task) {
      throw new NotFoundException({
        message: `No existe una tarea con el identificador ${id}.`,
        code: 'PREPARATION_TASK_NOT_FOUND',
      });
    }

    return task;
  }

  /**
   * Cambia el estado de una tarea. Completar deja constancia del momento;
   * volver a pendiente lo borra, de modo que deshacer no deja rastros falsos.
   */
  async updateStatus(id: string, status: TaskStatus): Promise<PreparationTaskDocument> {
    const task = await this.findOne(id);

    task.status = status;
    task.completedAt = status === TaskStatus.Completed ? this.dateTime.toDate(this.dateTime.now()) : null;

    const saved = await task.save();

    /*
     * Cancelar una tarea tiene que quitar su recordatorio del calendario: ya no
     * va a ocurrir. Las completadas conservan el evento, que deja constancia de
     * lo que se hizo ese dia.
     */
    if (status === TaskStatus.Cancelled) {
      this.calendarSync.triggerBackgroundSync('tarea cancelada');
    }

    return saved;
  }

  /** Fuerza el recalculo de tareas de una comida o de una receta. */
  async regenerate(dto: RegenerateTasksDto): Promise<TaskSyncResult> {
    if (dto.mealAssignmentId) {
      const result = await this.generator.syncForAssignment(dto.mealAssignmentId);
      this.calendarSync.triggerBackgroundSync('tareas recalculadas');
      return result;
    }

    if (dto.recipeId) {
      // Sin fecha se recalcula desde hoy: las comidas pasadas no se tocan.
      const result = await this.generator.syncForRecipe(
        dto.recipeId,
        dto.from ?? this.dateTime.today(),
      );
      this.calendarSync.triggerBackgroundSync('tareas recalculadas');
      return result;
    }

    throw new BadRequestException({
      message: 'Indica mealAssignmentId o recipeId para recalcular las tareas.',
      code: 'REGENERATE_TARGET_REQUIRED',
    });
  }

  /** Resumen para el panel de inicio. */
  async countByStatus(): Promise<Record<TaskStatus, number>> {
    const result = await this.taskModel
      .aggregate<{ _id: TaskStatus; count: number }>([
        { $match: { ownerId: this.ownerId } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ])
      .exec();

    const counts = {
      [TaskStatus.Pending]: 0,
      [TaskStatus.Completed]: 0,
      [TaskStatus.Cancelled]: 0,
    };

    for (const entry of result) counts[entry._id] = entry.count;
    return counts;
  }

  private buildFilter(query: QueryPreparationTasksDto): QueryFilter<PreparationTask> {
    const filter: QueryFilter<PreparationTask> = { ownerId: this.ownerId };

    if (query.from || query.to) {
      filter.scheduledDate = {
        ...(query.from ? { $gte: query.from } : {}),
        ...(query.to ? { $lte: query.to } : {}),
      };
    }
    if (query.status?.length) filter.status = { $in: query.status };
    if (query.type?.length) filter.type = { $in: query.type };
    if (query.mealAssignmentId) {
      filter.mealAssignmentId = new Types.ObjectId(query.mealAssignmentId);
    }
    if (query.recipeId) filter.recipeId = new Types.ObjectId(query.recipeId);

    return filter;
  }
}
