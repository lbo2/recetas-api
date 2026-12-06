import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * Solo se editan los datos descriptivos. Mover una planificacion a otra semana
 * implicaria recalcular las fechas de todas sus comidas y de sus tareas, asi
 * que para eso existe la operacion de copia.
 */
export class UpdateMealPlanDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(140)
  name?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;
}
