import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CalendarEventDeletion } from '../schemas/calendar-event-deletion.schema.js';
import { GoogleCalendarConnection } from '../schemas/google-calendar-connection.schema.js';
import { CalendarDeletionQueueService } from './calendar-deletion-queue.service.js';

function exec<T>(value: T) {
  return { exec: vi.fn().mockResolvedValue(value) };
}

function selectChain<T>(value: T) {
  return { select: vi.fn().mockReturnValue(exec(value)) };
}

describe('CalendarDeletionQueueService', () => {
  let service: CalendarDeletionQueueService;
  let deletionModel: Record<string, ReturnType<typeof vi.fn>>;
  let connectionModel: Record<string, ReturnType<typeof vi.fn>>;

  beforeEach(async () => {
    deletionModel = {
      updateOne: vi.fn().mockReturnValue(exec({})),
      find: vi.fn(),
      deleteOne: vi.fn().mockReturnValue(exec({})),
      deleteMany: vi.fn().mockReturnValue(exec({ deletedCount: 0 })),
      countDocuments: vi.fn().mockReturnValue(exec(0)),
    };
    connectionModel = { findOne: vi.fn() };

    const moduleRef = await Test.createTestingModule({
      providers: [
        CalendarDeletionQueueService,
        { provide: getModelToken(CalendarEventDeletion.name), useValue: deletionModel },
        { provide: getModelToken(GoogleCalendarConnection.name), useValue: connectionModel },
      ],
    }).compile();

    service = moduleRef.get(CalendarDeletionQueueService);
  });

  describe('enqueue', () => {
    it('usa upsert para no encolar dos veces el mismo evento', async () => {
      await service.enqueue({ calendarId: 'cal-1', eventId: 'evento-1', source: 'meal' });

      const [filter, , options] = deletionModel.updateOne.mock.calls[0];
      expect(filter).toMatchObject({ calendarId: 'cal-1', eventId: 'evento-1' });
      expect(options).toEqual({ upsert: true });
    });

    it('ignora una entrada sin identificador de evento', async () => {
      await service.enqueue({ calendarId: 'cal-1', eventId: '', source: 'meal' });

      expect(deletionModel.updateOne).not.toHaveBeenCalled();
    });
  });

  describe('enqueueForCurrentCalendar', () => {
    it('resuelve el calendario en uso sin que lo indique quien llama', async () => {
      connectionModel.findOne.mockReturnValue(selectChain({ calendarId: 'cal-activo' }));

      const queued = await service.enqueueForCurrentCalendar([
        { eventId: 'evento-1', source: 'meal', label: 'almuerzo del lunes' },
      ]);

      expect(queued).toBe(1);
      const [filter] = deletionModel.updateOne.mock.calls[0];
      expect(filter.calendarId).toBe('cal-activo');
    });

    it('no hace nada si no hay cuenta conectada', async () => {
      connectionModel.findOne.mockReturnValue(selectChain(null));

      // Sin conexion no hay eventos creados que borrar.
      await expect(
        service.enqueueForCurrentCalendar([{ eventId: 'evento-1', source: 'task' }]),
      ).resolves.toBe(0);
      expect(deletionModel.updateOne).not.toHaveBeenCalled();
    });

    it('descarta los elementos que nunca tuvieron evento', async () => {
      connectionModel.findOne.mockReturnValue(selectChain({ calendarId: 'cal-activo' }));

      const queued = await service.enqueueForCurrentCalendar([
        { eventId: null, source: 'meal' },
        { eventId: undefined, source: 'task' },
        { eventId: 'evento-real', source: 'task' },
      ]);

      expect(queued).toBe(1);
      expect(deletionModel.updateOne).toHaveBeenCalledTimes(1);
    });

    it('no consulta la conexion si no hay nada que encolar', async () => {
      await expect(service.enqueueForCurrentCalendar([{ eventId: null, source: 'meal' }])).resolves.toBe(
        0,
      );

      expect(connectionModel.findOne).not.toHaveBeenCalled();
    });
  });

  describe('recordFailure', () => {
    it('cuenta los intentos para poder detectar un borrado que nunca funciona', async () => {
      const id = new Types.ObjectId();

      await service.recordFailure(id, 'sin permiso');

      const [, update] = deletionModel.updateOne.mock.calls[0];
      expect(update.$inc).toEqual({ attempts: 1 });
      expect(update.$set.lastError).toBe('sin permiso');
    });
  });

  describe('clear', () => {
    it('vacia la cola y devuelve cuantos descarto', async () => {
      deletionModel.deleteMany.mockReturnValue(exec({ deletedCount: 3 }));

      await expect(service.clear()).resolves.toBe(3);
    });
  });
});
