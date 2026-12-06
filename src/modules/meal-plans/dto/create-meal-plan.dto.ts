import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { IsCalendarDate } from '../../../common/validators/is-calendar-date.validator.js';

export class CreateMealPlanDto {
  /**
   * Cualquier dia de la semana que se quiere planificar. El servicio lo
   * normaliza al lunes correspondiente, de modo que el cliente no necesita
   * calcular el inicio de semana.
   */
  @ApiProperty({
    example: '2026-12-09',
    description: 'Cualquier dia de la semana. Se normaliza al lunes.',
  })
  @IsCalendarDate()
  weekStartDate!: string;

  @ApiPropertyOptional({ example: 'Semana de porotos' })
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
