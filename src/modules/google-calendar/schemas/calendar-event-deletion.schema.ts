import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { SchemaTypes, Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';

/**
 * Evento de Google Calendar pendiente de borrar.
 *
 * Cuando se elimina una comida o una tarea que ya tenia evento, el documento
 * local desaparece y con el el identificador remoto. Para no perderlo, el
 * borrado se encola aqui y la sincronizacion lo procesa.
 *
 * Esto tiene dos ventajas sobre llamar a Google en el momento del borrado: la
 * eliminacion local no depende de que la API externa responda, y si Google
 * falla el borrado se reintenta mas tarde en lugar de dejar un evento huerfano
 * en el calendario del usuario.
 */
@Schema({ collection: 'calendareventdeletions', timestamps: true })
export class CalendarEventDeletion {
  @Prop({ type: SchemaTypes.ObjectId, required: true, index: true })
  ownerId!: Types.ObjectId;

  /** Calendario donde vive el evento, que puede no ser el seleccionado hoy. */
  @Prop({ required: true })
  calendarId!: string;

  @Prop({ required: true })
  eventId!: string;

  /** Solo para poder leer los registros: 'meal' o 'task'. */
  @Prop({ required: true })
  source!: string;

  /** Descripcion breve de lo borrado, util en los logs. */
  @Prop({ type: String, default: null })
  label?: string | null;

  @Prop({ default: 0 })
  attempts!: number;

  @Prop({ type: String, default: null })
  lastError?: string | null;

  readonly createdAt!: Date;
  readonly updatedAt!: Date;
}

export type CalendarEventDeletionDocument = HydratedDocument<CalendarEventDeletion>;

export const CalendarEventDeletionSchema = SchemaFactory.createForClass(CalendarEventDeletion);

// El mismo evento no se encola dos veces.
CalendarEventDeletionSchema.index(
  { ownerId: 1, calendarId: 1, eventId: 1 },
  { unique: true, name: 'deletion_event_unique' },
);
