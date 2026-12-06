import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  MealAssignment,
  MealAssignmentSchema,
} from '../meal-assignments/schemas/meal-assignment.schema.js';
import {
  PreparationTask,
  PreparationTaskSchema,
} from '../preparation-tasks/schemas/preparation-task.schema.js';
import { Recipe, RecipeSchema } from '../recipes/schemas/recipe.schema.js';
import { GoogleCalendarController } from './google-calendar.controller.js';
import { GoogleCalendarService } from './google-calendar.service.js';
import {
  CalendarEventDeletion,
  CalendarEventDeletionSchema,
} from './schemas/calendar-event-deletion.schema.js';
import {
  GoogleCalendarConnection,
  GoogleCalendarConnectionSchema,
} from './schemas/google-calendar-connection.schema.js';
import { CalendarDeletionQueueService } from './services/calendar-deletion-queue.service.js';
import { CalendarEventBuilderService } from './services/calendar-event-builder.service.js';
import { CalendarSyncService } from './services/calendar-sync.service.js';
import { GoogleOAuthService } from './services/google-oauth.service.js';
import { TokenCipherService } from './services/token-cipher.service.js';

/**
 * Integracion con Google Calendar.
 *
 * Depende solo de los esquemas de comidas, tareas y recetas, no de sus
 * servicios: son esos modulos los que piden sincronizar, y depender de ellos
 * crearia un ciclo. Exporta la sincronizacion y la cola de borrados para que
 * puedan hacerlo.
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: GoogleCalendarConnection.name, schema: GoogleCalendarConnectionSchema },
      { name: CalendarEventDeletion.name, schema: CalendarEventDeletionSchema },
      { name: MealAssignment.name, schema: MealAssignmentSchema },
      { name: PreparationTask.name, schema: PreparationTaskSchema },
      { name: Recipe.name, schema: RecipeSchema },
    ]),
  ],
  controllers: [GoogleCalendarController],
  providers: [
    TokenCipherService,
    GoogleOAuthService,
    CalendarEventBuilderService,
    CalendarDeletionQueueService,
    CalendarSyncService,
    GoogleCalendarService,
  ],
  exports: [GoogleCalendarService, CalendarSyncService, CalendarDeletionQueueService],
})
export class GoogleCalendarModule {}
