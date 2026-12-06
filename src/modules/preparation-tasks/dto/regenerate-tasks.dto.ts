import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsMongoId, IsOptional } from 'class-validator';
import { IsCalendarDate } from '../../../common/validators/is-calendar-date.validator.js';

/**
 * Fuerza el recalculo de tareas. Es util despues de editar las tareas previas
 * de una receta: las tareas ya generadas son una copia y no cambian solas.
 */
export class RegenerateTasksDto {
  @ApiPropertyOptional({ description: 'Recalcula solo las tareas de esta comida.' })
  @IsOptional()
  @IsMongoId()
  mealAssignmentId?: string;

  @ApiPropertyOptional({ description: 'Recalcula las tareas de las comidas de esta receta.' })
  @IsOptional()
  @IsMongoId()
  recipeId?: string;

  @ApiPropertyOptional({
    description:
      'Con recipeId, limita el recalculo a las comidas de este dia en adelante. ' +
      'Si se omite, se usa hoy, de modo que lo ya cocinado no se altera.',
  })
  @IsOptional()
  @IsCalendarDate()
  from?: string;
}
