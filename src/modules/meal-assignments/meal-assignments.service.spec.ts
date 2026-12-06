import { ConflictException, NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MealType } from '../../common/enums/index.js';
import { DateTimeService } from '../../common/services/date-time.service.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { MealPlansService } from '../meal-plans/meal-plans.service.js';
import { CalendarDeletionQueueService } from '../google-calendar/services/calendar-deletion-queue.service.js';
import { CalendarSyncService } from '../google-calendar/services/calendar-sync.service.js';
import { PreparationTask } from '../preparation-tasks/schemas/preparation-task.schema.js';
import { TaskGeneratorService } from '../preparation-tasks/task-generator.service.js';
import { RecipesService } from '../recipes/recipes.service.js';
import { MealAssignmentsService } from './meal-assignments.service.js';
import { MealAssignment } from './schemas/meal-assignment.schema.js';

const ZONE = 'America/Santiago';
const PLAN_ID = new Types.ObjectId();
const RECIPE_ID = new Types.ObjectId();

const configStub = {
  timezone: ZONE,
  defaultMealDurationMinutes: 60,
  defaultMealTimes: { breakfast: '08:30', lunch: '13:00', dinner: '20:30' },
} as AppConfigService;

function exec<T>(value: T) {
  return { exec: vi.fn().mockResolvedValue(value) };
}

describe('MealAssignmentsService', () => {
  let service: MealAssignmentsService;
  let model: Record<string, ReturnType<typeof vi.fn>>;
  let taskModel: Record<string, ReturnType<typeof vi.fn>>;
  let calendarSync: Record<string, ReturnType<typeof vi.fn>>;
  let deletionQueue: Record<string, ReturnType<typeof vi.fn>>;
  let mealPlans: {
    findOrCreateForDate: ReturnType<typeof vi.fn>;
    removeIfEmpty: ReturnType<typeof vi.fn>;
  };
  let recipes: { findOne: ReturnType<typeof vi.fn> };
  let taskGenerator: {
    syncForAssignment: ReturnType<typeof vi.fn>;
    removeForAssignment: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    model = {
      create: vi.fn().mockImplementation((doc: unknown) => Promise.resolve(doc)),
      find: vi.fn(),
      findOne: vi.fn(),
      countDocuments: vi.fn(),
      deleteOne: vi.fn(),
    };
    taskModel = { find: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue(exec([])) }) };
    calendarSync = { triggerBackgroundSync: vi.fn() };
    deletionQueue = { enqueueForCurrentCalendar: vi.fn().mockResolvedValue(0) };
    mealPlans = {
      findOrCreateForDate: vi.fn().mockResolvedValue({ _id: PLAN_ID }),
      removeIfEmpty: vi.fn().mockResolvedValue(false),
    };
    recipes = { findOne: vi.fn().mockResolvedValue({ _id: RECIPE_ID }) };
    taskGenerator = {
      syncForAssignment: vi
        .fn()
        .mockResolvedValue({ created: 1, updated: 0, preserved: 0, removed: 0 }),
      removeForAssignment: vi.fn().mockResolvedValue(1),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        MealAssignmentsService,
        DateTimeService,
        { provide: AppConfigService, useValue: configStub },
        { provide: getModelToken(MealAssignment.name), useValue: model },
        { provide: getModelToken(PreparationTask.name), useValue: taskModel },
        { provide: CalendarSyncService, useValue: calendarSync },
        { provide: CalendarDeletionQueueService, useValue: deletionQueue },
        { provide: MealPlansService, useValue: mealPlans },
        { provide: RecipesService, useValue: recipes },
        { provide: TaskGeneratorService, useValue: taskGenerator },
      ],
    }).compile();

    service = moduleRef.get(MealAssignmentsService);
  });

  describe('create', () => {
    const base = { recipeId: String(RECIPE_ID), date: '2026-12-09' };

    it('usa la hora configurada para cada tipo de comida', async () => {
      await service.create({ ...base, mealType: MealType.Breakfast });
      expect(model.create.mock.calls[0][0].startTime).toBe('08:30');

      await service.create({ ...base, mealType: MealType.Lunch });
      expect(model.create.mock.calls[1][0].startTime).toBe('13:00');

      await service.create({ ...base, mealType: MealType.Dinner });
      expect(model.create.mock.calls[2][0].startTime).toBe('20:30');
    });

    it('respeta la hora indicada por el cliente', async () => {
      await service.create({ ...base, mealType: MealType.Lunch, startTime: '14:45' });
      expect(model.create.mock.calls[0][0].startTime).toBe('14:45');
    });

    it('calcula el instante UTC desde la hora local de Santiago', async () => {
      await service.create({ ...base, mealType: MealType.Lunch });

      // En diciembre Chile esta en UTC-3.
      expect((model.create.mock.calls[0][0].startAt as Date).toISOString()).toBe(
        '2026-12-09T16:00:00.000Z',
      );
    });

    it('tiene en cuenta el horario de invierno al calcular el instante', async () => {
      await service.create({ recipeId: String(RECIPE_ID), date: '2026-06-10', mealType: MealType.Lunch });

      // En junio Chile esta en UTC-4: la misma hora local da otro instante.
      expect((model.create.mock.calls[0][0].startAt as Date).toISOString()).toBe(
        '2026-06-10T17:00:00.000Z',
      );
    });

    it('aplica la duracion por defecto', async () => {
      await service.create({ ...base, mealType: MealType.Lunch });
      expect(model.create.mock.calls[0][0].durationMinutes).toBe(60);
    });

    it('crea la planificacion de la semana si no existe', async () => {
      await service.create({ ...base, mealType: MealType.Lunch });

      expect(mealPlans.findOrCreateForDate).toHaveBeenCalledWith('2026-12-09');
      expect(model.create.mock.calls[0][0].mealPlanId).toBe(PLAN_ID);
    });

    it('valida que la receta exista antes de asignarla', async () => {
      recipes.findOne.mockRejectedValue(new NotFoundException());

      await expect(service.create({ ...base, mealType: MealType.Lunch })).rejects.toThrow(
        NotFoundException,
      );
      expect(model.create).not.toHaveBeenCalled();
    });

    it('genera las tareas de preparacion en cuanto se crea la comida', async () => {
      await service.create({ ...base, mealType: MealType.Lunch });

      // La generacion ocurre en el backend, no en el frontend.
      expect(taskGenerator.syncForAssignment).toHaveBeenCalledTimes(1);
    });

    it('pide sincronizar el calendario en segundo plano', async () => {
      await service.create({ ...base, mealType: MealType.Lunch });

      // En segundo plano: la respuesta al usuario no espera a Google.
      expect(calendarSync.triggerBackgroundSync).toHaveBeenCalled();
    });

    it('traduce la clave duplicada a un conflicto con mensaje util', async () => {
      model.create.mockRejectedValue(Object.assign(new Error('E11000'), { code: 11000 }));

      await expect(service.create({ ...base, mealType: MealType.Lunch })).rejects.toThrow(
        ConflictException,
      );
      await expect(service.create({ ...base, mealType: MealType.Lunch })).rejects.toMatchObject({
        response: { code: 'MEAL_ASSIGNMENT_DUPLICATE' },
      });
    });
  });

  describe('update', () => {
    function existing(overrides: Record<string, unknown> = {}) {
      return {
        _id: new Types.ObjectId(),
        mealPlanId: PLAN_ID,
        recipeId: RECIPE_ID,
        date: '2026-12-09',
        mealType: MealType.Lunch,
        startTime: '13:00',
        startAt: new Date('2026-12-09T16:00:00.000Z'),
        durationMinutes: 60,
        servings: null,
        notes: null,
        save: vi.fn().mockImplementation(function (this: unknown) {
          return Promise.resolve(this);
        }),
        ...overrides,
      };
    }

    it('recalcula el instante al cambiar el dia', async () => {
      const assignment = existing();
      model.findOne.mockReturnValue(exec(assignment));

      const result = await service.update(String(assignment._id), { date: '2026-06-10' });

      expect(result.startAt.toISOString()).toBe('2026-06-10T17:00:00.000Z');
    });

    it('mueve la comida a la planificacion de la semana nueva', async () => {
      const assignment = existing();
      const otherPlan = new Types.ObjectId();
      model.findOne.mockReturnValue(exec(assignment));
      mealPlans.findOrCreateForDate.mockResolvedValue({ _id: otherPlan });

      const result = await service.update(String(assignment._id), { date: '2026-12-16' });

      expect(mealPlans.findOrCreateForDate).toHaveBeenCalledWith('2026-12-16');
      expect(result.mealPlanId).toBe(otherPlan);
    });

    it('no toca la planificacion si el dia no cambia', async () => {
      const assignment = existing();
      model.findOne.mockReturnValue(exec(assignment));
      mealPlans.findOrCreateForDate.mockClear();

      await service.update(String(assignment._id), { startTime: '14:00' });

      expect(mealPlans.findOrCreateForDate).not.toHaveBeenCalled();
    });

    it('adopta la hora por defecto del tipo de comida nuevo', async () => {
      const assignment = existing();
      model.findOne.mockReturnValue(exec(assignment));

      const result = await service.update(String(assignment._id), {
        mealType: MealType.Breakfast,
      });

      expect(result.startTime).toBe('08:30');
    });

    it('prioriza la hora explicita sobre la del tipo de comida', async () => {
      const assignment = existing();
      model.findOne.mockReturnValue(exec(assignment));

      const result = await service.update(String(assignment._id), {
        mealType: MealType.Breakfast,
        startTime: '07:15',
      });

      expect(result.startTime).toBe('07:15');
    });

    it('lanza 404 cuando la comida no existe', async () => {
      model.findOne.mockReturnValue(exec(null));

      await expect(service.update(String(new Types.ObjectId()), { startTime: '14:00' })).rejects.toThrow(
        NotFoundException,
      );
    });

    it('recalcula las tareas despues de modificar la comida', async () => {
      const assignment = existing();
      model.findOne.mockReturnValue(exec(assignment));

      await service.update(String(assignment._id), { date: '2026-12-16' });

      expect(taskGenerator.syncForAssignment).toHaveBeenCalledWith(assignment._id);
    });
  });

  describe('remove', () => {
    it('lanza 404 si la comida no existe', async () => {
      model.findOne.mockReturnValue(exec(null));

      await expect(service.remove(String(new Types.ObjectId()))).rejects.toThrow(NotFoundException);
    });

    it('elimina las tareas de la comida junto con ella', async () => {
      const assignment = { _id: new Types.ObjectId(), mealPlanId: PLAN_ID };
      model.findOne.mockReturnValue(exec(assignment));
      model.deleteOne.mockReturnValue(exec({ deletedCount: 1 }));
      taskGenerator.removeForAssignment.mockResolvedValue(2);

      await expect(service.remove(String(assignment._id))).resolves.toEqual({ removedTasks: 2 });
      expect(taskGenerator.removeForAssignment).toHaveBeenCalledWith(assignment._id);
    });

    it('encola el borrado del evento del calendario antes de eliminar la comida', async () => {
      const assignment = {
        _id: new Types.ObjectId(),
        mealPlanId: PLAN_ID,
        date: '2026-12-10',
        mealType: MealType.Lunch,
        googleEventId: 'evento-comida',
      };
      model.findOne.mockReturnValue(exec(assignment));
      model.deleteOne.mockReturnValue(exec({ deletedCount: 1 }));

      await service.remove(String(assignment._id));

      // Una vez borrado el documento se perderia el identificador remoto.
      expect(deletionQueue.enqueueForCurrentCalendar).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({ eventId: 'evento-comida', source: 'meal' }),
        ]),
      );
    });

    it('intenta descartar la semana si quedo vacia', async () => {
      const assignment = { _id: new Types.ObjectId(), mealPlanId: PLAN_ID };
      model.findOne.mockReturnValue(exec(assignment));
      model.deleteOne.mockReturnValue(exec({ deletedCount: 1 }));

      await service.remove(String(assignment._id));

      expect(mealPlans.removeIfEmpty).toHaveBeenCalledWith(PLAN_ID);
    });
  });
});
