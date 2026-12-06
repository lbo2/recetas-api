import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  MealAssignment,
  MealAssignmentSchema,
} from '../meal-assignments/schemas/meal-assignment.schema.js';
import { IngredientsModule } from '../ingredients/ingredients.module.js';
import { RecipesController } from './recipes.controller.js';
import { RecipesService } from './recipes.service.js';
import { Recipe, RecipeSchema } from './schemas/recipe.schema.js';

/**
 * Registra el esquema de asignaciones para poder comprobar si una receta esta
 * en uso antes de eliminarla, sin depender del modulo de asignaciones (que
 * depende de este).
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Recipe.name, schema: RecipeSchema },
      { name: MealAssignment.name, schema: MealAssignmentSchema },
    ]),
    IngredientsModule,
  ],
  controllers: [RecipesController],
  providers: [RecipesService],
  exports: [RecipesService],
})
export class RecipesModule {}
