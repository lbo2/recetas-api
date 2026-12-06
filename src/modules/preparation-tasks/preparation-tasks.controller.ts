import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { ApiPaginatedResponse } from '../../common/dto/index.js';
import { TaskStatus } from '../../common/enums/index.js';
import { ParseObjectIdPipe } from '../../common/pipes/parse-object-id.pipe.js';
import {
  GroupedTasksDto,
  QueryPreparationTasksDto,
  RegenerateTasksDto,
  UpdateTaskStatusDto,
} from './dto/index.js';
import { PreparationTasksService } from './preparation-tasks.service.js';
import { PreparationTask } from './schemas/preparation-task.schema.js';
import { TaskSyncResult } from './task-generator.service.js';

@ApiTags('preparation-tasks')
@Controller('preparation-tasks')
export class PreparationTasksController {
  constructor(private readonly tasksService: PreparationTasksService) {}

  @Get()
  @ApiOperation({
    summary: 'Lista las tareas de preparacion con filtros por fecha, estado y tipo.',
  })
  @ApiPaginatedResponse(PreparationTask)
  async findAll(@Query() query: QueryPreparationTasksDto) {
    return this.tasksService.findAll(query);
  }

  @Get('grouped')
  @ApiOperation({
    summary: 'Las mismas tareas agrupadas por dia de ejecucion.',
    description: 'Cada grupo indica si la fecha es hoy, si ya paso y cuantas tareas quedan pendientes.',
  })
  @ApiOkResponse({ type: GroupedTasksDto })
  async findGrouped(@Query() query: QueryPreparationTasksDto): Promise<GroupedTasksDto> {
    return this.tasksService.findGrouped(query);
  }

  @Get('upcoming')
  @ApiOperation({ summary: 'Tareas pendientes de los proximos dias.' })
  @ApiQuery({ name: 'days', required: false, example: 7 })
  @ApiOkResponse({ type: [PreparationTask] })
  async findUpcoming(@Query('days') days?: string): Promise<PreparationTask[]> {
    const parsed = Number(days);
    return this.tasksService.findUpcoming(Number.isFinite(parsed) && parsed > 0 ? parsed : 7);
  }

  @Get('overdue')
  @ApiOperation({
    summary: 'Tareas pendientes cuya hora ya paso.',
    description: 'Permite avisar al usuario que algo quedo sin hacer, como un remojo olvidado.',
  })
  @ApiOkResponse({ type: [PreparationTask] })
  async findOverdue(): Promise<PreparationTask[]> {
    return this.tasksService.findOverdue();
  }

  @Get('summary')
  @ApiOperation({ summary: 'Cantidad de tareas por estado.' })
  @ApiOkResponse({
    schema: {
      properties: {
        pending: { type: 'number' },
        completed: { type: 'number' },
        cancelled: { type: 'number' },
      },
    },
  })
  async summary(): Promise<Record<TaskStatus, number>> {
    return this.tasksService.countByStatus();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Obtiene una tarea.' })
  @ApiOkResponse({ type: PreparationTask })
  @ApiNotFoundResponse({ description: 'La tarea no existe.' })
  async findOne(@Param('id', ParseObjectIdPipe) id: string): Promise<PreparationTask> {
    return this.tasksService.findOne(id);
  }

  @Patch(':id/status')
  @ApiOperation({
    summary: 'Marca una tarea como pendiente, completada o cancelada.',
    description:
      'Las tareas completadas o canceladas no se recalculan ni se vuelven a generar cuando ' +
      'cambia la planificacion.',
  })
  @ApiOkResponse({ type: PreparationTask })
  async updateStatus(
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() dto: UpdateTaskStatusDto,
  ): Promise<PreparationTask> {
    return this.tasksService.updateStatus(id, dto.status);
  }

  @Post('regenerate')
  // No crea un recurso: recalcula los que ya existen.
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Recalcula las tareas de una comida o de las comidas de una receta.',
    description:
      'Las tareas generadas son una copia de las plantillas de la receta, de modo que editar ' +
      'la receta no las modifica sola. Esta operacion aplica esos cambios a la planificacion ' +
      'futura. Es idempotente y respeta las tareas completadas o canceladas.',
  })
  @ApiOkResponse({
    schema: {
      properties: {
        created: { type: 'number' },
        updated: { type: 'number' },
        preserved: { type: 'number' },
        removed: { type: 'number' },
      },
    },
  })
  async regenerate(@Body() dto: RegenerateTasksDto): Promise<TaskSyncResult> {
    return this.tasksService.regenerate(dto);
  }
}
