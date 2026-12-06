import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsMongoId,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { MeasurementUnit } from '../../../common/enums/index.js';

export class RecipeIngredientDto {
  @ApiProperty({
    description:
      'Identificador del ingrediente en el catalogo. Para usar uno nuevo, primero se crea en ' +
      'POST /ingredients; asi un error de tipeo no llena el catalogo de duplicados.',
  })
  @IsMongoId()
  ingredientId!: string;

  @ApiPropertyOptional({
    example: 500,
    description: 'Obligatorio salvo que la unidad sea "a gusto".',
  })
  @ValidateIf((dto: RecipeIngredientDto) => dto.unit !== MeasurementUnit.ToTaste)
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  quantity?: number | null;

  @ApiProperty({ enum: MeasurementUnit, example: MeasurementUnit.Gram })
  @IsEnum(MeasurementUnit)
  unit!: MeasurementUnit;

  @ApiPropertyOptional({ example: 'Remojados desde la noche anterior' })
  @IsOptional()
  @IsString()
  @MaxLength(240)
  notes?: string | null;
}
