import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SchemaTypes, Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';
import { RecipeCategory } from '../../../common/enums/index.js';
import { RecipeIngredient, RecipeIngredientSchema } from './recipe-ingredient.schema.js';
import {
  PreparationTaskTemplate,
  PreparationTaskTemplateSchema,
} from './preparation-task-template.schema.js';

@Schema({ collection: 'recipes', timestamps: true })
export class Recipe {
  @ApiProperty({ description: 'Identificador de la receta.' })
  readonly id!: string;

  /**
   * Dueno de la receta. Mientras no hay autenticacion se usa un identificador
   * fijo (DEFAULT_OWNER_ID), pero el campo y los indices ya estan preparados
   * para varios usuarios.
   */
  @Prop({ type: SchemaTypes.ObjectId, required: true, index: true })
  ownerId!: Types.ObjectId;

  @ApiProperty({ example: 'Porotos granados' })
  @Prop({ required: true, trim: true })
  name!: string;

  @ApiPropertyOptional({ nullable: true })
  @Prop({ type: String, trim: true, default: null })
  description?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @Prop({ type: String, trim: true, default: null })
  imageUrl?: string | null;

  @ApiProperty({ enum: RecipeCategory })
  @Prop({ type: String, enum: RecipeCategory, required: true })
  category!: RecipeCategory;

  @ApiProperty({ example: 4 })
  @Prop({ required: true, min: 1, default: 2 })
  servings!: number;

  @ApiProperty({ example: 30, description: 'Minutos de preparacion, sin coccion.' })
  @Prop({ required: true, min: 0, default: 0 })
  prepTimeMinutes!: number;

  @ApiProperty({ example: 60, description: 'Minutos de coccion.' })
  @Prop({ required: true, min: 0, default: 0 })
  cookTimeMinutes!: number;

  @ApiProperty({ type: [RecipeIngredient] })
  @Prop({ type: [RecipeIngredientSchema], default: [] })
  ingredients!: RecipeIngredient[];

  @ApiProperty({ type: [String], description: 'Pasos de preparacion, en orden.' })
  @Prop({ type: [String], default: [] })
  instructions!: string[];

  @ApiProperty({ type: [String], example: ['chileno', 'verano'] })
  @Prop({ type: [String], default: [], index: true })
  tags!: string[];

  @ApiPropertyOptional({ nullable: true, description: 'Observaciones.' })
  @Prop({ type: String, trim: true, default: null })
  notes?: string | null;

  @ApiProperty({ default: true })
  @Prop({ default: true, index: true })
  isActive!: boolean;

  @ApiProperty({
    type: [PreparationTaskTemplate],
    description: 'Tareas que deben ejecutarse antes de preparar la receta.',
  })
  @Prop({ type: [PreparationTaskTemplateSchema], default: [] })
  preparationTasks!: PreparationTaskTemplate[];

  @ApiProperty({ description: 'Suma de los tiempos de preparacion y coccion.' })
  readonly totalTimeMinutes!: number;

  @ApiProperty()
  readonly createdAt!: Date;

  @ApiProperty()
  readonly updatedAt!: Date;
}

export type RecipeDocument = HydratedDocument<Recipe>;

export const RecipeSchema = SchemaFactory.createForClass(Recipe);

// Listados: filtrar por dueno, categoria y estado, ordenando por nombre.
// La busqueda libre se resuelve con expresiones regulares sobre este mismo
// conjunto: un recetario personal tiene cientos de documentos, no millones, y
// la coincidencia parcial ("poro" encuentra "porotos") es lo que espera el
// usuario. Un indice de texto no soportaria ese caso y quedaria sin uso.
RecipeSchema.index({ ownerId: 1, isActive: 1, category: 1, name: 1 });

// Minutos totales, util para mostrar el tiempo de una receta sin recalcularlo.
RecipeSchema.virtual('totalTimeMinutes').get(function (this: Recipe): number {
  return (this.prepTimeMinutes ?? 0) + (this.cookTimeMinutes ?? 0);
});
