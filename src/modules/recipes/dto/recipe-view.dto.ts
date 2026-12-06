import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MeasurementUnit, RecipeCategory } from '../../../common/enums/index.js';
import { PreparationTaskTemplate } from '../schemas/preparation-task-template.schema.js';

/** Linea de ingrediente con el nombre ya resuelto desde el catalogo. */
export class RecipeIngredientViewDto {
  @ApiProperty()
  ingredientId!: string;

  @ApiProperty({ example: 'Zapallo camote' })
  name!: string;

  @ApiPropertyOptional({ enum: MeasurementUnit, nullable: true })
  defaultUnit?: MeasurementUnit | null;

  @ApiPropertyOptional({ example: 500, nullable: true })
  quantity?: number | null;

  @ApiProperty({ enum: MeasurementUnit })
  unit!: MeasurementUnit;

  @ApiPropertyOptional({ nullable: true })
  notes?: string | null;
}

/** Receta tal como la devuelve la API, con los ingredientes resueltos. */
export class RecipeViewDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiPropertyOptional({ nullable: true })
  description?: string | null;

  @ApiPropertyOptional({ nullable: true })
  imageUrl?: string | null;

  @ApiProperty({ enum: RecipeCategory })
  category!: RecipeCategory;

  @ApiProperty()
  servings!: number;

  @ApiProperty()
  prepTimeMinutes!: number;

  @ApiProperty()
  cookTimeMinutes!: number;

  @ApiProperty()
  totalTimeMinutes!: number;

  @ApiProperty({ type: [RecipeIngredientViewDto] })
  ingredients!: RecipeIngredientViewDto[];

  @ApiProperty({ type: [String] })
  instructions!: string[];

  @ApiProperty({ type: [String] })
  tags!: string[];

  @ApiPropertyOptional({ nullable: true })
  notes?: string | null;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty({ type: [PreparationTaskTemplate] })
  preparationTasks!: PreparationTaskTemplate[];

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}
