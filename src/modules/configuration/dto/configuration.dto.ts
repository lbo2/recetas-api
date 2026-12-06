import { ApiProperty } from '@nestjs/swagger';
import { MealTimes } from '../schemas/app-settings.schema.js';

export class ConfigurationValuesDto {
  @ApiProperty({ example: 'America/Santiago' })
  timezone!: string;

  @ApiProperty({ type: MealTimes })
  mealTimes!: MealTimes;

  @ApiProperty({ example: 60 })
  mealDurationMinutes!: number;

  @ApiProperty({ example: 15 })
  taskDurationMinutes!: number;
}

export class ConfigurationDto {
  @ApiProperty({ type: ConfigurationValuesDto, description: 'Valores en uso.' })
  current!: ConfigurationValuesDto;

  @ApiProperty({
    type: ConfigurationValuesDto,
    description: 'Valores del archivo .env, que son los de partida.',
  })
  environmentDefaults!: ConfigurationValuesDto;

  @ApiProperty({
    description: 'Verdadero si los valores en uso difieren de los del entorno.',
  })
  customized!: boolean;
}

export class ConfigurationUpdateResultDto {
  @ApiProperty({ type: ConfigurationDto })
  configuration!: ConfigurationDto;

  @ApiProperty({ description: 'Comidas cuyo instante se recalculo por el cambio de zona.' })
  recalculatedMeals!: number;

  @ApiProperty({ description: 'Tareas pendientes que se volvieron a calcular.' })
  recalculatedTasks!: number;
}
