import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Recipe, RecipeSchema } from '../recipes/schemas/recipe.schema.js';
import { IngredientsController } from './ingredients.controller.js';
import { IngredientsService } from './ingredients.service.js';
import { Ingredient, IngredientSchema } from './schemas/ingredient.schema.js';

/**
 * Catalogo de ingredientes. Registra el esquema de recetas para contar su uso,
 * impedir borrar lo que esta en uso y trasladar referencias al fusionar, sin
 * depender del modulo de recetas: es ese modulo el que depende de este.
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Ingredient.name, schema: IngredientSchema },
      { name: Recipe.name, schema: RecipeSchema },
    ]),
  ],
  controllers: [IngredientsController],
  providers: [IngredientsService],
  exports: [IngredientsService],
})
export class IngredientsModule {}
