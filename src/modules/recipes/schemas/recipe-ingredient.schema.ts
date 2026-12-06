import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SchemaTypes, Types } from 'mongoose';
import { MeasurementUnit } from '../../../common/enums/index.js';

/**
 * Linea de ingrediente de una receta: cuanto se usa de un ingrediente del
 * catalogo.
 *
 * Guarda una referencia y no el nombre. Asi renombrar un ingrediente se refleja
 * en todas las recetas, y un inventario puede sumar lo que se necesita del
 * mismo ingrediente a traves de recetas distintas.
 */
@Schema({ _id: false })
export class RecipeIngredient {
  @ApiProperty({ description: 'Ingrediente del catalogo.' })
  @Prop({ type: SchemaTypes.ObjectId, ref: 'Ingredient', required: true, index: true })
  ingredientId!: Types.ObjectId;

  @ApiPropertyOptional({ example: 500, nullable: true })
  @Prop({ type: Number, min: 0, default: null })
  quantity?: number | null;

  @ApiProperty({ enum: MeasurementUnit })
  @Prop({ type: String, enum: MeasurementUnit, required: true })
  unit!: MeasurementUnit;

  @ApiPropertyOptional({ nullable: true, description: 'Nota de esta receta, no del ingrediente.' })
  @Prop({ type: String, trim: true, default: null })
  notes?: string | null;
}

export const RecipeIngredientSchema = SchemaFactory.createForClass(RecipeIngredient);
