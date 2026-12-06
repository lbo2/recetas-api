import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ConnectionStatus, MealType, RecipeCategory } from '../../../common/enums/index.js';
import { BoardTaskDto, WeekDayDto } from '../../meal-plans/dto/week-board.dto.js';

export class UpcomingMealDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ example: '2026-12-10' })
  date!: string;

  @ApiProperty({ enum: MealType })
  mealType!: MealType;

  @ApiProperty({ example: '13:00' })
  startTime!: string;

  @ApiProperty()
  startAt!: Date;

  @ApiProperty()
  recipeId!: string;

  @ApiProperty({ example: 'Porotos granados' })
  recipeName!: string;

  @ApiProperty({ enum: RecipeCategory })
  recipeCategory!: RecipeCategory;

  @ApiPropertyOptional({ nullable: true })
  recipeImageUrl?: string | null;
}

export class DashboardCountsDto {
  @ApiProperty()
  activeRecipes!: number;

  @ApiProperty()
  totalRecipes!: number;

  @ApiProperty()
  pendingTasks!: number;

  @ApiProperty()
  completedTasks!: number;

  @ApiProperty({ description: 'Comidas planificadas desde hoy en adelante.' })
  upcomingMeals!: number;
}

export class DashboardWeekDto {
  @ApiProperty({ example: '2026-12-07' })
  weekStartDate!: string;

  @ApiProperty({ example: '2026-12-13' })
  weekEndDate!: string;

  @ApiProperty()
  assignmentCount!: number;

  @ApiProperty()
  pendingTaskCount!: number;
}

export class DashboardCalendarDto {
  @ApiProperty({ description: 'El servidor tiene credenciales de Google.' })
  configured!: boolean;

  @ApiProperty({ enum: ConnectionStatus })
  status!: ConnectionStatus;

  @ApiPropertyOptional({ nullable: true })
  calendarSummary?: string | null;

  @ApiPropertyOptional({ nullable: true })
  lastSyncAt?: Date | null;

  @ApiProperty()
  autoSync!: boolean;

  @ApiProperty({ description: 'Elementos con la sincronizacion en error.' })
  failing!: number;
}

export class DashboardDto {
  @ApiProperty({ example: '2026-12-10', description: 'Hoy en la zona de la aplicacion.' })
  today!: string;

  @ApiProperty({ type: WeekDayDto, description: 'Comidas y tareas de hoy.' })
  todayPlan!: WeekDayDto;

  @ApiProperty({ type: [UpcomingMealDto], description: 'Proximas comidas, desde ahora.' })
  upcomingMeals!: UpcomingMealDto[];

  @ApiProperty({ type: [BoardTaskDto], description: 'Tareas pendientes de los proximos dias.' })
  upcomingTasks!: BoardTaskDto[];

  @ApiProperty({
    type: [BoardTaskDto],
    description: 'Tareas pendientes cuya hora ya paso.',
  })
  overdueTasks!: BoardTaskDto[];

  @ApiProperty({ type: DashboardWeekDto })
  week!: DashboardWeekDto;

  @ApiProperty({ type: DashboardCountsDto })
  counts!: DashboardCountsDto;

  @ApiProperty({ type: DashboardCalendarDto })
  calendar!: DashboardCalendarDto;
}
