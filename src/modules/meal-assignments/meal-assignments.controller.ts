import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ApiPaginatedResponse } from '../../common/dto/index.js';
import { ParseObjectIdPipe } from '../../common/pipes/parse-object-id.pipe.js';
import { CreateMealAssignmentDto } from './dto/create-meal-assignment.dto.js';
import { QueryMealAssignmentsDto } from './dto/query-meal-assignments.dto.js';
import { UpdateMealAssignmentDto } from './dto/update-meal-assignment.dto.js';
import { MealAssignmentsService } from './meal-assignments.service.js';
import { MealAssignment } from './schemas/meal-assignment.schema.js';

@ApiTags('meal-assignments')
@Controller('meal-assignments')
export class MealAssignmentsController {
  constructor(private readonly assignmentsService: MealAssignmentsService) {}

  @Post()
  @ApiOperation({
    summary: 'Asigna una receta a un dia y un tipo de comida.',
    description:
      'La planificacion de la semana se crea automaticamente si no existe. Si se omite la ' +
      'hora se usa la configurada por defecto para ese tipo de comida.',
  })
  @ApiCreatedResponse({ type: MealAssignment })
  @ApiNotFoundResponse({ description: 'La receta no existe.' })
  @ApiConflictResponse({ description: 'Esa receta ya esta asignada a ese dia y comida.' })
  async create(@Body() dto: CreateMealAssignmentDto): Promise<MealAssignment> {
    return this.assignmentsService.create(dto);
  }

  @Get()
  @ApiOperation({ summary: 'Lista las comidas asignadas, con filtros por rango de fechas.' })
  @ApiPaginatedResponse(MealAssignment)
  async findAll(@Query() query: QueryMealAssignmentsDto) {
    return this.assignmentsService.findAll(query);
  }

  @Get('upcoming')
  @ApiOperation({ summary: 'Proximas comidas desde este momento.' })
  @ApiOkResponse({ type: [MealAssignment] })
  async findUpcoming(): Promise<MealAssignment[]> {
    return this.assignmentsService.findUpcoming();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Obtiene una comida asignada.' })
  @ApiOkResponse({ type: MealAssignment })
  async findOne(@Param('id', ParseObjectIdPipe) id: string): Promise<MealAssignment> {
    return this.assignmentsService.findOne(id);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Modifica una comida asignada.',
    description:
      'Cambiar el dia o la hora recalcula el instante de la comida; si el dia cae en otra ' +
      'semana, la comida se mueve a esa planificacion.',
  })
  @ApiOkResponse({ type: MealAssignment })
  @ApiConflictResponse({ description: 'Ya existe esa receta en el dia y comida de destino.' })
  async update(
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() dto: UpdateMealAssignmentDto,
  ): Promise<MealAssignment> {
    return this.assignmentsService.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Quita una comida de la planificacion.' })
  @ApiNoContentResponse({ description: 'Comida eliminada.' })
  async remove(@Param('id', ParseObjectIdPipe) id: string): Promise<void> {
    await this.assignmentsService.remove(id);
  }
}
