import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SchemaTypes, Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';
import { ConnectionStatus } from '../../../common/enums/index.js';

/**
 * Conexion con una cuenta de Google. Hay una por dueno.
 *
 * Los tokens se guardan cifrados con AES-256-GCM y con `select: false`, de modo
 * que no salen de la base de datos salvo que se pidan explicitamente. Ademas el
 * `toJSON` los elimina: ninguna respuesta de la API puede contenerlos, ni por
 * descuido.
 */
@Schema({ collection: 'googlecalendarconnections', timestamps: true })
export class GoogleCalendarConnection {
  @ApiProperty()
  readonly id!: string;

  @Prop({ type: SchemaTypes.ObjectId, required: true, unique: true })
  ownerId!: Types.ObjectId;

  @ApiPropertyOptional({ nullable: true, example: 'persona@gmail.com' })
  @Prop({ type: String, default: null })
  googleEmail?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @Prop({ type: String, default: null })
  googleName?: string | null;

  @Prop({ type: String, default: null, select: false })
  accessTokenEncrypted?: string | null;

  @Prop({ type: String, default: null, select: false })
  refreshTokenEncrypted?: string | null;

  /** Momento en que caduca el access token; se renueva solo antes de usarlo. */
  @Prop({ type: Date, default: null })
  accessTokenExpiresAt?: Date | null;

  @ApiPropertyOptional({ nullable: true, description: 'Permisos concedidos por el usuario.' })
  @Prop({ type: String, default: null })
  scope?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Calendario donde se sincronizan las comidas y las tareas.',
  })
  @Prop({ type: String, default: null })
  calendarId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @Prop({ type: String, default: null })
  calendarSummary?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @Prop({ type: String, default: null })
  calendarTimeZone?: string | null;

  @ApiProperty({ enum: ConnectionStatus })
  @Prop({ type: String, enum: ConnectionStatus, default: ConnectionStatus.Disconnected })
  status!: ConnectionStatus;

  @ApiPropertyOptional({ nullable: true, description: 'Ultimo error de autorizacion o sincronizacion.' })
  @Prop({ type: String, default: null })
  lastError?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @Prop({ type: Date, default: null })
  lastSyncAt?: Date | null;

  @ApiProperty({ description: 'Sincronizar automaticamente al cambiar la planificacion.' })
  @Prop({ default: true })
  autoSync!: boolean;

  @ApiProperty()
  readonly createdAt!: Date;

  @ApiProperty()
  readonly updatedAt!: Date;
}

export type GoogleCalendarConnectionDocument = HydratedDocument<GoogleCalendarConnection>;

export const GoogleCalendarConnectionSchema = SchemaFactory.createForClass(
  GoogleCalendarConnection,
);

/**
 * Red de seguridad: los tokens nunca viajan en una respuesta.
 *
 * Los campos ya tienen `select: false`, de modo que no llegan siquiera a
 * cargarse en las consultas normales. Esto cubre el caso en que alguien los
 * pida explicitamente y despues serialice el documento por descuido.
 */
function stripSensitive(returned: unknown): Record<string, unknown> {
  const ret = returned as Record<string, unknown>;

  const id = ret._id;
  if (id !== undefined && ret.id === undefined) {
    ret.id = typeof id === 'string' ? id : (id as { toString(): string }).toString();
  }
  delete ret._id;
  delete ret.__v;
  delete ret.accessTokenEncrypted;
  delete ret.refreshTokenEncrypted;

  return ret;
}

GoogleCalendarConnectionSchema.set('toJSON', {
  virtuals: true,
  versionKey: false,
  transform: (_doc, ret) => stripSensitive(ret),
});

GoogleCalendarConnectionSchema.set('toObject', {
  virtuals: true,
  versionKey: false,
  transform: (_doc, ret) => stripSensitive(ret),
});
