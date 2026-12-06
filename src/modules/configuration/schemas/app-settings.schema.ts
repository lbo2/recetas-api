import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ApiProperty } from '@nestjs/swagger';
import { SchemaTypes, Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ _id: false })
export class MealTimes {
  @ApiProperty({ example: '08:30' })
  @Prop({ required: true })
  breakfast!: string;

  @ApiProperty({ example: '13:00' })
  @Prop({ required: true })
  lunch!: string;

  @ApiProperty({ example: '20:30' })
  @Prop({ required: true })
  dinner!: string;
}

export const MealTimesSchema = SchemaFactory.createForClass(MealTimes);

/**
 * Preferencias del usuario. Hay un documento por dueno.
 *
 * Las variables del `.env` son los valores de partida: la primera vez que se
 * leen las preferencias se crea este documento con ellas, y a partir de ahi
 * manda lo guardado. Asi la pantalla de configuracion puede cambiar horarios y
 * zona horaria sin tocar el servidor.
 */
@Schema({ collection: 'appsettings', timestamps: true })
export class AppSettings {
  @ApiProperty()
  readonly id!: string;

  @Prop({ type: SchemaTypes.ObjectId, required: true, unique: true })
  ownerId!: Types.ObjectId;

  @ApiProperty({ example: 'America/Santiago' })
  @Prop({ required: true })
  timezone!: string;

  @ApiProperty({ type: MealTimes })
  @Prop({ type: MealTimesSchema, required: true })
  mealTimes!: MealTimes;

  @ApiProperty({ example: 60, description: 'Duracion por defecto de una comida, en minutos.' })
  @Prop({ required: true, min: 5, max: 1440 })
  mealDurationMinutes!: number;

  @ApiProperty({ example: 15, description: 'Duracion de un recordatorio, en minutos.' })
  @Prop({ required: true, min: 1, max: 1440 })
  taskDurationMinutes!: number;

  @ApiProperty()
  readonly createdAt!: Date;

  @ApiProperty()
  readonly updatedAt!: Date;
}

export type AppSettingsDocument = HydratedDocument<AppSettings>;

export const AppSettingsSchema = SchemaFactory.createForClass(AppSettings);
