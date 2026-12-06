import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';
import { IsCalendarDate } from '../../../common/validators/is-calendar-date.validator.js';

export class CopyMealPlanDto {
  @ApiProperty({
    example: '2026-12-14',
    description: 'Cualquier dia de la semana destino. Se normaliza al lunes.',
  })
  @IsCalendarDate()
  targetWeekStartDate!: string;

  @ApiPropertyOptional({
    default: false,
    description:
      'Si es true, borra las comidas que ya existan en la semana destino antes de copiar. ' +
      'Si es false, las conserva y omite las que se repetirian.',
  })
  @IsOptional()
  @IsBoolean()
  @Transform(({ value }) => value === true || value === 'true' || value === 1 || value === '1')
  replaceExisting?: boolean = false;
}
