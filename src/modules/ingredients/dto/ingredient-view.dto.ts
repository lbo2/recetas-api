import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MeasurementUnit } from '../../../common/enums/index.js';

/** Ingrediente del catalogo con la cantidad de recetas que lo usan. */
export class IngredientViewDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ example: 'Zapallo camote' })
  name!: string;

  @ApiPropertyOptional({ enum: MeasurementUnit, nullable: true })
  defaultUnit?: MeasurementUnit | null;

  @ApiPropertyOptional({ nullable: true })
  notes?: string | null;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty({ description: 'En cuantas recetas se esta usando.' })
  usageCount!: number;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}
