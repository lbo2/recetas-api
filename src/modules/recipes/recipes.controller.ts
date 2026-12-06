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
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ApiPaginatedResponse } from '../../common/dto/index.js';
import { ParseObjectIdPipe } from '../../common/pipes/parse-object-id.pipe.js';
import { CreateRecipeDto } from './dto/create-recipe.dto.js';
import { QueryRecipesDto } from './dto/query-recipes.dto.js';
import { RecipeViewDto } from './dto/recipe-view.dto.js';
import { UpdateRecipeDto } from './dto/update-recipe.dto.js';
import { RecipesService } from './recipes.service.js';

@ApiTags('recipes')
@Controller('recipes')
export class RecipesController {
  constructor(private readonly recipesService: RecipesService) {}

  @Post()
  @ApiOperation({ summary: 'Crea una receta con sus ingredientes y tareas previas.' })
  @ApiCreatedResponse({ type: RecipeViewDto })
  async create(@Body() dto: CreateRecipeDto): Promise<RecipeViewDto> {
    return this.recipesService.create(dto);
  }

  @Get()
  @ApiOperation({
    summary: 'Lista recetas con busqueda, filtros y paginacion.',
    description:
      'Por defecto devuelve solo las recetas activas, ordenadas por nombre. ' +
      'La busqueda es parcial y no distingue mayusculas.',
  })
  @ApiPaginatedResponse(RecipeViewDto)
  async findAll(@Query() query: QueryRecipesDto) {
    return this.recipesService.findAll(query);
  }

  @Get('tags')
  @ApiOperation({ summary: 'Etiquetas en uso, con la cantidad de recetas de cada una.' })
  @ApiOkResponse({ schema: { type: 'array', items: { type: 'object' } } })
  async listTags(): Promise<{ tag: string; count: number }[]> {
    return this.recipesService.listTags();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Obtiene una receta por su identificador.' })
  @ApiOkResponse({ type: RecipeViewDto })
  @ApiNotFoundResponse({ description: 'La receta no existe.' })
  async findOne(@Param('id', ParseObjectIdPipe) id: string): Promise<RecipeViewDto> {
    return this.recipesService.findOneView(id);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Actualiza una receta.',
    description:
      'Los arreglos que vengan en la solicitud (ingredientes, pasos, tareas previas) ' +
      'reemplazan por completo a los existentes.',
  })
  @ApiOkResponse({ type: RecipeViewDto })
  @ApiNotFoundResponse({ description: 'La receta no existe.' })
  async update(
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() dto: UpdateRecipeDto,
  ): Promise<RecipeViewDto> {
    return this.recipesService.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Elimina una receta.' })
  @ApiNoContentResponse({ description: 'Receta eliminada.' })
  @ApiNotFoundResponse({ description: 'La receta no existe.' })
  async remove(@Param('id', ParseObjectIdPipe) id: string): Promise<void> {
    await this.recipesService.remove(id);
  }
}
