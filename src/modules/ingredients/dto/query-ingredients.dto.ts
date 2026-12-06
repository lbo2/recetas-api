import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationQueryDto, SortOrder } from '../../../common/dto/index.js';
import { toQueryText } from '../../../common/utils/text.util.js';
import { MeasurementUnit } from '../../../common/enums/index.js';

export const INGREDIENT_SORT_FIELDS = ['name', 'createdAt', 'usageCount'] as const;
export type IngredientSortField = (typeof INGREDIENT_SORT_FIELDS)[number];

const toOptionalBoolean = ({ value }: { value: unknown }): boolean | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'boolean') return value;
  return ['true', '1', 'si', 'yes'].includes(toQueryText(value).toLowerCase());
};

export class QueryIngredientsDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Busca por nombre, sin distinguir mayusculas ni acentos.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  search?: string;

  @ApiPropertyOptional({ enum: MeasurementUnit })
  @IsOptional()
  @IsEnum(MeasurementUnit)
  defaultUnit?: MeasurementUnit;

  @ApiPropertyOptional({
    description: 'Por defecto solo los activos. Usar false para ver los inactivos.',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  @Transform(toOptionalBoolean)
  isActive?: boolean;

  @ApiPropertyOptional({
    description: 'Si es true, solo los que no esta usando ninguna receta.',
  })
  @IsOptional()
  @IsBoolean()
  @Transform(toOptionalBoolean)
  unused?: boolean;

  @ApiPropertyOptional({ enum: INGREDIENT_SORT_FIELDS, default: 'name' })
  @IsOptional()
  @IsIn(INGREDIENT_SORT_FIELDS)
  sortBy: IngredientSortField = 'name';

  @ApiPropertyOptional({ enum: SortOrder, default: SortOrder.Asc })
  @IsOptional()
  @IsEnum(SortOrder)
  override order: SortOrder = SortOrder.Asc;
}
