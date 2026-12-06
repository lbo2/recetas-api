import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SchemaTypes, Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';
import {
  AnticipationUnit,
  MealType,
  PreparationTaskType,
  SyncStatus,
  TaskStatus,
} from '../../../common/enums/index.js';

/**
 * Tarea de preparacion concreta, generada a partir de una plantilla de la
 * receta cuando esa receta se asigna a un dia.
 *
 * Es una copia, no una referencia: guarda su propio nombre, descripcion y
 * parametros de anticipacion. Asi, editar la receta mas adelante no altera ni
 * duplica las tareas ya generadas, y una tarea completada conserva el texto que
 * el usuario leyo cuando la ejecuto.
 *
 * Tambien lleva un resumen del contexto de la comida (`mealDate`, `mealType`,
 * `recipeName`): el listado de tareas y los eventos de calendario se arman sin
 * necesidad de cruzar colecciones.
 */
@Schema({ collection: 'preparationtasks', timestamps: true })
export class PreparationTask {
  @ApiProperty()
  readonly id!: string;

  @Prop({ type: SchemaTypes.ObjectId, required: true, index: true })
  ownerId!: Types.ObjectId;

  @ApiProperty({ description: 'Comida que origino la tarea.' })
  @Prop({ type: SchemaTypes.ObjectId, ref: 'MealAssignment', required: true, index: true })
  mealAssignmentId!: Types.ObjectId;

  @ApiProperty()
  @Prop({ type: SchemaTypes.ObjectId, ref: 'MealPlan', required: true, index: true })
  mealPlanId!: Types.ObjectId;

  @ApiProperty()
  @Prop({ type: SchemaTypes.ObjectId, ref: 'Recipe', required: true, index: true })
  recipeId!: Types.ObjectId;

  /**
   * Identificador de la plantilla de la receta que genero esta tarea. Junto con
   * `mealAssignmentId` forma la clave que hace idempotente la generacion: por
   * cada plantilla y comida existe una sola tarea, sin importar cuantas veces se
   * recalcule.
   */
  @ApiProperty()
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  templateId!: Types.ObjectId;

  @ApiProperty({ example: 'Remojar los porotos' })
  @Prop({ required: true, trim: true })
  name!: string;

  @ApiPropertyOptional({ nullable: true })
  @Prop({ type: String, trim: true, default: null })
  description?: string | null;

  @ApiProperty({ enum: PreparationTaskType })
  @Prop({ type: String, enum: PreparationTaskType, default: PreparationTaskType.Other })
  type!: PreparationTaskType;

  // --- Cuando hay que hacerla ---

  /** Instante UTC en que debe ejecutarse. */
  @ApiProperty()
  @Prop({ type: Date, required: true, index: true })
  scheduledAt!: Date;

  /** Dia local en que debe ejecutarse (YYYY-MM-DD), para agrupar por fecha. */
  @ApiProperty({ example: '2026-12-08' })
  @Prop({ required: true, index: true })
  scheduledDate!: string;

  /** Hora local en que debe ejecutarse (HH:mm). */
  @ApiProperty({ example: '20:00' })
  @Prop({ required: true })
  scheduledTime!: string;

  @ApiProperty({ example: 15 })
  @Prop({ required: true, min: 1 })
  durationMinutes!: number;

  // --- Parametros con que se calculo, para auditoria y recalculo ---

  @ApiProperty({ example: 1 })
  @Prop({ required: true, min: 0 })
  anticipationAmount!: number;

  @ApiProperty({ enum: AnticipationUnit })
  @Prop({ type: String, enum: AnticipationUnit, required: true })
  anticipationUnit!: AnticipationUnit;

  @ApiPropertyOptional({ nullable: true, example: '20:00' })
  @Prop({ type: String, default: null })
  suggestedTime?: string | null;

  // --- Resumen de la comida que la origino ---

  @ApiProperty({ example: '2026-12-09' })
  @Prop({ required: true })
  mealDate!: string;

  @ApiProperty({ enum: MealType })
  @Prop({ type: String, enum: MealType, required: true })
  mealType!: MealType;

  @ApiProperty({ example: 'Porotos granados' })
  @Prop({ required: true })
  recipeName!: string;

  // --- Estado ---

  @ApiProperty({ enum: TaskStatus })
  @Prop({ type: String, enum: TaskStatus, default: TaskStatus.Pending, index: true })
  status!: TaskStatus;

  @ApiPropertyOptional({ nullable: true })
  @Prop({ type: Date, default: null })
  completedAt?: Date | null;

  // --- Sincronizacion con Google Calendar ---

  @ApiPropertyOptional({ nullable: true })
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

export type PreparationTaskDocument = HydratedDocument<PreparationTask>;

export const PreparationTaskSchema = SchemaFactory.createForClass(PreparationTask);

/**
 * Una tarea por plantilla y por comida. Es la regla que impide duplicados: la
 * generacion usa este indice como clave de upsert, de modo que recalcular mil
 * veces la misma comida deja siempre las mismas tareas.
 */
PreparationTaskSchema.index(
  { ownerId: 1, mealAssignmentId: 1, templateId: 1 },
  { unique: true, name: 'task_assignment_template_unique' },
);

// Vistas de tareas: por dia y por estado.
PreparationTaskSchema.index({ ownerId: 1, scheduledDate: 1, scheduledTime: 1 });
PreparationTaskSchema.index({ ownerId: 1, status: 1, scheduledAt: 1 });
