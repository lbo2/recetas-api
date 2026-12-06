import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { GoogleCalendarModule } from '../google-calendar/google-calendar.module.js';
import { MealPlansModule } from '../meal-plans/meal-plans.module.js';
import { PreparationTasksModule } from '../preparation-tasks/preparation-tasks.module.js';
import { RecipesModule } from '../recipes/recipes.module.js';
import { MealAssignmentsController } from './meal-assignments.controller.js';
import { MealAssignmentsService } from './meal-assignments.service.js';
import {
  PreparationTask,
  PreparationTaskSchema,
} from '../preparation-tasks/schemas/preparation-task.schema.js';
import { MealAssignment, MealAssignmentSchema } from './schemas/meal-assignment.schema.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: MealAssignment.name, schema: MealAssignmentSchema },
      { name: PreparationTask.name, schema: PreparationTaskSchema },
    ]),
    MealPlansModule,
    RecipesModule,
    PreparationTasksModule,
    GoogleCalendarModule,
  ],
  controllers: [MealAssignmentsController],
  providers: [MealAssignmentsService],
  exports: [MealAssignmentsService],
})
export class MealAssignmentsModule {}
