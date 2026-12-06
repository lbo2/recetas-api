import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SchemaTypes, Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';

/**
 * Planificacion de una semana. Funciona como contenedor: las comidas viven en
 * la coleccion `mealassignments` y no embebidas aqui, porque cada una mantiene
 * su propio evento de Google Calendar y su estado de sincronizacion.
 */
@Schema({ collection: 'mealplans', timestamps: true })
export class MealPlan {
  @ApiProperty()
  readonly id!: string;

  @Prop({ type: SchemaTypes.ObjectId, required: true, index: true })
  ownerId!: Types.ObjectId;

  /**
   * Lunes de la semana en formato YYYY-MM-DD. Es la clave de negocio: se guarda
   * como dia calendario y no como instante para que la semana no se corra al
   * cambiar la zona horaria del servidor.
   */
  @ApiProperty({ example: '2026-12-07', description: 'Lunes de la semana (YYYY-MM-DD).' })
  @Prop({ required: true })
  weekStartDate!: string;

  @ApiProperty({ example: '2026-12-13', description: 'Domingo de la semana (YYYY-MM-DD).' })
  @Prop({ required: true })
  weekEndDate!: string;

  /** Instante UTC del lunes a las 00:00 locales. Derivado de `weekStartDate`. */
  @ApiProperty()
  @Prop({ type: Date, required: true })
  weekStart!: Date;

  @ApiPropertyOptional({ nullable: true, example: 'Semana de invierno' })
  @Prop({ type: String, trim: true, default: null })
  name?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @Prop({ type: String, trim: true, default: null })
  notes?: string | null;

  @ApiProperty()
  readonly createdAt!: Date;

  @ApiProperty()
  readonly updatedAt!: Date;
}

export type MealPlanDocument = HydratedDocument<MealPlan>;

export const MealPlanSchema = SchemaFactory.createForClass(MealPlan);

// Una sola planificacion por semana y por dueno. Este indice es lo que permite
// resolver "la semana del 7 de diciembre" con `findOneAndUpdate` + upsert sin
// crear duplicados ante solicitudes simultaneas.
MealPlanSchema.index({ ownerId: 1, weekStartDate: 1 }, { unique: true });
