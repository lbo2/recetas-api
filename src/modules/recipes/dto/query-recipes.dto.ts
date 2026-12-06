import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsArray, IsBoolean, IsEnum, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationQueryDto, SortOrder } from '../../../common/dto/index.js';
import { toQueryText } from '../../../common/utils/text.util.js';
import { RecipeCategory } from '../../../common/enums/index.js';

export const RECIPE_SORT_FIELDS = ['name', 'createdAt', 'updatedAt', 'totalTime'] as const;
export type RecipeSortField = (typeof RECIPE_SORT_FIELDS)[number];

/** Convierte 'true'/'false' de la query string en booleano. */
const toOptionalBoolean = ({ value }: { value: unknown }): boolean | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'boolean') return value;
  return ['true', '1', 'si', 'yes'].includes(toQueryText(value).toLowerCase());
};

const toArray = ({ value }: { value: unknown }): string[] | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  const raw = Array.isArray(value) ? value : toQueryText(value).split(',');
  return raw
    .map((item) => toQueryText(item).trim().toLowerCase())
    .filter((item) => item.length > 0);
};

export class QueryRecipesDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Busca en nombre, descripcion y etiquetas.' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  search?: string;

  @ApiPropertyOptional({ enum: RecipeCategory })
  @IsOptional()
  @IsEnum(RecipeCategory)
  category?: RecipeCategory;

  @ApiPropertyOptional({ type: [String], description: 'Etiquetas separadas por coma.' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @Transform(toArray)
  tags?: string[];

  @ApiPropertyOptional({
    description: 'Por defecto solo devuelve recetas activas. Usar false para ver las inactivas.',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  @Transform(toOptionalBoolean)
  isActive?: boolean;

  @ApiPropertyOptional({
    description: 'Filtra las recetas que tienen (o no) tareas previas configuradas.',
  })
  @IsOptional()
  @IsBoolean()
  @Transform(toOptionalBoolean)
  hasPreparationTasks?: boolean;

  @ApiPropertyOptional({ enum: RECIPE_SORT_FIELDS, default: 'name' })
  @IsOptional()
  @IsIn(RECIPE_SORT_FIELDS)
  sortBy: RecipeSortField = 'name';

  @ApiPropertyOptional({ enum: SortOrder, default: SortOrder.Asc })
  @IsOptional()
  @IsEnum(SortOrder)
  override order: SortOrder = SortOrder.Asc;
}
