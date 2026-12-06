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
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ApiPaginatedResponse } from '../../common/dto/index.js';
import { ParseObjectIdPipe } from '../../common/pipes/parse-object-id.pipe.js';
import {
  CopyMealPlanDto,
  CreateMealPlanDto,
  QueryMealPlansDto,
  UpdateMealPlanDto,
  WeekBoardDto,
  WeekQueryDto,
} from './dto/index.js';
import { CopyResult, MealPlansService } from './meal-plans.service.js';
import { MealPlan } from './schemas/meal-plan.schema.js';

@ApiTags('meal-plans')
@Controller('meal-plans')
export class MealPlansController {
  constructor(private readonly mealPlansService: MealPlansService) {}

  @Post()
  @ApiOperation({
    summary: 'Crea la planificacion de una semana.',
    description:
      'La fecha recibida se normaliza al lunes de su semana. Si la planificacion ya existe ' +
      'se devuelve la existente, de modo que la operacion es idempotente.',
  })
  @ApiCreatedResponse({ type: MealPlan })
  async create(@Body() dto: CreateMealPlanDto): Promise<MealPlan> {
    return this.mealPlansService.create(dto);
  }

  @Get()
  @ApiOperation({ summary: 'Lista las planificaciones semanales.' })
  @ApiPaginatedResponse(MealPlan)
  async findAll(@Query() query: QueryMealPlansDto) {
    return this.mealPlansService.findAll(query);
  }

  // Debe declararse antes de ':id' para que "week" no se interprete como un id.
  @Get('week')
  @ApiOperation({
    summary: 'Tablero de una semana con sus siete dias y las comidas asignadas.',
    description:
      'Devuelve la semana completa aunque todavia no exista la planificacion, con ' +
      'mealPlanId en null. Es la vista que consume el tablero del frontend.',
  })
  @ApiOkResponse({ type: WeekBoardDto })
  async getWeek(@Query() query: WeekQueryDto): Promise<WeekBoardDto> {
    return this.mealPlansService.getWeekBoard(query.date);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Obtiene una planificacion por su identificador.' })
  @ApiOkResponse({ type: MealPlan })
  @ApiNotFoundResponse({ description: 'La planificacion no existe.' })
  async findOne(@Param('id', ParseObjectIdPipe) id: string): Promise<MealPlan> {
    return this.mealPlansService.findOne(id);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Actualiza el nombre o las observaciones de una planificacion.',
    description: 'Para mover las comidas a otra semana se usa la operacion de copia.',
  })
  @ApiOkResponse({ type: MealPlan })
  async update(
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() dto: UpdateMealPlanDto,
  ): Promise<MealPlan> {
    return this.mealPlansService.update(id, dto);
  }

  @Delete(':id')
  @ApiOperation({
    summary: 'Elimina una planificacion y, en cascada, sus comidas asignadas.',
  })
  @ApiOkResponse({ schema: { properties: { removedAssignments: { type: 'number' } } } })
  async remove(
    @Param('id', ParseObjectIdPipe) id: string,
  ): Promise<{ removedAssignments: number }> {
    return this.mealPlansService.remove(id);
  }

  @Post(':id/copy')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Copia las comidas de esta semana a otra.',
    description:
      'Conserva el dia de la semana y la hora de cada comida, recalculando el instante en ' +
      'la zona horaria de la aplicacion. Repetir la operacion no duplica comidas.',
  })
  @ApiOkResponse({
    schema: {
      properties: {
        targetMealPlanId: { type: 'string' },
        targetWeekStartDate: { type: 'string' },
        copied: { type: 'number' },
        skipped: { type: 'number' },
        removed: { type: 'number' },
      },
    },
  })
  async copy(
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() dto: CopyMealPlanDto,
  ): Promise<CopyResult> {
    return this.mealPlansService.copy(id, dto);
  }
}
