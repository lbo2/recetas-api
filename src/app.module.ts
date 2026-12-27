import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { CommonModule } from './common/common.module.js';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { AppConfigModule } from './config/app-config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthModule } from './health/health.module.js';
import { LoggingModule } from './logging/logging.module.js';
import { ConfigurationModule } from './modules/configuration/configuration.module.js';
import { DashboardModule } from './modules/dashboard/dashboard.module.js';
import { GoogleCalendarModule } from './modules/google-calendar/google-calendar.module.js';
import { IngredientsModule } from './modules/ingredients/ingredients.module.js';
import { MealAssignmentsModule } from './modules/meal-assignments/meal-assignments.module.js';
import { MealPlansModule } from './modules/meal-plans/meal-plans.module.js';
import { PreparationTasksModule } from './modules/preparation-tasks/preparation-tasks.module.js';
import { RecipesModule } from './modules/recipes/recipes.module.js';
import { ConfigModule } from '@nestjs/config';

@Module({
  imports: [
    AppConfigModule,
    LoggingModule,
    CommonModule,
    DatabaseModule,
    ScheduleModule.forRoot(),
    HealthModule,
    IngredientsModule,
    RecipesModule,
    MealPlansModule,
    MealAssignmentsModule,
    PreparationTasksModule,
    GoogleCalendarModule,
    ConfigurationModule,
    DashboardModule,
    ConfigModule.forRoot({ isGlobal: true }),
  ],
  providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
})
export class AppModule {}
