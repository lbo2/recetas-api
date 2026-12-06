import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MealType,
  PreparationTaskType,
  SyncStatus,
  TaskStatus,
} from '../../common/enums/index.js';
import { DateTimeService } from '../../common/services/date-time.service.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { MealAssignment } from '../meal-assignments/schemas/meal-assignment.schema.js';
import { CalendarDeletionQueueService } from '../google-calendar/services/calendar-deletion-queue.service.js';
import { CalendarSyncService } from '../google-calendar/services/calendar-sync.service.js';
import { PreparationTask } from '../preparation-tasks/schemas/preparation-task.schema.js';
import { TaskGeneratorService } from '../preparation-tasks/task-generator.service.js';
import { MealPlansService } from './meal-plans.service.js';
import { MealPlan } from './schemas/meal-plan.schema.js';

const ZONE = 'America/Santiago';
const UPSERTED_PLAN_ID = new Types.ObjectId();

function exec<T>(value: T) {
  return { exec: vi.fn().mockResolvedValue(value) };
}


/** Cadena de consulta que acepta cualquier combinacion de modificadores. */
function queryChain(result: unknown) {
  const link: Record<string, unknown> = {};
  for (const method of ['sort', 'select', 'populate', 'lean', 'limit', 'skip']) {
    link[method] = vi.fn(() => link);
  }
  link.exec = vi.fn().mockResolvedValue(result);
  return link;
}

/** Comida con su receta ya poblada, como la deja `populate().lean()`. */
function boardAssignment(overrides: Record<string, unknown> = {}) {
  return {
    _id: new Types.ObjectId(),
    mealPlanId: new Types.ObjectId(),
    date: '2026-12-09',
    mealType: MealType.Lunch,
    startTime: '13:00',
    startAt: new Date('2026-12-09T16:00:00.000Z'),
    durationMinutes: 60,
    servings: null,
    notes: null,
    syncStatus: SyncStatus.NotSynced,
    googleEventId: null,
    recipeId: {
      _id: new Types.ObjectId(),
      name: 'Porotos granados',
      category: 'legumes',
      imageUrl: null,
      servings: 4,
      prepTimeMinutes: 30,
      cookTimeMinutes: 60,
      preparationTasks: [{}],
    },
    ...overrides,
  };
}

function boardTask(overrides: Record<string, unknown> = {}) {
  return {
    _id: new Types.ObjectId(),
    name: 'Remojar los porotos',
    type: PreparationTaskType.Soak,
    status: TaskStatus.Pending,
    scheduledDate: '2026-12-08',
    scheduledTime: '20:00',
    mealAssignmentId: new Types.ObjectId(),
    mealDate: '2026-12-09',
    mealType: MealType.Lunch,
    recipeName: 'Porotos granados',
    syncStatus: SyncStatus.NotSynced,
    ...overrides,
  };
}

describe('MealPlansService', () => {
  let service: MealPlansService;
  let planModel: Record<string, ReturnType<typeof vi.fn>>;
  let assignmentModel: Record<string, ReturnType<typeof vi.fn>>;
  let taskModel: Record<string, ReturnType<typeof vi.fn>>;
  let taskGenerator: Record<string, ReturnType<typeof vi.fn>>;

  beforeEach(async () => {
    planModel = {
      findOne: vi.fn(),
      findOneAndUpdate: vi.fn(),
      find: vi.fn(),
      countDocuments: vi.fn(),
      deleteOne: vi.fn(),
    };
    assignmentModel = {
      find: vi.fn(),
      deleteMany: vi.fn(),
      updateOne: vi.fn(),
    };
    taskModel = { find: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue(exec([])) }) };
    taskGenerator = {
      syncForMealPlan: vi.fn().mockResolvedValue({ created: 0, updated: 0, preserved: 0, removed: 0 }),
      removeForMealPlan: vi.fn().mockResolvedValue(0),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        MealPlansService,
        DateTimeService,
        { provide: AppConfigService, useValue: { timezone: ZONE } },
        { provide: getModelToken(MealPlan.name), useValue: planModel },
        { provide: getModelToken(MealAssignment.name), useValue: assignmentModel },
        { provide: getModelToken(PreparationTask.name), useValue: taskModel },
        { provide: TaskGeneratorService, useValue: taskGenerator },
        {
          provide: CalendarSyncService,
          useValue: { triggerBackgroundSync: vi.fn(), countFailures: vi.fn() },
        },
        {
          provide: CalendarDeletionQueueService,
          useValue: { enqueueForCurrentCalendar: vi.fn().mockResolvedValue(0) },
        },
      ],
    }).compile();

    service = moduleRef.get(MealPlansService);
  });

  describe('resolveWeek', () => {
    it('normaliza cualquier dia al lunes de su semana', () => {
      // El 9 de diciembre de 2026 es miercoles.
      expect(service.resolveWeek('2026-12-09')).toMatchObject({
        weekStartDate: '2026-12-07',
        weekEndDate: '2026-12-13',
      });
    });

    it('deja un lunes como inicio de su propia semana', () => {
      expect(service.resolveWeek('2026-12-07').weekStartDate).toBe('2026-12-07');
    });

    it('asigna el domingo a la semana que empezo el lunes anterior', () => {
      expect(service.resolveWeek('2026-12-13').weekStartDate).toBe('2026-12-07');
    });

    it('calcula el instante del lunes a las 00:00 locales', () => {
      // En diciembre Chile esta en UTC-3, de modo que el lunes 00:00 local es
      // el domingo a las 03:00 UTC.
      expect(service.resolveWeek('2026-12-09').weekStart.toISOString()).toBe(
        '2026-12-07T03:00:00.000Z',
      );
    });
  });

  describe('copy', () => {
    const sourceId = new Types.ObjectId();
    const targetId = new Types.ObjectId();
    const recipeId = new Types.ObjectId();

    function setUpCopy(sourceWeek: string, assignments: unknown[]) {
      planModel.findOne.mockReturnValue(
        exec({ _id: sourceId, weekStartDate: sourceWeek, ownerId: new Types.ObjectId() }),
      );
      planModel.findOneAndUpdate.mockReturnValue(exec({ _id: targetId }));
      assignmentModel.find.mockReturnValue({
        sort: vi.fn().mockReturnValue(exec(assignments)),
      });
      assignmentModel.deleteMany.mockReturnValue(exec({ deletedCount: 0 }));
      assignmentModel.updateOne.mockReturnValue(exec({ upsertedCount: 1 }));
    }

    it('conserva el dia de la semana y la hora de cada comida', async () => {
      setUpCopy('2026-12-07', [
        { date: '2026-12-09', mealType: 'lunch', startTime: '13:00', durationMinutes: 60, recipeId },
      ]);

      const result = await service.copy(String(sourceId), {
        targetWeekStartDate: '2026-12-14',
      });

      expect(result.copied).toBe(1);
      // Las comidas copiadas necesitan sus propias tareas.
      expect(taskGenerator.syncForMealPlan).toHaveBeenCalledWith(targetId);

      const [filter, update] = assignmentModel.updateOne.mock.calls[0];
      // Miercoles de la semana origen -> miercoles de la semana destino.
      expect(filter.date).toBe('2026-12-16');
      expect(update.$setOnInsert.startTime).toBe('13:00');
    });

    it('recalcula el instante al cruzar el cambio de horario de verano', async () => {
      // Semana del 31 de agosto de 2026: el lunes esta en UTC-4 y el domingo,
      // tras el adelanto del reloj, en UTC-3.
      setUpCopy('2026-08-31', [
        { date: '2026-08-31', mealType: 'lunch', startTime: '13:00', durationMinutes: 60, recipeId },
      ]);

      await service.copy(String(sourceId), { targetWeekStartDate: '2026-09-07' });

      const [, update] = assignmentModel.updateOne.mock.calls[0];
      // Las 13:00 del 31 de agosto son 17:00 UTC; las 13:00 del 7 de septiembre
      // son 16:00 UTC. Desplazar el instante original en siete dias habria
      // dejado la comida a las 12:00 locales.
      expect(update.$setOnInsert.startTime).toBe('13:00');
      expect((update.$setOnInsert.startAt as Date).toISOString()).toBe('2026-09-07T16:00:00.000Z');
    });

    it('informa como omitidas las comidas que ya existian en el destino', async () => {
      setUpCopy('2026-12-07', [
        { date: '2026-12-07', mealType: 'lunch', startTime: '13:00', durationMinutes: 60, recipeId },
      ]);
      assignmentModel.updateOne.mockReturnValue(exec({ upsertedCount: 0 }));

      const result = await service.copy(String(sourceId), {
        targetWeekStartDate: '2026-12-14',
      });

      expect(result).toMatchObject({ copied: 0, skipped: 1 });
    });

    it('no hace nada si el destino es la misma semana', async () => {
      setUpCopy('2026-12-07', [
        { date: '2026-12-07', mealType: 'lunch', startTime: '13:00', durationMinutes: 60, recipeId },
      ]);

      const result = await service.copy(String(sourceId), {
        targetWeekStartDate: '2026-12-09',
      });

      expect(result).toMatchObject({ copied: 0, skipped: 0, removed: 0, tasksCreated: 0 });
      expect(assignmentModel.updateOne).not.toHaveBeenCalled();
      expect(taskGenerator.syncForMealPlan).not.toHaveBeenCalled();
    });

    it('borra las comidas del destino cuando se pide reemplazarlas', async () => {
      setUpCopy('2026-12-07', []);
      assignmentModel.deleteMany.mockReturnValue(exec({ deletedCount: 4 }));

      const result = await service.copy(String(sourceId), {
        targetWeekStartDate: '2026-12-14',
        replaceExisting: true,
      });

      expect(result.removed).toBe(4);
      expect(assignmentModel.deleteMany).toHaveBeenCalledWith(
        expect.objectContaining({ mealPlanId: targetId }),
      );
    });
  });

  describe('remove', () => {
    it('elimina en cascada las comidas de la planificacion', async () => {
      const planId = new Types.ObjectId();
      planModel.findOne.mockReturnValue(exec({ _id: planId, weekStartDate: '2026-12-07' }));
      assignmentModel.find.mockReturnValue({ select: vi.fn().mockReturnValue(exec([])) });
      assignmentModel.deleteMany.mockReturnValue(exec({ deletedCount: 7 }));
      planModel.deleteOne.mockReturnValue(exec({ deletedCount: 1 }));

      taskGenerator.removeForMealPlan.mockResolvedValue(3);

      await expect(service.remove(String(planId))).resolves.toEqual({
        removedAssignments: 7,
        removedTasks: 3,
      });
      expect(assignmentModel.deleteMany).toHaveBeenCalledWith(
        expect.objectContaining({ mealPlanId: planId }),
      );
    });
  });


  describe('getWeekBoard', () => {
    /** Prepara el tablero con las comidas y tareas indicadas. */
    function setUpBoard(options: {
      plan?: unknown;
      assignments?: unknown[];
      tasks?: unknown[];
    }) {
      planModel.findOne.mockReturnValue(exec(options.plan ?? null));
      assignmentModel.find.mockReturnValue(queryChain(options.assignments ?? []));
      taskModel.find.mockReturnValue(queryChain(options.tasks ?? []));
    }

    it('devuelve los siete dias de la semana, de lunes a domingo', async () => {
      setUpBoard({});

      const board = await service.getWeekBoard('2026-12-09');

      expect(board.weekStartDate).toBe('2026-12-07');
      expect(board.weekEndDate).toBe('2026-12-13');
      expect(board.days.map((day) => day.date)).toEqual([
        '2026-12-07',
        '2026-12-08',
        '2026-12-09',
        '2026-12-10',
        '2026-12-11',
        '2026-12-12',
        '2026-12-13',
      ]);
    });

    it('informa que la semana aun no tiene planificacion', async () => {
      setUpBoard({});

      const board = await service.getWeekBoard('2026-12-09');

      // El tablero se muestra igual: la planificacion se crea al asignar.
      expect(board.mealPlanId).toBeNull();
      expect(board.assignmentCount).toBe(0);
    });

    it('coloca cada comida en su dia', async () => {
      setUpBoard({
        assignments: [
          boardAssignment({ date: '2026-12-09' }),
          boardAssignment({ date: '2026-12-11' }),
        ],
      });

      const board = await service.getWeekBoard('2026-12-09');

      expect(board.days[2].assignments).toHaveLength(1);
      expect(board.days[4].assignments).toHaveLength(1);
      expect(board.assignmentCount).toBe(2);
    });

    it('ordena las comidas del dia en desayuno, almuerzo y cena', async () => {
      setUpBoard({
        assignments: [
          boardAssignment({ mealType: MealType.Dinner, startTime: '20:30' }),
          boardAssignment({ mealType: MealType.Breakfast, startTime: '08:30' }),
          boardAssignment({ mealType: MealType.Lunch, startTime: '13:00' }),
        ],
      });

      const board = await service.getWeekBoard('2026-12-09');

      expect(board.days[2].assignments.map((item) => item.mealType)).toEqual([
        MealType.Breakfast,
        MealType.Lunch,
        MealType.Dinner,
      ]);
    });

    it('muestra la tarea el dia en que hay que hacerla, no el de la comida', async () => {
      setUpBoard({
        assignments: [boardAssignment({ date: '2026-12-09' })],
        tasks: [boardTask({ scheduledDate: '2026-12-08', mealDate: '2026-12-09' })],
      });

      const board = await service.getWeekBoard('2026-12-09');

      // El remojo del martes es para la comida del miercoles.
      expect(board.days[1].tasks).toHaveLength(1);
      expect(board.days[1].tasks[0].mealDate).toBe('2026-12-09');
      expect(board.days[2].tasks).toHaveLength(0);
    });

    it('cuenta las tareas pendientes de cada dia sin contar las resueltas', async () => {
      setUpBoard({
        tasks: [
          boardTask({ scheduledDate: '2026-12-08', status: TaskStatus.Pending }),
          boardTask({ scheduledDate: '2026-12-08', status: TaskStatus.Completed }),
        ],
      });

      const board = await service.getWeekBoard('2026-12-09');

      expect(board.days[1].tasks).toHaveLength(2);
      expect(board.days[1].pendingTaskCount).toBe(1);
      expect(board.taskCount).toBe(2);
      expect(board.pendingTaskCount).toBe(1);
    });

    it('cuenta las tareas de una comida aunque caigan fuera de la semana', async () => {
      const assignment = boardAssignment({ date: '2026-12-07' });
      setUpBoard({
        assignments: [assignment],
        tasks: [
          // Programada el domingo anterior: fuera de la ventana del tablero.
          boardTask({
            scheduledDate: '2026-12-06',
            mealAssignmentId: assignment._id,
            status: TaskStatus.Pending,
          }),
        ],
      });

      const board = await service.getWeekBoard('2026-12-09');

      expect(board.days[0].assignments[0].taskCount).toBe(1);
      expect(board.days[0].assignments[0].pendingTaskCount).toBe(1);
      // Pero no se muestra como tarea de ningun dia de esta semana.
      expect(board.days.every((day) => day.tasks.length === 0)).toBe(true);
    });

    it('resuelve el nombre y el tiempo total de la receta', async () => {
      setUpBoard({ assignments: [boardAssignment()] });

      const board = await service.getWeekBoard('2026-12-09');
      const view = board.days[2].assignments[0];

      expect(view.recipe).toMatchObject({
        name: 'Porotos granados',
        totalTimeMinutes: 90,
        preparationTaskCount: 1,
      });
    });

    it('marca que dia es hoy', async () => {
      setUpBoard({});
      const today = new Date();
      const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(
        today.getDate(),
      ).padStart(2, '0')}`;

      const board = await service.getWeekBoard(iso);
      const marked = board.days.filter((day) => day.isToday);

      expect(marked).toHaveLength(1);
    });

    it('sin fecha usa la semana actual', async () => {
      setUpBoard({});

      const board = await service.getWeekBoard();

      expect(board.days.some((day) => day.isToday)).toBe(true);
    });
  });

  describe('removeIfEmpty', () => {
    const planId = new Types.ObjectId();

    it('descarta la planificacion que quedo sin comidas', async () => {
      planModel.findOne.mockReturnValue(exec({ _id: planId, weekStartDate: '2026-12-07' }));
      assignmentModel.countDocuments = vi.fn().mockReturnValue(exec(0));
      planModel.deleteOne.mockReturnValue(exec({ deletedCount: 1 }));

      await expect(service.removeIfEmpty(planId)).resolves.toBe(true);
      expect(planModel.deleteOne).toHaveBeenCalled();
    });

    it('conserva la planificacion que todavia tiene comidas', async () => {
      planModel.findOne.mockReturnValue(exec({ _id: planId, weekStartDate: '2026-12-07' }));
      assignmentModel.countDocuments = vi.fn().mockReturnValue(exec(2));

      await expect(service.removeIfEmpty(planId)).resolves.toBe(false);
      expect(planModel.deleteOne).not.toHaveBeenCalled();
    });

    it('conserva la planificacion vacia a la que el usuario le puso nombre', async () => {
      planModel.findOne.mockReturnValue(
        exec({ _id: planId, weekStartDate: '2026-12-07', name: 'Semana de porotos' }),
      );
      assignmentModel.countDocuments = vi.fn().mockReturnValue(exec(0));

      // El nombre es informacion del usuario, no un contenedor automatico.
      await expect(service.removeIfEmpty(planId)).resolves.toBe(false);
      expect(planModel.deleteOne).not.toHaveBeenCalled();
    });
  });

  describe('findOrCreateForDate', () => {
    it('usa upsert sobre la semana normalizada para no duplicar planificaciones', async () => {
      planModel.findOneAndUpdate.mockReturnValue(exec({ _id: UPSERTED_PLAN_ID }));

      await service.findOrCreateForDate('2026-12-09');

      const [filter, update, options] = planModel.findOneAndUpdate.mock.calls[0];
      expect(filter.weekStartDate).toBe('2026-12-07');
      expect(update.$setOnInsert.weekEndDate).toBe('2026-12-13');
      expect(options).toMatchObject({ upsert: true, returnDocument: 'after' });
    });
  });
});
