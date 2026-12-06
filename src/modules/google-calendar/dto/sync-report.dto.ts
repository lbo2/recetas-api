import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class SyncCountsDto {
  @ApiProperty({ description: 'Eventos creados.' })
  created!: number;

  @ApiProperty({ description: 'Eventos actualizados.' })
  updated!: number;

  @ApiProperty({ description: 'Elementos que ya estaban al dia.' })
  unchanged!: number;

  @ApiProperty({ description: 'Elementos que fallaron.' })
  failed!: number;
}

export class SyncReportDto {
  @ApiProperty({ example: '2026-12-01' })
  from!: string;

  @ApiProperty({ example: '2027-02-01' })
  to!: string;

  @ApiProperty({ type: SyncCountsDto })
  meals!: SyncCountsDto;

  @ApiProperty({ type: SyncCountsDto })
  tasks!: SyncCountsDto;

  @ApiProperty({ description: 'Eventos borrados en Google.' })
  deleted!: number;

  @ApiProperty({ type: [String], description: 'Errores encontrados, si hubo.' })
  errors!: string[];

  @ApiPropertyOptional({ nullable: true })
  calendarId?: string | null;
}
