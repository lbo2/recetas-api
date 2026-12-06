import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AnticipationUnit, PreparationTaskType } from '../../../common/enums/index.js';

/**
 * Plantilla de una tarea previa configurada en la receta ("remojar los
 * porotos", "descongelar el pollo").
 *
 * Al asignar la receta a una fecha, estas plantillas se copian como tareas
 * concretas con fecha y hora calculadas. La copia es deliberada: editar la
 * receta despues no debe alterar ni duplicar las tareas ya generadas.
 */
@Schema({ _id: true })
export class PreparationTaskTemplate {
  @ApiProperty({ example: 'Remojar los porotos' })
  @Prop({ required: true, trim: true })
  name!: string;

  @ApiPropertyOptional({ nullable: true })
  @Prop({ type: String, trim: true, default: null })
  description?: string | null;

  @ApiProperty({ example: 1, description: 'Cantidad de tiempo de anticipacion.' })
  @Prop({ required: true, min: 0 })
  anticipationAmount!: number;

  @ApiProperty({ enum: AnticipationUnit })
  @Prop({ type: String, enum: AnticipationUnit, required: true })
  anticipationUnit!: AnticipationUnit;

  /**
   * Hora local sugerida en formato HH:mm. Solo se aplica cuando la anticipacion
   * esta expresada en dias; con horas o minutos el desplazamiento ya fija la hora.
   */
  @ApiPropertyOptional({ example: '20:00', nullable: true })
  @Prop({ type: String, default: null })
  suggestedTime?: string | null;

  @ApiProperty({ enum: PreparationTaskType })
  @Prop({ type: String, enum: PreparationTaskType, default: PreparationTaskType.Other })
  type!: PreparationTaskType;
}

export const PreparationTaskTemplateSchema =
  SchemaFactory.createForClass(PreparationTaskTemplate);
