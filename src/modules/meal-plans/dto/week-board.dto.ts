import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  MealType,
  PreparationTaskType,
  RecipeCategory,
  SyncStatus,
  TaskStatus,
} from '../../../common/enums/index.js';

/** Datos de la receta que necesita el tablero, sin traerla completa. */
export class AssignmentRecipeDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: RecipeCategory })
  category!: RecipeCategory;

  @ApiPropertyOptional({ nullable: true })
  imageUrl?: string | null;

  @ApiProperty()
  servings!: number;

  @ApiProperty()
  totalTimeMinutes!: number;

  @ApiProperty({ description: 'Cuantas tareas previas tiene configuradas la receta.' })
  preparationTaskCount!: number;
}

/** Tarea de preparacion tal como la muestra el tablero. */
export class BoardTaskDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ example: 'Remojar los porotos' })
  name!: string;

  @ApiProperty({ enum: PreparationTaskType })
  type!: PreparationTaskType;

  @ApiProperty({ enum: TaskStatus })
  status!: TaskStatus;

  @ApiProperty({ example: '2026-12-08' })
  scheduledDate!: string;

  @ApiProperty({ example: '20:00' })
  scheduledTime!: string;

  @ApiProperty({ description: 'Comida que origino la tarea.' })
  mealAssignmentId!: string;

  @ApiProperty({ example: '2026-12-09', description: 'Dia de esa comida.' })
  mealDate!: string;

  @ApiProperty({ enum: MealType })
  mealType!: MealType;

  @ApiProperty({ example: 'Porotos granados' })
  recipeName!: string;

  @ApiProperty({ enum: SyncStatus })
  syncStatus!: SyncStatus;
}

export class AssignmentViewDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  mealPlanId!: string;

  @ApiProperty({ example: '2026-12-09' })
  date!: string;

  @ApiProperty({ enum: MealType })
  mealType!: MealType;

  @ApiProperty({ example: '13:00' })
  startTime!: string;

  @ApiProperty()
  startAt!: Date;

  @ApiProperty()
  durationMinutes!: number;

  @ApiPropertyOptional({ nullable: true })
  servings?: number | null;

  @ApiPropertyOptional({ nullable: true })
  notes?: string | null;

  @ApiProperty({ enum: SyncStatus })
  syncStatus!: SyncStatus;

  @ApiPropertyOptional({ nullable: true })
  googleEventId?: string | null;

  @ApiProperty({ type: AssignmentRecipeDto })
  recipe!: AssignmentRecipeDto;

  @ApiProperty({ description: 'Tareas generadas para esta comida.' })
  taskCount!: number;

  @ApiProperty({ description: 'De esas, las que siguen pendientes.' })
  pendingTaskCount!: number;
}

export class WeekDayDto {
  @ApiProperty({ example: '2026-12-09' })
  date!: string;

  @ApiProperty({ example: 3, description: 'Dia de la semana, 1 = lunes.' })
  weekday!: number;

  @ApiProperty()
  isToday!: boolean;

  @ApiProperty({ type: [AssignmentViewDto] })
  assignments!: AssignmentViewDto[];

  /**
   * Tareas que hay que ejecutar este dia, sin importar a que comida
   * pertenezcan: el remojo de los porotos del miercoles aparece el martes.
   */
  @ApiProperty({ type: [BoardTaskDto] })
  tasks!: BoardTaskDto[];

  @ApiProperty({ description: 'De esas tareas, las que siguen pendientes.' })
  pendingTaskCount!: number;
}

/** Vista del tablero semanal: siete dias con sus comidas. */
export class WeekBoardDto {
  @ApiProperty({ example: '2026-12-07' })
  weekStartDate!: string;

  @ApiProperty({ example: '2026-12-13' })
  weekEndDate!: string;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Identificador de la planificacion, si ya se creo.',
  })
  mealPlanId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  name?: string | null;

  @ApiPropertyOptional({ nullable: true })
  notes?: string | null;

  @ApiProperty({ type: [WeekDayDto] })
  days!: WeekDayDto[];

  @ApiProperty({ description: 'Total de comidas asignadas en la semana.' })
  assignmentCount!: number;

  @ApiProperty({ description: 'Tareas de preparacion a ejecutar durante la semana.' })
  taskCount!: number;

  @ApiProperty({ description: 'De esas tareas, las que siguen pendientes.' })
  pendingTaskCount!: number;
}
