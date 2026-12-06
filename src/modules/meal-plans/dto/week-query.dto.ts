import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional } from 'class-validator';
import { IsCalendarDate } from '../../../common/validators/is-calendar-date.validator.js';

export class WeekQueryDto {
  @ApiPropertyOptional({
    example: '2026-12-09',
    description: 'Cualquier dia de la semana a mostrar. Si se omite, la semana actual.',
  })
  @IsOptional()
  @IsCalendarDate()
  date?: string;
}
