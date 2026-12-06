import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  MealAssignment,
  MealAssignmentSchema,
} from '../meal-assignments/schemas/meal-assignment.schema.js';
import { GoogleCalendarModule } from '../google-calendar/google-calendar.module.js';
import { Recipe, RecipeSchema } from '../recipes/schemas/recipe.schema.js';
import { PreparationTasksController } from './preparation-tasks.controller.js';
import { PreparationTasksService } from './preparation-tasks.service.js';
import { PreparationTask, PreparationTaskSchema } from './schemas/preparation-task.schema.js';
import { TaskGeneratorService } from './task-generator.service.js';

/**
 * La generacion de tareas lee la comida y la receta directamente desde sus
 * modelos. Depender de los servicios de esos modulos crearia un ciclo: las
 * comidas son las que piden generar tareas.
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: PreparationTask.name, schema: PreparationTaskSchema },
      { name: MealAssignment.name, schema: MealAssignmentSchema },
      { name: Recipe.name, schema: RecipeSchema },
    ]),
    GoogleCalendarModule,
  ],
  controllers: [PreparationTasksController],
  providers: [TaskGeneratorService, PreparationTasksService],
  exports: [TaskGeneratorService, PreparationTasksService],
})
export class PreparationTasksModule {}
