import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DateTimeService } from '../../common/services/date-time.service.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { RuntimeSettings } from '../../config/runtime-settings.js';
import { CalendarSyncService } from '../google-calendar/services/calendar-sync.service.js';
import { MealAssignment } from '../meal-assignments/schemas/meal-assignment.schema.js';
import { TaskGeneratorService } from '../preparation-tasks/task-generator.service.js';
import { ConfigurationService } from './configuration.service.js';
import { AppSettings } from './schemas/app-settings.schema.js';

const ENV_DEFAULTS = {
  timezone: 'America/Santiago',
  mealTimes: { breakfast: '08:30', lunch: '13:00', dinner: '20:30' },
  mealDurationMinutes: 60,
  taskDurationMinutes: 15,
};

function exec<T>(value: T) {
  return { exec: vi.fn().mockResolvedValue(value) };
}

/** Documento de preferencias con `save()` que refleja los cambios. */
function settingsDoc(overrides: Record<string, unknown> = {}) {
  const doc: Record<string, unknown> = {
    _id: new Types.ObjectId(),
    timezone: ENV_DEFAULTS.timezone,
    mealTimes: { ...ENV_DEFAULTS.mealTimes },
    mealDurationMinutes: ENV_DEFAULTS.mealDurationMinutes,
    taskDurationMinutes: ENV_DEFAULTS.taskDurationMinutes,
    ...overrides,
  };
  doc.save = vi.fn().mockResolvedValue(doc);
  return doc;
}

/** Comida del 10 de diciembre a las 13:00 locales. */
function assignmentDoc(overrides: Record<string, unknown> = {}) {
  return {
    _id: new Types.ObjectId(),
    date: '2026-12-10',
    startTime: '13:00',
    // 13:00 en Santiago, diciembre: UTC-3.
    startAt: new Date('2026-12-10T16:00:00.000Z'),
    ...overrides,
  };
}

describe('ConfigurationService', () => {
  let service: ConfigurationService;
  let runtime: RuntimeSettings;
  let settingsModel: Record<string, ReturnType<typeof vi.fn>>;
  let assignmentModel: Record<string, ReturnType<typeof vi.fn>>;
  let taskGenerator: Record<string, ReturnType<typeof vi.fn>>;
  let calendarSync: Record<string, ReturnType<typeof vi.fn>>;

  beforeEach(async () => {
    runtime = new RuntimeSettings();

    settingsModel = { findOneAndUpdate: vi.fn().mockReturnValue(exec(settingsDoc())) };
    assignmentModel = {
      find: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue(exec([])) }),
      updateOne: vi.fn().mockReturnValue(exec({})),
    };
    taskGenerator = {
      syncForAssignment: vi
        .fn()
        .mockResolvedValue({ created: 0, updated: 0, preserved: 0, removed: 0 }),
    };
    calendarSync = { triggerBackgroundSync: vi.fn() };

    const configStub = {
      environmentDefaults: ENV_DEFAULTS,
      // La zona efectiva sale de los ajustes en caliente, igual que en produccion.
      get timezone() {
        return runtime.current.timezone ?? ENV_DEFAULTS.timezone;
      },
    } as unknown as AppConfigService;

    const moduleRef = await Test.createTestingModule({
      providers: [
        ConfigurationService,
        DateTimeService,
        { provide: AppConfigService, useValue: configStub },
        { provide: RuntimeSettings, useValue: runtime },
        { provide: getModelToken(AppSettings.name), useValue: settingsModel },
        { provide: getModelToken(MealAssignment.name), useValue: assignmentModel },
        { provide: TaskGeneratorService, useValue: taskGenerator },
        { provide: CalendarSyncService, useValue: calendarSync },
      ],
    }).compile();

    service = moduleRef.get(ConfigurationService);
  });

  describe('carga inicial', () => {
    it('crea las preferencias desde el entorno la primera vez', async () => {
      await service.onApplicationBootstrap();

      const [, update, options] = settingsModel.findOneAndUpdate.mock.calls[0];
      expect(update.$setOnInsert).toMatchObject({
        timezone: 'America/Santiago',
        mealDurationMinutes: 60,
      });
      expect(options).toMatchObject({ upsert: true, returnDocument: 'after' });
    });

    it('aplica las preferencias guardadas a la configuracion en caliente', async () => {
      settingsModel.findOneAndUpdate.mockReturnValue(
        exec(settingsDoc({ timezone: 'Europe/Madrid', taskDurationMinutes: 30 })),
      );

      await service.onApplicationBootstrap();

      expect(runtime.current.timezone).toBe('Europe/Madrid');
      expect(runtime.current.taskDurationMinutes).toBe(30);
    });

    it('no impide arrancar si la base no responde', async () => {
      settingsModel.findOneAndUpdate.mockReturnValue({
        exec: vi.fn().mockRejectedValue(new Error('sin conexion')),
      });

      await expect(service.onApplicationBootstrap()).resolves.toBeUndefined();
      // Se sigue con los valores del entorno.
      expect(runtime.current.timezone).toBeUndefined();
    });
  });

  describe('lectura', () => {
    it('indica que no hay personalizacion cuando coincide con el entorno', async () => {
      await expect(service.get()).resolves.toMatchObject({ customized: false });
    });

    it('indica que hay personalizacion cuando algo difiere', async () => {
      settingsModel.findOneAndUpdate.mockReturnValue(exec(settingsDoc({ taskDurationMinutes: 45 })));

      const configuration = await service.get();

      expect(configuration.customized).toBe(true);
      expect(configuration.environmentDefaults.taskDurationMinutes).toBe(15);
      expect(configuration.current.taskDurationMinutes).toBe(45);
    });
  });

  describe('cambio de zona horaria', () => {
    it('recalcula el instante de las comidas conservando su hora de pared', async () => {
      const assignment = assignmentDoc();
      assignmentModel.find.mockReturnValue({
        select: vi.fn().mockReturnValue(exec([assignment])),
      });

      const result = await service.update({ timezone: 'UTC' });

      expect(result.recalculatedMeals).toBe(1);

      const [filter, update] = assignmentModel.updateOne.mock.calls[0];
      expect(filter._id).toBe(assignment._id);
      // El dia y la hora no cambian: las 13:00 ahora son 13:00 UTC.
      expect((update.$set.startAt as Date).toISOString()).toBe('2026-12-10T13:00:00.000Z');
    });

    it('no reescribe las comidas cuyo instante no cambia', async () => {
      // Santiago y Continental/Santiago son la misma zona: nada que recalcular.
      assignmentModel.find.mockReturnValue({
        select: vi.fn().mockReturnValue(exec([assignmentDoc()])),
      });

      const result = await service.update({ timezone: 'America/Santiago' });

      expect(result.recalculatedMeals).toBe(0);
      expect(assignmentModel.updateOne).not.toHaveBeenCalled();
    });

    it('vuelve a calcular las tareas pendientes', async () => {
      const assignment = assignmentDoc();
      assignmentModel.find.mockReturnValue({
        select: vi.fn().mockReturnValue(exec([assignment])),
      });
      taskGenerator.syncForAssignment.mockResolvedValue({
        created: 0,
        updated: 1,
        preserved: 0,
        removed: 0,
      });

      const result = await service.update({ timezone: 'UTC' });

      expect(taskGenerator.syncForAssignment).toHaveBeenCalledWith(assignment._id);
      expect(result.recalculatedTasks).toBe(1);
    });

    it('pide sincronizar el calendario, porque los eventos quedaron en el instante viejo', async () => {
      await service.update({ timezone: 'UTC' });

      expect(calendarSync.triggerBackgroundSync).toHaveBeenCalled();
    });

    it('deja la zona nueva activa de inmediato', async () => {
      await service.update({ timezone: 'Europe/Madrid' });

      expect(runtime.current.timezone).toBe('Europe/Madrid');
    });
  });

  describe('cambios que no afectan a lo ya planificado', () => {
    it('cambiar las horas por defecto no recalcula nada', async () => {
      assignmentModel.find.mockReturnValue({
        select: vi.fn().mockReturnValue(exec([assignmentDoc()])),
      });

      const result = await service.update({ mealTimes: { lunch: '14:00' } });

      // Una comida ya planificada conserva la hora que se le asigno.
      expect(result.recalculatedMeals).toBe(0);
      expect(taskGenerator.syncForAssignment).not.toHaveBeenCalled();
      expect(calendarSync.triggerBackgroundSync).not.toHaveBeenCalled();
    });

    it('conserva las horas que no se envian', async () => {
      const doc = settingsDoc();
      settingsModel.findOneAndUpdate.mockReturnValue(exec(doc));

      await service.update({ mealTimes: { lunch: '14:00' } });

      expect(doc.mealTimes).toEqual({ breakfast: '08:30', lunch: '14:00', dinner: '20:30' });
    });

    it('cambiar la duracion de los recordatorios recalcula las tareas pero no las comidas', async () => {
      assignmentModel.find.mockReturnValue({
        select: vi.fn().mockReturnValue(exec([assignmentDoc()])),
      });

      const result = await service.update({ taskDurationMinutes: 30 });

      expect(result.recalculatedMeals).toBe(0);
      // La duracion se guarda en cada tarea, de modo que hay que regenerarlas.
      expect(taskGenerator.syncForAssignment).toHaveBeenCalled();
    });
  });
});
