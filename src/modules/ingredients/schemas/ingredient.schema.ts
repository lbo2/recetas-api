import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SchemaTypes, Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';
import { MeasurementUnit } from '../../../common/enums/index.js';

/**
 * Ingrediente del catalogo, reutilizable entre recetas.
 *
 * Las recetas lo referencian en lugar de guardar su nombre como texto. Eso es
 * lo que permite renombrarlo una vez y que cambie en todas, y es el requisito
 * para que mas adelante un inventario pueda sumar cantidades del mismo
 * ingrediente a traves de recetas distintas.
 */
@Schema({ collection: 'ingredients', timestamps: true })
export class Ingredient {
  @ApiProperty()
  readonly id!: string;

  @Prop({ type: SchemaTypes.ObjectId, required: true, index: true })
  ownerId!: Types.ObjectId;

  @ApiProperty({ example: 'Zapallo camote' })
  @Prop({ required: true, trim: true })
  name!: string;

  /**
   * Nombre en minusculas, sin acentos y con los espacios colapsados. Es la
   * clave que impide duplicados: "Cebolla" y "cebolla" normalizan igual.
   */
  @Prop({ required: true })
  nameNormalized!: string;

  @ApiPropertyOptional({
    enum: MeasurementUnit,
    description: 'Unidad habitual; el formulario de recetas la propone al elegir el ingrediente.',
  })
  @Prop({ type: String, enum: MeasurementUnit, default: null })
  defaultUnit?: MeasurementUnit | null;

  @ApiPropertyOptional({ nullable: true, description: 'Notas propias del ingrediente.' })
  @Prop({ type: String, trim: true, default: null })
  notes?: string | null;

  @ApiProperty({ default: true })
  @Prop({ default: true, index: true })
  isActive!: boolean;

  @ApiProperty()
  readonly createdAt!: Date;

  @ApiProperty()
  readonly updatedAt!: Date;
}

export type IngredientDocument = HydratedDocument<Ingredient>;

export const IngredientSchema = SchemaFactory.createForClass(Ingredient);

// Un ingrediente por nombre normalizado y por dueno.
IngredientSchema.index(
  { ownerId: 1, nameNormalized: 1 },
  { unique: true, name: 'ingredient_name_unique' },
);

// Listado alfabetico filtrando por estado.
IngredientSchema.index({ ownerId: 1, isActive: 1, name: 1 });
