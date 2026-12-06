import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  MealAssignment,
  MealAssignmentSchema,
} from '../meal-assignments/schemas/meal-assignment.schema.js';
import { GoogleCalendarModule } from '../google-calendar/google-calendar.module.js';
import { PreparationTasksModule } from '../preparation-tasks/preparation-tasks.module.js';
import {
  PreparationTask,
  PreparationTaskSchema,
} from '../preparation-tasks/schemas/preparation-task.schema.js';
import { MealPlansController } from './meal-plans.controller.js';
import { MealPlansService } from './meal-plans.service.js';
import { MealPlan, MealPlanSchema } from './schemas/meal-plan.schema.js';

/**
 * Registra tambien el esquema de asignaciones para poder armar el tablero
 * semanal y borrar en cascada. Se depende del esquema, no del servicio de
 * asignaciones, porque ese servicio depende de este modulo y lo contrario
 * crearia un ciclo de inyeccion.
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: MealPlan.name, schema: MealPlanSchema },
      { name: MealAssignment.name, schema: MealAssignmentSchema },
      { name: PreparationTask.name, schema: PreparationTaskSchema },
    ]),
    PreparationTasksModule,
    GoogleCalendarModule,
  ],
  controllers: [MealPlansController],
  providers: [MealPlansService],
  exports: [MealPlansService],
})
export class MealPlansModule {}
