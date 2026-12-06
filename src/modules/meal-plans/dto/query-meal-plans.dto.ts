import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/index.js';
import { IsCalendarDate } from '../../../common/validators/is-calendar-date.validator.js';

export class QueryMealPlansDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Incluye las semanas que empiezan en esta fecha o despues.' })
  @IsOptional()
  @IsCalendarDate()
  from?: string;

  @ApiPropertyOptional({ description: 'Incluye las semanas que empiezan en esta fecha o antes.' })
  @IsOptional()
  @IsCalendarDate()
  to?: string;
}
