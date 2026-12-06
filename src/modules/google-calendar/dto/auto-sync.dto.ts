import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

export class AutoSyncDto {
  @ApiProperty({ description: 'Sincronizar automaticamente al cambiar la planificacion.' })
  @IsBoolean()
  autoSync!: boolean;
}
