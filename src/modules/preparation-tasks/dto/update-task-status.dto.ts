import { ApiProperty } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';
import { TaskStatus } from '../../../common/enums/index.js';

export class UpdateTaskStatusDto {
  /**
   * Nuevo estado. Se admite cualquier transicion: marcar como completada,
   * cancelar y tambien volver a pendiente para deshacer una de las dos.
   */
  @ApiProperty({ enum: TaskStatus })
  @IsEnum(TaskStatus)
  status!: TaskStatus;
}
