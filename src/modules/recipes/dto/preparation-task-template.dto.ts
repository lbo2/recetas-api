import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { AnticipationUnit, PreparationTaskType } from '../../../common/enums/index.js';
import { WALL_TIME_PATTERN } from '../../../common/utils/datetime.util.js';

export class PreparationTaskTemplateDto {
  @ApiProperty({ example: 'Remojar los porotos' })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ example: 'Cubrirlos con agua fria en un bol grande.' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @ApiProperty({ example: 1, description: 'Cuanto antes de la comida debe ejecutarse.' })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10_000)
  anticipationAmount!: number;

  @ApiProperty({ enum: AnticipationUnit, example: AnticipationUnit.Days })
  @IsEnum(AnticipationUnit)
  anticipationUnit!: AnticipationUnit;

  @ApiPropertyOptional({
    example: '20:00',
    description:
      'Hora local sugerida (HH:mm). Solo se aplica cuando la anticipacion esta en dias.',
  })
  @IsOptional()
  @Matches(WALL_TIME_PATTERN, { message: 'suggestedTime debe tener el formato HH:mm.' })
  suggestedTime?: string | null;

  @ApiProperty({ enum: PreparationTaskType, example: PreparationTaskType.Soak })
  @IsEnum(PreparationTaskType)
  type!: PreparationTaskType;
}
