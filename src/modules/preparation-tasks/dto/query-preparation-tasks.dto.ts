import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsArray, IsEnum, IsMongoId, IsOptional } from 'class-validator';
import { PaginationQueryDto, SortOrder } from '../../../common/dto/index.js';
import { toQueryText } from '../../../common/utils/text.util.js';
import { PreparationTaskType, TaskStatus } from '../../../common/enums/index.js';
import { IsCalendarDate } from '../../../common/validators/is-calendar-date.validator.js';

/** Acepta un valor o varios separados por coma: `status=pending,completed`. */
const toEnumArray = ({ value }: { value: unknown }): string[] | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  const raw = Array.isArray(value) ? value : toQueryText(value).split(',');
  return raw.map((item) => toQueryText(item).trim()).filter((item) => item.length > 0);
};

export class QueryPreparationTasksDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Tareas programadas desde este dia, inclusive.' })
  @IsOptional()
  @IsCalendarDate()
  from?: string;

  @ApiPropertyOptional({ description: 'Tareas programadas hasta este dia, inclusive.' })
  @IsOptional()
  @IsCalendarDate()
  to?: string;

  @ApiPropertyOptional({
    enum: TaskStatus,
    isArray: true,
    description: 'Uno o varios estados separados por coma. Por defecto, todos.',
  })
  @IsOptional()
  @IsArray()
  @IsEnum(TaskStatus, { each: true })
  @Transform(toEnumArray)
  status?: TaskStatus[];

  @ApiPropertyOptional({ enum: PreparationTaskType, isArray: true })
  @IsOptional()
  @IsArray()
  @IsEnum(PreparationTaskType, { each: true })
  @Transform(toEnumArray)
  type?: PreparationTaskType[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsMongoId()
  mealAssignmentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsMongoId()
  recipeId?: string;

  @ApiPropertyOptional({ enum: SortOrder, default: SortOrder.Asc })
  @IsOptional()
  @IsEnum(SortOrder)
  override order: SortOrder = SortOrder.Asc;
}
