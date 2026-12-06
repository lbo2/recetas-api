import { ApiProperty } from '@nestjs/swagger';
import { PreparationTask } from '../schemas/preparation-task.schema.js';

export class TaskDayGroupDto {
  @ApiProperty({ example: '2026-12-08' })
  date!: string;

  @ApiProperty({ description: 'Verdadero si la fecha es hoy en la zona de la aplicacion.' })
  isToday!: boolean;

  @ApiProperty({ description: 'Verdadero si la fecha ya paso.' })
  isPast!: boolean;

  @ApiProperty({ type: [PreparationTask] })
  tasks!: PreparationTask[];

  @ApiProperty({ description: 'Tareas pendientes de ese dia.' })
  pendingCount!: number;
}

export class GroupedTasksDto {
  @ApiProperty({ type: [TaskDayGroupDto] })
  groups!: TaskDayGroupDto[];

  @ApiProperty()
  total!: number;

  @ApiProperty()
  pendingTotal!: number;
}
