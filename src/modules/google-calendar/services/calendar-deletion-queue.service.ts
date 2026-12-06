import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { DEFAULT_OWNER_ID } from '../../../common/constants.js';
import {
  CalendarEventDeletion,
  CalendarEventDeletionDocument,
} from '../schemas/calendar-event-deletion.schema.js';
import { GoogleCalendarConnection } from '../schemas/google-calendar-connection.schema.js';

export interface QueuedDeletion {
  calendarId: string;
  eventId: string;
  source: 'meal' | 'task';
  label?: string | null;
}

/**
 * Cola de eventos de Google pendientes de borrar.
 *
 * Los modulos de dominio la usan al eliminar una comida o una tarea que tenia
 * evento: en lugar de llamar a Google en ese momento, anotan el borrado. Asi la
 * eliminacion local nunca falla porque la API externa este caida, y el borrado
 * remoto se reintenta hasta que funcione.
 */
@Injectable()
export class CalendarDeletionQueueService {
  private readonly logger = new Logger(CalendarDeletionQueueService.name);

  constructor(
    @InjectModel(CalendarEventDeletion.name)
    private readonly deletionModel: Model<CalendarEventDeletion>,
    @InjectModel(GoogleCalendarConnection.name)
    private readonly connectionModel: Model<GoogleCalendarConnection>,
  ) {}

  private get ownerId(): Types.ObjectId {
    return new Types.ObjectId(DEFAULT_OWNER_ID);
  }

  /** Encola el borrado de un evento. Repetirlo no crea entradas duplicadas. */
  async enqueue(deletion: QueuedDeletion): Promise<void> {
    if (!deletion.eventId || !deletion.calendarId) return;

    await this.deletionModel
      .updateOne(
        { ownerId: this.ownerId, calendarId: deletion.calendarId, eventId: deletion.eventId },
        {
          $set: { source: deletion.source, label: deletion.label ?? null },
          $setOnInsert: { ownerId: this.ownerId, attempts: 0, lastError: null },
        },
        { upsert: true },
      )
      .exec();

    this.logger.log(
      `Borrado de evento encolado: ${deletion.eventId} (${deletion.label ?? deletion.source})`,
    );
  }

  async enqueueMany(deletions: QueuedDeletion[]): Promise<void> {
    for (const deletion of deletions) {
      await this.enqueue(deletion);
    }
  }

  /**
   * Encola borrados resolviendo sola el calendario en uso.
   *
   * Los modulos de dominio llaman a este metodo: no tienen por que saber en que
   * calendario se sincroniza, ni si hay una cuenta conectada. Sin conexion no
   * hay eventos que borrar y la llamada no hace nada.
   */
  async enqueueForCurrentCalendar(
    events: { eventId?: string | null; source: 'meal' | 'task'; label?: string | null }[],
  ): Promise<number> {
    const pending = events.filter(
      (event): event is { eventId: string; source: 'meal' | 'task'; label?: string | null } =>
        typeof event.eventId === 'string' && event.eventId.length > 0,
    );

    if (pending.length === 0) return 0;

    const connection = await this.connectionModel
      .findOne({ ownerId: this.ownerId })
      .select('calendarId')
      .exec();

    const calendarId = connection?.calendarId;
    if (!calendarId) return 0;

    await this.enqueueMany(
      pending.map((event) => ({
        calendarId,
        eventId: event.eventId,
        source: event.source,
        label: event.label ?? null,
      })),
    );

    return pending.length;
  }

  async pending(limit = 100): Promise<CalendarEventDeletionDocument[]> {
    return this.deletionModel
      .find({ ownerId: this.ownerId })
      .sort({ createdAt: 1 })
      .limit(limit)
      .exec();
  }

  async count(): Promise<number> {
    return this.deletionModel.countDocuments({ ownerId: this.ownerId }).exec();
  }

  async resolve(id: Types.ObjectId): Promise<void> {
    await this.deletionModel.deleteOne({ _id: id }).exec();
  }

  async recordFailure(id: Types.ObjectId, message: string): Promise<void> {
    await this.deletionModel
      .updateOne({ _id: id }, { $inc: { attempts: 1 }, $set: { lastError: message } })
      .exec();
  }

  /** Descarta la cola al desconectar la cuenta: esos eventos ya no se tocan. */
  async clear(): Promise<number> {
    const result = await this.deletionModel.deleteMany({ ownerId: this.ownerId }).exec();
    return result.deletedCount;
  }
}
