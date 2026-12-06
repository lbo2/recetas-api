import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { GoogleCalendarModule } from '../google-calendar/google-calendar.module.js';
import {
  MealAssignment,
  MealAssignmentSchema,
} from '../meal-assignments/schemas/meal-assignment.schema.js';
import { PreparationTasksModule } from '../preparation-tasks/preparation-tasks.module.js';
import { ConfigurationController } from './configuration.controller.js';
import { ConfigurationService } from './configuration.service.js';
import { AppSettings, AppSettingsSchema } from './schemas/app-settings.schema.js';

/**
 * Preferencias editables por el usuario. Cambiar la zona horaria obliga a
 * recalcular instantes y tareas, por eso depende de la generacion de tareas y
 * de la sincronizacion con el calendario.
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: AppSettings.name, schema: AppSettingsSchema },
      { name: MealAssignment.name, schema: MealAssignmentSchema },
    ]),
    PreparationTasksModule,
    GoogleCalendarModule,
  ],
  controllers: [ConfigurationController],
  providers: [ConfigurationService],
  exports: [ConfigurationService],
})
export class ConfigurationModule {}
