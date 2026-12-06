import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsMongoId, IsOptional } from 'class-validator';
import { PaginationQueryDto, SortOrder } from '../../../common/dto/index.js';
import { MealType } from '../../../common/enums/index.js';
import { IsCalendarDate } from '../../../common/validators/is-calendar-date.validator.js';

export class QueryMealAssignmentsDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Desde este dia, inclusive (YYYY-MM-DD).' })
  @IsOptional()
  @IsCalendarDate()
  from?: string;

  @ApiPropertyOptional({ description: 'Hasta este dia, inclusive (YYYY-MM-DD).' })
  @IsOptional()
  @IsCalendarDate()
  to?: string;

  @ApiPropertyOptional({ enum: MealType })
  @IsOptional()
  @IsEnum(MealType)
  mealType?: MealType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsMongoId()
  recipeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsMongoId()
  mealPlanId?: string;

  @ApiPropertyOptional({ enum: SortOrder, default: SortOrder.Asc })
  @IsOptional()
  @IsEnum(SortOrder)
  override order: SortOrder = SortOrder.Asc;
}
