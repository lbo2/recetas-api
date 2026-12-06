import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { WALL_TIME_PATTERN } from '../../../common/utils/datetime.util.js';
import { IsTimeZone } from '../../../common/validators/is-time-zone.validator.js';

export class MealTimesDto {
  @ApiPropertyOptional({ example: '08:30' })
  @IsOptional()
  @Matches(WALL_TIME_PATTERN, { message: 'breakfast debe tener el formato HH:mm.' })
  breakfast?: string;

  @ApiPropertyOptional({ example: '13:00' })
  @IsOptional()
  @Matches(WALL_TIME_PATTERN, { message: 'lunch debe tener el formato HH:mm.' })
  lunch?: string;

  @ApiPropertyOptional({ example: '20:30' })
  @IsOptional()
  @Matches(WALL_TIME_PATTERN, { message: 'dinner debe tener el formato HH:mm.' })
  dinner?: string;
}

export class UpdateConfigurationDto {
  @ApiPropertyOptional({
    example: 'America/Santiago',
    description:
      'Zona horaria IANA. Cambiarla recalcula el instante de todas las comidas y de las ' +
      'tareas pendientes, porque el dia y la hora de pared son el dato de negocio.',
  })
  @IsOptional()
  @IsString()
  @IsTimeZone()
  timezone?: string;

  @ApiPropertyOptional({ type: MealTimesDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => MealTimesDto)
  mealTimes?: MealTimesDto;

  @ApiPropertyOptional({ example: 60 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(5)
  @Max(1440)
  mealDurationMinutes?: number;

  @ApiPropertyOptional({ example: 15 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1440)
  taskDurationMinutes?: number;
}
