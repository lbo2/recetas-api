import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SchemaTypes, Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';
import { MealType, SyncStatus } from '../../../common/enums/index.js';

/** Una receta asignada a un dia y un tipo de comida. */
@Schema({ collection: 'mealassignments', timestamps: true })
export class MealAssignment {
  @ApiProperty()
  readonly id!: string;

  @Prop({ type: SchemaTypes.ObjectId, required: true, index: true })
  ownerId!: Types.ObjectId;

  @ApiProperty({ description: 'Planificacion semanal a la que pertenece.' })
  @Prop({ type: SchemaTypes.ObjectId, ref: 'MealPlan', required: true, index: true })
  mealPlanId!: Types.ObjectId;

  @ApiProperty({ description: 'Receta asignada. Se referencia, nunca se duplica.' })
  @Prop({ type: SchemaTypes.ObjectId, ref: 'Recipe', required: true, index: true })
  recipeId!: Types.ObjectId;

  /** Dia calendario de la comida en formato YYYY-MM-DD. */
  @ApiProperty({ example: '2026-12-09' })
  @Prop({ required: true })
  date!: string;

  @ApiProperty({ enum: MealType })
  @Prop({ type: String, enum: MealType, required: true })
  mealType!: MealType;

  /** Hora local de inicio en formato HH:mm. */
  @ApiProperty({ example: '13:00' })
  @Prop({ required: true })
  startTime!: string;

  /**
   * Instante UTC equivalente a `date` + `startTime` en la zona de la
   * aplicacion. Es un valor derivado: se recalcula cada vez que cambia el dia o
   * la hora, y es lo que se usa para ordenar y para sincronizar el calendario.
   */
  @ApiProperty()
  @Prop({ type: Date, required: true, index: true })
  startAt!: Date;

  @ApiProperty({ example: 60 })
  @Prop({ required: true, min: 5 })
  durationMinutes!: number;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Porciones para esta ocasion; si es nulo se usan las de la receta.',
  })
  @Prop({ type: Number, min: 1, default: null })
  servings?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @Prop({ type: String, trim: true, default: null })
  notes?: string | null;

  // --- Sincronizacion con Google Calendar ---

  @ApiPropertyOptional({ nullable: true, description: 'Identificador del evento en Google Calendar.' })
  @Prop({ type: String, default: null })
  googleEventId?: string | null;

  @ApiProperty({ enum: SyncStatus })
  @Prop({ type: String, enum: SyncStatus, default: SyncStatus.NotSynced, index: true })
  syncStatus!: SyncStatus;

  @ApiPropertyOptional({ nullable: true })
  @Prop({ type: String, default: null })
  syncError?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @Prop({ type: Date, default: null })
  lastSyncedAt?: Date | null;

  @ApiProperty()
  readonly createdAt!: Date;

  @ApiProperty()
  readonly updatedAt!: Date;
}

export type MealAssignmentDocument = HydratedDocument<MealAssignment>;

export const MealAssignmentSchema = SchemaFactory.createForClass(MealAssignment);

/**
 * Evita asignar dos veces la misma receta al mismo dia y tipo de comida. Es
 * tambien lo que hace idempotente la copia de una semana: reintentarla no
 * duplica comidas.
 *
 * Deliberadamente no restringe a una receta por celda: un almuerzo puede tener
 * un plato de fondo y una ensalada.
 */
MealAssignmentSchema.index(
  { ownerId: 1, date: 1, mealType: 1, recipeId: 1 },
  { unique: true, name: 'assignment_slot_recipe_unique' },
);

// Tablero semanal y vistas de "proximas comidas".
MealAssignmentSchema.index({ ownerId: 1, date: 1, mealType: 1 });
MealAssignmentSchema.index({ ownerId: 1, startAt: 1 });
