import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { MeasurementUnit } from '../../../common/enums/index.js';

export class CreateIngredientDto {
  @ApiProperty({ example: 'Zapallo camote' })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({
    enum: MeasurementUnit,
    description: 'Unidad habitual del ingrediente.',
  })
  @IsOptional()
  @IsEnum(MeasurementUnit)
  defaultUnit?: MeasurementUnit | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
