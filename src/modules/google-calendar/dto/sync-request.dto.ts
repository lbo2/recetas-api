import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional } from 'class-validator';
import { IsCalendarDate } from '../../../common/validators/is-calendar-date.validator.js';

export class SyncRequestDto {
  @ApiPropertyOptional({
    description: 'Desde este dia. Si se omite, una semana antes de hoy.',
    example: '2026-12-01',
  })
  @IsOptional()
  @IsCalendarDate()
  from?: string;

  @ApiPropertyOptional({
    description: 'Hasta este dia. Si se omite, sesenta dias despues de hoy.',
    example: '2027-02-01',
  })
  @IsOptional()
  @IsCalendarDate()
  to?: string;
}
