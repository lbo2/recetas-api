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
import {
  CreateIngredientDto,
  IngredientViewDto,
  MergeIngredientsDto,
  QueryIngredientsDto,
  UpdateIngredientDto,
} from './dto/index.js';
import { IngredientsService, MergeResult } from './ingredients.service.js';
import { Ingredient } from './schemas/ingredient.schema.js';

@ApiTags('ingredients')
@Controller('ingredients')
export class IngredientsController {
  constructor(private readonly ingredientsService: IngredientsService) {}

  @Post()
  @ApiOperation({
    summary: 'Crea un ingrediente en el catalogo.',
    description:
      'El nombre se normaliza para comparar: "Cebolla" y "cebolla" son el mismo ingrediente. ' +
      'Si ya existe se devuelve 409 con el identificador del existente, para que el cliente ' +
      'pueda usarlo en lugar de insistir.',
  })
  @ApiCreatedResponse({ type: Ingredient })
  @ApiConflictResponse({ description: 'Ya existe un ingrediente con ese nombre.' })
  async create(@Body() dto: CreateIngredientDto): Promise<Ingredient> {
    return this.ingredientsService.create(dto);
  }

  @Get()
  @ApiOperation({
    summary: 'Lista el catalogo de ingredientes.',
    description:
      'La busqueda no distingue mayusculas ni acentos: "camote" encuentra "Zapallo Camoté". ' +
      'Cada ingrediente informa en cuantas recetas se usa.',
  })
  @ApiPaginatedResponse(IngredientViewDto)
  async findAll(@Query() query: QueryIngredientsDto) {
    return this.ingredientsService.findAll(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Obtiene un ingrediente con su cantidad de uso.' })
  @ApiOkResponse({ type: IngredientViewDto })
  @ApiNotFoundResponse({ description: 'El ingrediente no existe.' })
  async findOne(@Param('id', ParseObjectIdPipe) id: string): Promise<IngredientViewDto> {
    return this.ingredientsService.findOneWithUsage(id);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Actualiza un ingrediente.',
    description:
      'Renombrarlo se refleja en todas las recetas que lo usan. Si el nombre nuevo choca con ' +
      'otro ingrediente, se devuelve 409: para unirlos esta la operacion de fusion.',
  })
  @ApiOkResponse({ type: Ingredient })
  @ApiConflictResponse({ description: 'Otro ingrediente ya tiene ese nombre.' })
  async update(
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() dto: UpdateIngredientDto,
  ): Promise<Ingredient> {
    return this.ingredientsService.update(id, dto);
  }

  @Post(':id/merge')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Fusiona este ingrediente en otro.',
    description:
      'Las recetas que usan este ingrediente pasan a usar el de destino y este se elimina. ' +
      'Si una receta usaba los dos, las cantidades se suman cuando la unidad coincide.',
  })
  @ApiOkResponse({
    schema: {
      properties: {
        targetId: { type: 'string' },
        targetName: { type: 'string' },
        updatedRecipes: { type: 'number' },
      },
    },
  })
  async merge(
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() dto: MergeIngredientsDto,
  ): Promise<MergeResult> {
    return this.ingredientsService.merge(id, dto.targetId);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Elimina un ingrediente que no este en uso.',
    description:
      'Si alguna receta lo usa se devuelve 409. Para dejar de ofrecerlo sin perder las recetas ' +
      'que lo contienen, se desactiva con PATCH.',
  })
  @ApiNoContentResponse({ description: 'Ingrediente eliminado.' })
  @ApiConflictResponse({ description: 'El ingrediente se usa en alguna receta.' })
  async remove(@Param('id', ParseObjectIdPipe) id: string): Promise<void> {
    await this.ingredientsService.remove(id);
  }
}
