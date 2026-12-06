import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MealType, PreparationTaskType, SyncStatus, TaskStatus } from '../../../common/enums/index.js';
import { DateTimeService } from '../../../common/services/date-time.service.js';
import { AppConfigService } from '../../../config/app-config.service.js';
import { MealAssignment } from '../../meal-assignments/schemas/meal-assignment.schema.js';
import { PreparationTask } from '../../preparation-tasks/schemas/preparation-task.schema.js';
import { Recipe } from '../../recipes/schemas/recipe.schema.js';
import { GoogleCalendarService } from '../google-calendar.service.js';
import { CalendarDeletionQueueService } from './calendar-deletion-queue.service.js';
import { CalendarEventBuilderService } from './calendar-event-builder.service.js';
import { CalendarSyncService } from './calendar-sync.service.js';

const CALENDAR_ID = 'calendario-de-prueba';
const ASSIGNMENT_ID = new Types.ObjectId();
const RECIPE_ID = new Types.ObjectId();
const TASK_ID = new Types.ObjectId();

const config = {
  timezone: 'America/Santiago',
  frontendUrl: 'http://localhost:4200',
  defaultMealDurationMinutes: 60,
  defaultTaskDurationMinutes: 15,
} as AppConfigService;

/** Error con la forma que entrega googleapis. */
function googleError(code: number, message = 'fallo'): Error & { code: number } {
  return Object.assign(new Error(message), { code });
}

/** Cadena de Mongoose que acepta cualquier combinacion de modificadores. */
function chain(result: unknown) {
  const link: Record<string, unknown> = {};
  for (const method of ['sort', 'select', 'limit', 'skip', 'populate', 'lean']) {
    link[method] = vi.fn(() => link);
  }
  link.exec = vi.fn().mockResolvedValue(result);
  return link;
}

function assignmentDoc(overrides: Record<string, unknown> = {}) {
  return {
    _id: ASSIGNMENT_ID,
    recipeId: RECIPE_ID,
    date: '2026-12-10',
    mealType: MealType.Lunch,
    startAt: new Date('2026-12-10T16:00:00.000Z'),
    durationMinutes: 60,
    servings: null,
    notes: null,
    googleEventId: null,
    syncStatus: SyncStatus.NotSynced,
    lastSyncedAt: null,
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  };
}

function taskDoc(overrides: Record<string, unknown> = {}) {
  return {
    _id: TASK_ID,
    mealAssignmentId: ASSIGNMENT_ID,
    recipeId: RECIPE_ID,
    name: 'Remojar los porotos',
    description: null,
    type: PreparationTaskType.Soak,
    scheduledAt: new Date('2026-12-09T23:00:00.000Z'),
    scheduledDate: '2026-12-09',
    scheduledTime: '20:00',
    durationMinutes: 15,
    mealDate: '2026-12-10',
    mealType: MealType.Lunch,
    recipeName: 'Porotos granados',
    status: TaskStatus.Pending,
    googleEventId: null,
    syncStatus: SyncStatus.NotSynced,
    lastSyncedAt: null,
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  };
}

const recipeDoc = {
  _id: RECIPE_ID,
  name: 'Porotos granados',
  servings: 4,
  prepTimeMinutes: 30,
  cookTimeMinutes: 60,
};

describe('CalendarSyncService', () => {
  let service: CalendarSyncService;
  let events: { insert: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn> };
  let assignmentModel: Record<string, ReturnType<typeof vi.fn>>;
  let taskModel: Record<string, ReturnType<typeof vi.fn>>;
  let recipeModel: Record<string, ReturnType<typeof vi.fn>>;
  let googleCalendar: Record<string, ReturnType<typeof vi.fn>>;
  let deletions: Record<string, ReturnType<typeof vi.fn>>;

  /** Configura que devuelve cada consulta. */
  function given(options: {
    assignments?: unknown[];
    tasksToSync?: unknown[];
    tasksOfAssignment?: unknown[];
    pendingDeletions?: unknown[];
  }) {
    assignmentModel.find.mockReturnValue(chain(options.assignments ?? []));
    recipeModel.find.mockReturnValue(chain([recipeDoc]));
    taskModel.find.mockImplementation((filter: Record<string, unknown>) =>
      chain('mealAssignmentId' in filter ? (options.tasksOfAssignment ?? []) : (options.tasksToSync ?? [])),
    );
    deletions.pending.mockResolvedValue(options.pendingDeletions ?? []);
  }

  beforeEach(async () => {
    events = {
      insert: vi.fn().mockResolvedValue({ data: { id: 'evento-creado' } }),
      update: vi.fn().mockResolvedValue({ data: { id: 'evento-actualizado' } }),
      delete: vi.fn().mockResolvedValue({}),
    };

    assignmentModel = {
      find: vi.fn(),
      updateOne: vi.fn().mockReturnValue(chain({})),
      updateMany: vi.fn().mockReturnValue(chain({})),
      countDocuments: vi.fn().mockReturnValue(chain(0)),
    };
    taskModel = {
      find: vi.fn(),
      updateOne: vi.fn().mockReturnValue(chain({})),
      updateMany: vi.fn().mockReturnValue(chain({})),
      countDocuments: vi.fn().mockReturnValue(chain(0)),
    };
    recipeModel = { find: vi.fn() };

    googleCalendar = {
      getCalendarClient: vi
        .fn()
        .mockResolvedValue({ api: { events }, calendarId: CALENDAR_ID }),
      // La version real solo lanza si el error es de autorizacion.
      handleApiError: vi.fn().mockResolvedValue(undefined),
      recordSyncRun: vi.fn().mockResolvedValue(undefined),
      isAutoSyncEnabled: vi.fn().mockResolvedValue(true),
    };

    deletions = {
      pending: vi.fn().mockResolvedValue([]),
      resolve: vi.fn().mockResolvedValue(undefined),
      recordFailure: vi.fn().mockResolvedValue(undefined),
      count: vi.fn().mockResolvedValue(0),
      clear: vi.fn().mockResolvedValue(0),
      enqueueMany: vi.fn().mockResolvedValue(undefined),
      enqueueForCurrentCalendar: vi.fn().mockResolvedValue(0),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        CalendarSyncService,
        CalendarEventBuilderService,
        DateTimeService,
        { provide: AppConfigService, useValue: config },
        { provide: getModelToken(MealAssignment.name), useValue: assignmentModel },
        { provide: getModelToken(PreparationTask.name), useValue: taskModel },
        { provide: getModelToken(Recipe.name), useValue: recipeModel },
        { provide: GoogleCalendarService, useValue: googleCalendar },
        { provide: CalendarDeletionQueueService, useValue: deletions },
      ],
    }).compile();

    service = moduleRef.get(CalendarSyncService);
  });

  describe('creacion de eventos', () => {
    it('crea el evento con el identificador derivado de la comida', async () => {
      given({ assignments: [assignmentDoc()] });

      const report = await service.syncNow({ from: '2026-12-01', to: '2026-12-31' });

      expect(events.insert).toHaveBeenCalledTimes(1);
      const [{ calendarId, requestBody }] = events.insert.mock.calls[0];
      expect(calendarId).toBe(CALENDAR_ID);
      expect(requestBody.id).toBe(`meal${String(ASSIGNMENT_ID)}`);
      expect(report.meals.created).toBe(1);
    });

    it('guarda el identificador del evento y marca la comida como sincronizada', async () => {
      given({ assignments: [assignmentDoc()] });

      await service.syncNow();

      const [, update] = assignmentModel.updateOne.mock.calls[0];
      expect(update.$set).toMatchObject({
        googleEventId: 'evento-creado',
        syncStatus: SyncStatus.Synced,
        syncError: null,
      });
    });

    it('crea tambien el evento de la tarea de preparacion', async () => {
      given({ tasksToSync: [taskDoc()] });

      const report = await service.syncNow();

      const payloads = events.insert.mock.calls.map(([args]) => args.requestBody);
      expect(payloads[0].id).toBe(`task${String(TASK_ID)}`);
      expect(payloads[0].summary).toBe('🫘 Remojar los porotos');
      expect(report.tasks.created).toBe(1);
    });
  });

  describe('idempotencia', () => {
    it('actualiza en lugar de crear cuando ya hay un evento guardado', async () => {
      given({ assignments: [assignmentDoc({ googleEventId: 'evento-existente' })] });

      const report = await service.syncNow();

      expect(events.insert).not.toHaveBeenCalled();
      expect(events.update).toHaveBeenCalledWith(
        expect.objectContaining({ eventId: 'evento-existente' }),
      );
      expect(report.meals.updated).toBe(1);
    });

    it('si Google responde que el evento ya existe, lo actualiza en vez de duplicarlo', async () => {
      // Caso real: se perdio el googleEventId guardado, pero el evento existe.
      events.insert.mockRejectedValueOnce(googleError(409, 'duplicate'));
      given({ assignments: [assignmentDoc()] });

      const report = await service.syncNow();

      expect(events.update).toHaveBeenCalledWith(
        expect.objectContaining({ eventId: `meal${String(ASSIGNMENT_ID)}` }),
      );
      expect(report.meals.created).toBe(0);
      expect(report.meals.updated).toBe(1);
    });

    it('vuelve a crear el evento si alguien lo borro desde Google', async () => {
      events.update.mockRejectedValueOnce(googleError(404, 'not found'));
      given({ assignments: [assignmentDoc({ googleEventId: 'evento-borrado' })] });

      const report = await service.syncNow();

      expect(events.insert).toHaveBeenCalledTimes(1);
      expect(report.meals.created).toBe(1);
    });

    it('acepta un identificador nuevo si Google rechaza el determinista', async () => {
      // Google puede negarse a reutilizar el id de un evento borrado hace poco.
      events.insert
        .mockRejectedValueOnce(googleError(400, 'invalid resource id'))
        .mockResolvedValueOnce({ data: { id: 'id-asignado-por-google' } });
      given({ assignments: [assignmentDoc()] });

      await service.syncNow();

      const [, update] = assignmentModel.updateOne.mock.calls[0];
      expect(update.$set.googleEventId).toBe('id-asignado-por-google');
    });

    it('en segundo plano omite lo que ya esta al dia', async () => {
      const syncedAt = new Date('2026-12-05T10:00:00.000Z');
      given({
        assignments: [
          assignmentDoc({
            googleEventId: 'evento',
            syncStatus: SyncStatus.Synced,
            lastSyncedAt: syncedAt,
            updatedAt: new Date('2026-12-05T09:00:00.000Z'),
          }),
        ],
      });

      service.triggerBackgroundSync('prueba');
      await vi.waitFor(() => expect(googleCalendar.getCalendarClient).toHaveBeenCalled());

      expect(events.insert).not.toHaveBeenCalled();
      expect(events.update).not.toHaveBeenCalled();
    });

    it('en segundo plano si reenvia lo modificado despues de la ultima sincronizacion', async () => {
      given({
        assignments: [
          assignmentDoc({
            googleEventId: 'evento',
            syncStatus: SyncStatus.Synced,
            lastSyncedAt: new Date('2026-12-05T09:00:00.000Z'),
            updatedAt: new Date('2026-12-05T10:00:00.000Z'),
          }),
        ],
      });

      service.triggerBackgroundSync('prueba');
      await vi.waitFor(() => expect(events.update).toHaveBeenCalled());
    });
  });

  describe('reintentos', () => {
    it('reintenta los errores temporales de Google', async () => {
      events.insert
        .mockRejectedValueOnce(googleError(503, 'backend error'))
        .mockResolvedValueOnce({ data: { id: 'evento-al-segundo-intento' } });
      given({ assignments: [assignmentDoc()] });

      const report = await service.syncNow();

      expect(events.insert).toHaveBeenCalledTimes(2);
      expect(report.meals.created).toBe(1);
      expect(report.meals.failed).toBe(0);
    });

    it('no reintenta un error permanente', async () => {
      events.insert.mockRejectedValue(googleError(403, 'forbidden'));
      given({ assignments: [assignmentDoc()] });

      const report = await service.syncNow();

      expect(events.insert).toHaveBeenCalledTimes(1);
      expect(report.meals.failed).toBe(1);
    });

    it('registra el error en la comida para que el usuario lo vea', async () => {
      events.insert.mockRejectedValue(googleError(403, 'sin permiso de escritura'));
      given({ assignments: [assignmentDoc()] });

      const report = await service.syncNow();

      const [, update] = assignmentModel.updateOne.mock.calls[0];
      expect(update.$set).toMatchObject({ syncStatus: SyncStatus.Error });
      expect(update.$set.syncError).toContain('sin permiso de escritura');
      expect(report.errors[0]).toContain('2026-12-10');
    });
  });

  describe('tareas canceladas', () => {
    it('borra el evento de una tarea cancelada', async () => {
      given({ tasksToSync: [taskDoc({ status: TaskStatus.Cancelled, googleEventId: 'evento-tarea' })] });

      const report = await service.syncNow();

      expect(events.delete).toHaveBeenCalledWith(
        expect.objectContaining({ eventId: 'evento-tarea' }),
      );
      expect(report.deleted).toBe(1);

      const [, update] = taskModel.updateOne.mock.calls[0];
      expect(update.$set).toMatchObject({
        googleEventId: null,
        syncStatus: SyncStatus.NotSynced,
      });
    });

    it('no crea evento para una tarea cancelada que nunca lo tuvo', async () => {
      given({ tasksToSync: [taskDoc({ status: TaskStatus.Cancelled })] });

      await service.syncNow();

      expect(events.insert).not.toHaveBeenCalled();
      expect(events.delete).not.toHaveBeenCalled();
    });

    it('conserva el evento de una tarea completada', async () => {
      given({ tasksToSync: [taskDoc({ status: TaskStatus.Completed, googleEventId: 'evento' })] });

      await service.syncNow();

      expect(events.delete).not.toHaveBeenCalled();
      expect(events.update).toHaveBeenCalled();
    });
  });

  describe('cola de borrados', () => {
    it('borra los eventos encolados y los descarta de la cola', async () => {
      const deletionId = new Types.ObjectId();
      given({
        pendingDeletions: [
          { _id: deletionId, calendarId: CALENDAR_ID, eventId: 'evento-huerfano', source: 'meal' },
        ],
      });

      const report = await service.syncNow();

      expect(events.delete).toHaveBeenCalledWith({
        calendarId: CALENDAR_ID,
        eventId: 'evento-huerfano',
      });
      expect(deletions.resolve).toHaveBeenCalledWith(deletionId);
      expect(report.deleted).toBe(1);
    });

    it('considera cumplido el borrado de un evento que ya no existe', async () => {
      const deletionId = new Types.ObjectId();
      events.delete.mockRejectedValue(googleError(404, 'not found'));
      given({
        pendingDeletions: [
          { _id: deletionId, calendarId: CALENDAR_ID, eventId: 'ya-borrado', source: 'task' },
        ],
      });

      const report = await service.syncNow();

      expect(deletions.resolve).toHaveBeenCalledWith(deletionId);
      expect(report.deleted).toBe(1);
    });

    it('deja el borrado en la cola si falla por otra razon', async () => {
      const deletionId = new Types.ObjectId();
      events.delete.mockRejectedValue(googleError(403, 'sin permiso'));
      given({
        pendingDeletions: [
          { _id: deletionId, calendarId: CALENDAR_ID, eventId: 'evento', source: 'task' },
        ],
      });

      const report = await service.syncNow();

      expect(deletions.resolve).not.toHaveBeenCalled();
      expect(deletions.recordFailure).toHaveBeenCalled();
      expect(report.deleted).toBe(0);
    });

    it('usa el calendario que guarda cada borrado, no el actual', async () => {
      given({
        pendingDeletions: [
          {
            _id: new Types.ObjectId(),
            calendarId: 'calendario-anterior',
            eventId: 'evento',
            source: 'meal',
          },
        ],
      });

      await service.syncNow();

      // El evento vive donde se creo, aunque hoy se sincronice en otro sitio.
      expect(events.delete).toHaveBeenCalledWith({
        calendarId: 'calendario-anterior',
        eventId: 'evento',
      });
    });
  });

  describe('cambio de calendario', () => {
    it('encola el borrado de los eventos del calendario anterior y olvida sus identificadores', async () => {
      assignmentModel.find.mockReturnValue(
        chain([assignmentDoc({ googleEventId: 'evento-comida' })]),
      );
      taskModel.find.mockReturnValue(chain([taskDoc({ googleEventId: 'evento-tarea' })]));

      const moved = await service.handleCalendarChange('calendario-anterior');

      expect(moved).toBe(2);
      expect(deletions.enqueueMany).toHaveBeenCalledWith([
        expect.objectContaining({ calendarId: 'calendario-anterior', eventId: 'evento-comida' }),
        expect.objectContaining({ calendarId: 'calendario-anterior', eventId: 'evento-tarea' }),
      ]);
      expect(assignmentModel.updateMany).toHaveBeenCalled();
      expect(taskModel.updateMany).toHaveBeenCalled();
    });
  });
});
