import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsMongoId,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MealType } from '../../../common/enums/index.js';
import { WALL_TIME_PATTERN } from '../../../common/utils/datetime.util.js';
import { IsCalendarDate } from '../../../common/validators/is-calendar-date.validator.js';

export class CreateMealAssignmentDto {
  @ApiProperty({ description: 'Receta a asignar.' })
  @IsMongoId()
  recipeId!: string;

  @ApiProperty({ example: '2026-12-09', description: 'Dia de la comida (YYYY-MM-DD).' })
  @IsCalendarDate()
  date!: string;

  @ApiProperty({ enum: MealType })
  @IsEnum(MealType)
  mealType!: MealType;

  @ApiPropertyOptional({
    example: '13:00',
    description: 'Hora local de inicio. Si se omite se usa la hora por defecto del tipo de comida.',
  })
  @IsOptional()
  @Matches(WALL_TIME_PATTERN, { message: 'startTime debe tener el formato HH:mm.' })
  startTime?: string;

  @ApiPropertyOptional({
    description: 'Duracion en minutos. Si se omite se usa DEFAULT_MEAL_DURATION_MINUTES.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(5)
  @Max(1440)
  durationMinutes?: number;

  @ApiPropertyOptional({ description: 'Porciones para esta ocasion.' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  servings?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string | null;
}
