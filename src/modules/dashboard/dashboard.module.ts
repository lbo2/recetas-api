import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { GoogleCalendarModule } from '../google-calendar/google-calendar.module.js';
import { MealAssignmentsModule } from '../meal-assignments/meal-assignments.module.js';
import {
  MealAssignment,
  MealAssignmentSchema,
} from '../meal-assignments/schemas/meal-assignment.schema.js';
import { MealPlansModule } from '../meal-plans/meal-plans.module.js';
import { PreparationTasksModule } from '../preparation-tasks/preparation-tasks.module.js';
import {
  PreparationTask,
  PreparationTaskSchema,
} from '../preparation-tasks/schemas/preparation-task.schema.js';
import { Recipe, RecipeSchema } from '../recipes/schemas/recipe.schema.js';
import { DashboardController } from './dashboard.controller.js';
import { DashboardService } from './dashboard.service.js';

/** Solo lectura: reutiliza los servicios de los demas modulos. */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Recipe.name, schema: RecipeSchema },
      { name: MealAssignment.name, schema: MealAssignmentSchema },
      { name: PreparationTask.name, schema: PreparationTaskSchema },
    ]),
    MealPlansModule,
    MealAssignmentsModule,
    PreparationTasksModule,
    GoogleCalendarModule,
  ],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
