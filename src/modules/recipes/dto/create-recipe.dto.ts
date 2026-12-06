import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { RecipeCategory } from '../../../common/enums/index.js';
import { RecipeIngredientDto } from './recipe-ingredient.dto.js';
import { PreparationTaskTemplateDto } from './preparation-task-template.dto.js';

/** Normaliza las etiquetas: minusculas, sin espacios sobrantes ni repetidas. */
const normalizeTags = ({ value }: { value: unknown }): string[] => {
  if (!Array.isArray(value)) return [];
  const tags = value
    .filter((tag): tag is string => typeof tag === 'string')
    .map((tag) => tag.trim().toLowerCase())
    .filter((tag) => tag.length > 0);
  return [...new Set(tags)];
};

export class CreateRecipeDto {
  @ApiProperty({ example: 'Porotos granados' })
  @IsString()
  @MinLength(2)
  @MaxLength(140)
  name!: string;

  @ApiPropertyOptional({ example: 'Guiso de porotos con zapallo y choclo.' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @ApiPropertyOptional({ example: 'https://ejemplo.cl/porotos.jpg' })
  @IsOptional()
  @IsUrl({ require_tld: false }, { message: 'imageUrl debe ser una URL valida.' })
  @MaxLength(2048)
  imageUrl?: string | null;

  @ApiProperty({ enum: RecipeCategory, example: RecipeCategory.Legumes })
  @IsEnum(RecipeCategory)
  category!: RecipeCategory;

  @ApiProperty({ example: 4, minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  servings!: number;

  @ApiProperty({ example: 30, description: 'Minutos de preparacion.' })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  prepTimeMinutes!: number;

  @ApiProperty({ example: 60, description: 'Minutos de coccion.' })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  cookTimeMinutes!: number;

  @ApiProperty({ type: [RecipeIngredientDto] })
  @IsArray()
  @ArrayMaxSize(80)
  @ValidateNested({ each: true })
  @Type(() => RecipeIngredientDto)
  ingredients!: RecipeIngredientDto[];

  @ApiProperty({ type: [String], example: ['Remojar los porotos', 'Hervir 40 minutos'] })
  @IsArray()
  @ArrayMaxSize(60)
  @IsString({ each: true })
  @MaxLength(1000, { each: true })
  instructions!: string[];

  @ApiPropertyOptional({ type: [String], example: ['chileno', 'verano'] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  @Transform(normalizeTags)
  tags?: string[];

  @ApiPropertyOptional({ example: 'Queda mejor al dia siguiente.' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    type: [PreparationTaskTemplateDto],
    description: 'Tareas que deben ejecutarse antes de preparar la receta.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => PreparationTaskTemplateDto)
  preparationTasks?: PreparationTaskTemplateDto[];
}
