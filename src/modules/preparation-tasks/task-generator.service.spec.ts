import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AnticipationUnit,
  MealType,
  PreparationTaskType,
  SyncStatus,
  TaskStatus,
} from '../../common/enums/index.js';
import { DateTimeService } from '../../common/services/date-time.service.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { CalendarDeletionQueueService } from '../google-calendar/services/calendar-deletion-queue.service.js';
import { MealAssignment } from '../meal-assignments/schemas/meal-assignment.schema.js';
import { Recipe } from '../recipes/schemas/recipe.schema.js';
import { PreparationTask } from './schemas/preparation-task.schema.js';
import { TaskGeneratorService } from './task-generator.service.js';

const ZONE = 'America/Santiago';
const ASSIGNMENT_ID = new Types.ObjectId();
const PLAN_ID = new Types.ObjectId();
const RECIPE_ID = new Types.ObjectId();
const TEMPLATE_A = new Types.ObjectId();
const TEMPLATE_B = new Types.ObjectId();

const configStub = { timezone: ZONE, defaultTaskDurationMinutes: 15 } as AppConfigService;

function exec<T>(value: T) {
  return { exec: vi.fn().mockResolvedValue(value) };
}

/** Comida del ejemplo del enunciado: miercoles 10 de diciembre a las 13:00. */
function meal(overrides: Partial<MealAssignment> = {}) {
  return {
    _id: ASSIGNMENT_ID,
    mealPlanId: PLAN_ID,
    recipeId: RECIPE_ID,
    date: '2026-12-10',
    mealType: MealType.Lunch,
    startTime: '13:00',
    // 13:00 en Santiago, diciembre (UTC-3).
    startAt: new Date('2026-12-10T16:00:00.000Z'),
    ...overrides,
  };
}

function template(id: Types.ObjectId, overrides: Record<string, unknown> = {}) {
  return {
    _id: id,
    name: 'Remojar los porotos',
    description: 'Cubrirlos con agua fria.',
    anticipationAmount: 1,
    anticipationUnit: AnticipationUnit.Days,
    suggestedTime: '20:00',
    type: PreparationTaskType.Soak,
    ...overrides,
  };
}

function existingTask(overrides: Record<string, unknown> = {}) {
  return {
    _id: new Types.ObjectId(),
    mealAssignmentId: ASSIGNMENT_ID,
    mealPlanId: PLAN_ID,
    templateId: TEMPLATE_A,
    recipeId: RECIPE_ID,
    status: TaskStatus.Pending,
    scheduledAt: new Date('2026-12-09T23:00:00.000Z'),
    googleEventId: null,
    ...overrides,
  };
}

describe('TaskGeneratorService', () => {
  let service: TaskGeneratorService;
  let taskModel: Record<string, ReturnType<typeof vi.fn>>;
  let assignmentModel: Record<string, ReturnType<typeof vi.fn>>;
  let recipeModel: Record<string, ReturnType<typeof vi.fn>>;
  let deletionQueue: Record<string, ReturnType<typeof vi.fn>>;

  beforeEach(async () => {
    taskModel = {
      find: vi.fn().mockReturnValue(exec([])),
      bulkWrite: vi.fn().mockResolvedValue({}),
      deleteMany: vi.fn().mockReturnValue(exec({ deletedCount: 0 })),
    };
    assignmentModel = { findOne: vi.fn(), find: vi.fn() };
    recipeModel = { findOne: vi.fn() };
    deletionQueue = { enqueueForCurrentCalendar: vi.fn().mockResolvedValue(0) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        TaskGeneratorService,
        DateTimeService,
        { provide: AppConfigService, useValue: configStub },
        { provide: getModelToken(PreparationTask.name), useValue: taskModel },
        { provide: getModelToken(MealAssignment.name), useValue: assignmentModel },
        { provide: getModelToken(Recipe.name), useValue: recipeModel },
        { provide: CalendarDeletionQueueService, useValue: deletionQueue },
      ],
    }).compile();

    service = moduleRef.get(TaskGeneratorService);
  });

  function setUp(options: {
    assignment?: ReturnType<typeof meal> | null;
    templates?: ReturnType<typeof template>[];
    existing?: ReturnType<typeof existingTask>[];
    recipeName?: string;
  }) {
    assignmentModel.findOne.mockReturnValue(
      exec(options.assignment === undefined ? meal() : options.assignment),
    );
    recipeModel.findOne.mockReturnValue(
      exec(
        options.assignment === null
          ? null
          : {
              _id: RECIPE_ID,
              name: options.recipeName ?? 'Porotos granados',
              preparationTasks: options.templates ?? [],
            },
      ),
    );
    taskModel.find.mockReturnValue(exec(options.existing ?? []));
  }

  /** Operaciones de upsert que se enviaron al bulkWrite. */
  function upserts(): { filter: Record<string, unknown>; update: Record<string, never> }[] {
    const operations = taskModel.bulkWrite.mock.calls[0]?.[0] ?? [];
    return operations
      .filter((op: Record<string, unknown>) => 'updateOne' in op)
      .map((op: { updateOne: unknown }) => op.updateOne);
  }

  describe('calculo de la fecha de la tarea', () => {
    it('genera el recordatorio el dia anterior a la hora sugerida', async () => {
      setUp({ templates: [template(TEMPLATE_A)] });

      const result = await service.syncForAssignment(ASSIGNMENT_ID);

      expect(result).toMatchObject({ created: 1, updated: 0, preserved: 0, removed: 0 });

      const [{ update }] = upserts();
      const fields = (update as unknown as { $set: Record<string, unknown> }).$set;
      // El ejemplo del enunciado: porotos del miercoles 10 -> remojo el martes 9 a las 20:00.
      expect(fields.scheduledDate).toBe('2026-12-09');
      expect(fields.scheduledTime).toBe('20:00');
      expect((fields.scheduledAt as Date).toISOString()).toBe('2026-12-09T23:00:00.000Z');
    });

    it('genera una tarea por cada plantilla de la receta', async () => {
      setUp({
        templates: [
          template(TEMPLATE_A),
          template(TEMPLATE_B, {
            name: 'Descongelar el pollo',
            anticipationAmount: 12,
            anticipationUnit: AnticipationUnit.Hours,
            suggestedTime: null,
            type: PreparationTaskType.Thaw,
          }),
        ],
      });

      const result = await service.syncForAssignment(ASSIGNMENT_ID);

      expect(result.created).toBe(2);

      const sets = upserts().map(
        (op) => (op.update as unknown as { $set: Record<string, unknown> }).$set,
      );
      expect(sets[1].scheduledDate).toBe('2026-12-10');
      // 12 horas antes de las 13:00 son las 01:00 del mismo dia.
      expect(sets[1].scheduledTime).toBe('01:00');
    });

    it('trata la anticipacion en dias como calendario al cruzar el cambio de horario', async () => {
      // Comida el domingo 6 de septiembre de 2026, dia del adelanto del reloj.
      setUp({
        assignment: meal({ date: '2026-09-06', startAt: new Date('2026-09-06T16:00:00.000Z') }),
        templates: [template(TEMPLATE_A)],
      });

      await service.syncForAssignment(ASSIGNMENT_ID);

      const [{ update }] = upserts();
      const fields = (update as unknown as { $set: Record<string, unknown> }).$set;
      expect(fields.scheduledDate).toBe('2026-09-05');
      expect(fields.scheduledTime).toBe('20:00');
      // El 5 de septiembre aun esta en UTC-4: 20:00 locales son 00:00 UTC del dia 6.
      expect((fields.scheduledAt as Date).toISOString()).toBe('2026-09-06T00:00:00.000Z');
    });

    it('copia el contexto de la comida en la tarea', async () => {
      setUp({ templates: [template(TEMPLATE_A)], recipeName: 'Porotos granados' });

      await service.syncForAssignment(ASSIGNMENT_ID);

      const fields = (upserts()[0].update as unknown as { $set: Record<string, unknown> }).$set;
      expect(fields).toMatchObject({
        mealDate: '2026-12-10',
        mealType: MealType.Lunch,
        recipeName: 'Porotos granados',
        durationMinutes: 15,
        anticipationAmount: 1,
        anticipationUnit: AnticipationUnit.Days,
        suggestedTime: '20:00',
      });
    });
  });

  describe('idempotencia', () => {
    it('identifica cada tarea por comida y plantilla', async () => {
      setUp({ templates: [template(TEMPLATE_A)] });

      await service.syncForAssignment(ASSIGNMENT_ID);

      const [{ filter }] = upserts();
      expect(filter).toMatchObject({
        mealAssignmentId: ASSIGNMENT_ID,
        templateId: TEMPLATE_A,
      });
      expect((upserts()[0] as unknown as { upsert: boolean }).upsert).toBe(true);
    });

    it('no cuenta como cambio una tarea pendiente que ya estaba en su fecha', async () => {
      setUp({
        templates: [template(TEMPLATE_A)],
        existing: [existingTask()],
      });

      const result = await service.syncForAssignment(ASSIGNMENT_ID);

      expect(result).toMatchObject({ created: 0, updated: 0, preserved: 0, removed: 0 });
    });

    it('recalcula la tarea pendiente cuando la comida cambio de fecha', async () => {
      setUp({
        templates: [template(TEMPLATE_A)],
        existing: [existingTask({ scheduledAt: new Date('2026-12-01T23:00:00.000Z') })],
      });

      const result = await service.syncForAssignment(ASSIGNMENT_ID);

      expect(result.updated).toBe(1);
      const fields = (upserts()[0].update as unknown as { $set: Record<string, unknown> }).$set;
      expect(fields.scheduledDate).toBe('2026-12-09');
    });
  });

  describe('tareas completadas y canceladas', () => {
    it('no toca una tarea completada', async () => {
      setUp({
        templates: [template(TEMPLATE_A)],
        existing: [existingTask({ status: TaskStatus.Completed })],
      });

      const result = await service.syncForAssignment(ASSIGNMENT_ID);

      expect(result).toMatchObject({ created: 0, updated: 0, preserved: 1, removed: 0 });
      expect(taskModel.bulkWrite).not.toHaveBeenCalled();
    });

    it('no toca una tarea cancelada', async () => {
      setUp({
        templates: [template(TEMPLATE_A)],
        existing: [existingTask({ status: TaskStatus.Cancelled })],
      });

      const result = await service.syncForAssignment(ASSIGNMENT_ID);

      expect(result.preserved).toBe(1);
      expect(taskModel.bulkWrite).not.toHaveBeenCalled();
    });

    it('actualiza el vinculo con la semana de una tarea completada cuya comida se movio', async () => {
      const otherPlan = new Types.ObjectId();
      setUp({
        templates: [template(TEMPLATE_A)],
        existing: [existingTask({ status: TaskStatus.Completed, mealPlanId: otherPlan })],
      });

      const result = await service.syncForAssignment(ASSIGNMENT_ID);

      // Sigue contando como preservada: su fecha, hora y estado no cambian.
      expect(result.preserved).toBe(1);

      // Pero el vinculo con la planificacion se corrige, porque es el campo que
      // usa el borrado en cascada de una semana.
      const operations = taskModel.bulkWrite.mock.calls[0][0];
      expect(operations).toHaveLength(1);
      expect(operations[0].updateOne.update.$set).toEqual({ mealPlanId: PLAN_ID });
    });

    it('no toca una tarea completada que ya apunta a la semana correcta', async () => {
      setUp({
        templates: [template(TEMPLATE_A)],
        existing: [existingTask({ status: TaskStatus.Completed, mealPlanId: PLAN_ID })],
      });

      await service.syncForAssignment(ASSIGNMENT_ID);

      expect(taskModel.bulkWrite).not.toHaveBeenCalled();
    });

    it('conserva una tarea completada aunque su plantilla ya no exista', async () => {
      setUp({
        templates: [],
        existing: [existingTask({ status: TaskStatus.Completed })],
      });

      const result = await service.syncForAssignment(ASSIGNMENT_ID);

      // Es historia de algo que el usuario ya hizo.
      expect(result.removed).toBe(0);
      expect(taskModel.bulkWrite).not.toHaveBeenCalled();
    });
  });

  describe('limpieza de tareas obsoletas', () => {
    it('elimina la tarea pendiente cuya plantilla desaparecio de la receta', async () => {
      setUp({
        templates: [template(TEMPLATE_B)],
        existing: [existingTask({ templateId: TEMPLATE_A })],
      });

      const result = await service.syncForAssignment(ASSIGNMENT_ID);

      expect(result).toMatchObject({ created: 1, removed: 1 });
      const operations = taskModel.bulkWrite.mock.calls[0][0];
      expect(operations.some((op: Record<string, unknown>) => 'deleteMany' in op)).toBe(true);
    });

    it('encola el borrado del evento de una tarea obsoleta que ya estaba en el calendario', async () => {
      setUp({
        templates: [template(TEMPLATE_B)],
        existing: [existingTask({ templateId: TEMPLATE_A, googleEventId: 'evento-tarea' })],
      });

      await service.syncForAssignment(ASSIGNMENT_ID);

      // Si no se encolara, quedaria un recordatorio huerfano en el calendario.
      expect(deletionQueue.enqueueForCurrentCalendar).toHaveBeenCalledWith([
        expect.objectContaining({ eventId: 'evento-tarea', source: 'task' }),
      ]);
    });

    it('elimina las tareas pendientes de la receta anterior cuando la comida cambia de receta', async () => {
      const otherRecipe = new Types.ObjectId();
      setUp({
        templates: [template(TEMPLATE_A)],
        existing: [existingTask({ recipeId: otherRecipe })],
      });

      const result = await service.syncForAssignment(ASSIGNMENT_ID);

      expect(result.removed).toBe(1);
    });

    it('limpia las tareas pendientes si la receta ya no existe', async () => {
      assignmentModel.findOne.mockReturnValue(exec(meal()));
      recipeModel.findOne.mockReturnValue(exec(null));
      taskModel.deleteMany.mockReturnValue(exec({ deletedCount: 2 }));

      const result = await service.syncForAssignment(ASSIGNMENT_ID);

      expect(result.removed).toBe(2);
      expect(taskModel.deleteMany).toHaveBeenCalledWith(
        expect.objectContaining({ status: TaskStatus.Pending }),
      );
    });
  });

  describe('sincronizacion con el calendario', () => {
    it('deja pendiente de sincronizar una tarea que ya tenia evento y cambio de fecha', async () => {
      setUp({
        templates: [template(TEMPLATE_A)],
        existing: [
          existingTask({
            scheduledAt: new Date('2026-12-01T23:00:00.000Z'),
            googleEventId: 'evento-123',
          }),
        ],
      });

      await service.syncForAssignment(ASSIGNMENT_ID);

      const fields = (upserts()[0].update as unknown as { $set: Record<string, unknown> }).$set;
      expect(fields.syncStatus).toBe(SyncStatus.Pending);
    });

    it('no fuerza la resincronizacion si la fecha no cambio', async () => {
      setUp({
        templates: [template(TEMPLATE_A)],
        existing: [existingTask({ googleEventId: 'evento-123' })],
      });

      await service.syncForAssignment(ASSIGNMENT_ID);

      const fields = (upserts()[0].update as unknown as { $set: Record<string, unknown> }).$set;
      expect(fields.syncStatus).toBeUndefined();
    });
  });


  describe('recalculo por receta y por semana', () => {
    it('solo alcanza las comidas desde la fecha indicada', async () => {
      assignmentModel.find.mockReturnValue({
        select: vi.fn().mockReturnValue(exec([])),
      });

      await service.syncForRecipe(RECIPE_ID, '2026-12-06');

      const [filter] = assignmentModel.find.mock.calls[0];
      // Lo ya cocinado no se toca.
      expect(filter).toMatchObject({ recipeId: RECIPE_ID, date: { $gte: '2026-12-06' } });
    });

    it('sin fecha alcanza todas las comidas de la receta', async () => {
      assignmentModel.find.mockReturnValue({
        select: vi.fn().mockReturnValue(exec([])),
      });

      await service.syncForRecipe(RECIPE_ID);

      const [filter] = assignmentModel.find.mock.calls[0];
      expect(filter).not.toHaveProperty('date');
    });

    it('suma el resultado de cada comida de la planificacion', async () => {
      const first = new Types.ObjectId();
      const second = new Types.ObjectId();
      assignmentModel.find.mockReturnValue({
        select: vi.fn().mockReturnValue(exec([{ _id: first }, { _id: second }])),
      });

      // Cada comida aporta una tarea nueva.
      setUp({ templates: [template(TEMPLATE_A)] });
      assignmentModel.find.mockReturnValue({
        select: vi.fn().mockReturnValue(exec([{ _id: first }, { _id: second }])),
      });

      const result = await service.syncForMealPlan(PLAN_ID);

      expect(result.created).toBe(2);
    });

    it('no hace nada si la receta no esta en ninguna comida', async () => {
      assignmentModel.find.mockReturnValue({
        select: vi.fn().mockReturnValue(exec([])),
      });

      await expect(service.syncForRecipe(RECIPE_ID, '2026-01-01')).resolves.toEqual({
        created: 0,
        updated: 0,
        preserved: 0,
        removed: 0,
      });
      expect(taskModel.bulkWrite).not.toHaveBeenCalled();
    });
  });

  describe('comida inexistente', () => {
    it('no hace nada si la comida ya no esta', async () => {
      assignmentModel.findOne.mockReturnValue(exec(null));

      const result = await service.syncForAssignment(ASSIGNMENT_ID);

      expect(result).toEqual({ created: 0, updated: 0, preserved: 0, removed: 0 });
      expect(taskModel.bulkWrite).not.toHaveBeenCalled();
    });
  });
});
