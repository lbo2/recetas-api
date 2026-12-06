import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { QueryFilter } from 'mongoose';
import { DEFAULT_OWNER_ID } from '../../common/constants.js';
import { buildPaginatedResult, PaginatedResultDto, SortOrder } from '../../common/dto/index.js';
import { escapeRegExp } from '../../common/utils/text.util.js';
import { IngredientsService } from '../ingredients/ingredients.service.js';
import { MealAssignment } from '../meal-assignments/schemas/meal-assignment.schema.js';
import { CreateRecipeDto } from './dto/create-recipe.dto.js';
import { QueryRecipesDto } from './dto/query-recipes.dto.js';
import { RecipeIngredientViewDto, RecipeViewDto } from './dto/recipe-view.dto.js';
import { UpdateRecipeDto } from './dto/update-recipe.dto.js';
import { Recipe, RecipeDocument } from './schemas/recipe.schema.js';

/** Ingrediente del catalogo tal como lo deja `populate`. */
interface PopulatedIngredient {
  _id: Types.ObjectId;
  name?: string;
  defaultUnit?: string | null;
}

@Injectable()
export class RecipesService {
  constructor(
    @InjectModel(Recipe.name) private readonly recipeModel: Model<Recipe>,
    /**
     * Solo se usa para contar en cuantas comidas se esta usando la receta antes
     * de borrarla. Se inyecta el modelo y no el servicio de asignaciones porque
     * ese servicio ya depende de este y lo contrario seria un ciclo.
     */
    @InjectModel(MealAssignment.name)
    private readonly assignmentModel: Model<MealAssignment>,
    private readonly ingredientsService: IngredientsService,
  ) {}

  private get ownerId(): Types.ObjectId {
    return new Types.ObjectId(DEFAULT_OWNER_ID);
  }

  async create(dto: CreateRecipeDto): Promise<RecipeViewDto> {
    await this.assertIngredientsExist(dto.ingredients);

    // El DTO es un portador de datos sin metodos: esparcirlo es exactamente lo
    // que se quiere, pasar sus campos al documento.
    // oxlint-disable-next-line typescript/no-misused-spread
    const recipe = await this.recipeModel.create({ ...dto, ownerId: this.ownerId });

    return this.loadView(String(recipe._id));
  }

  async findAll(query: QueryRecipesDto): Promise<PaginatedResultDto<RecipeViewDto>> {
    const filter = this.buildFilter(query);
    const direction = query.order === SortOrder.Asc ? 1 : -1;

    const sort: Record<string, 1 | -1> =
      query.sortBy === 'totalTime'
        ? { prepTimeMinutes: direction, cookTimeMinutes: direction }
        : { [query.sortBy]: direction };

    // El nombre desempata para que la paginacion sea estable cuando el campo de
    // ordenamiento tiene valores repetidos.
    if (query.sortBy !== 'name') sort.name = 1;

    const [items, total] = await Promise.all([
      this.recipeModel
        .find(filter)
        .sort(sort)
        .skip(query.skip)
        .limit(query.limit)
        .collation({ locale: 'es', strength: 1 })
        .populate('ingredients.ingredientId', 'name defaultUnit')
        .exec(),
      this.recipeModel.countDocuments(filter).exec(),
    ]);

    return buildPaginatedResult(
      items.map((item) => this.toView(item)),
      total,
      query.page,
      query.limit,
    );
  }

  /** Receta con los nombres de sus ingredientes resueltos, para la API. */
  async findOneView(id: string): Promise<RecipeViewDto> {
    return this.loadView(id);
  }

  /**
   * Documento crudo, sin resolver los ingredientes. Lo usan los demas modulos
   * para validar que la receta existe antes de asignarla.
   */
  async findOne(id: string): Promise<RecipeDocument> {
    const recipe = await this.recipeModel.findOne({ _id: id, ownerId: this.ownerId }).exec();

    if (!recipe) {
      throw new NotFoundException({
        message: `No existe una receta con el identificador ${id}.`,
        code: 'RECIPE_NOT_FOUND',
      });
    }

    return recipe;
  }

  async update(id: string, dto: UpdateRecipeDto): Promise<RecipeViewDto> {
    if (dto.ingredients) await this.assertIngredientsExist(dto.ingredients);

    const recipe = await this.recipeModel
      .findOneAndUpdate({ _id: id, ownerId: this.ownerId }, { $set: dto }, {
        returnDocument: 'after',
        runValidators: true,
      })
      .exec();

    if (!recipe) {
      throw new NotFoundException({
        message: `No existe una receta con el identificador ${id}.`,
        code: 'RECIPE_NOT_FOUND',
      });
    }

    return this.loadView(String(recipe._id));
  }

  /**
   * Elimina una receta, siempre que no este usada en ninguna planificacion.
   *
   * Borrarla dejaria comidas apuntando a una receta inexistente y recordatorios
   * sin origen, de modo que se devuelve 409 y se sugiere desactivarla: una
   * receta inactiva desaparece de los listados y del selector, pero conserva el
   * historial de lo que ya se cocino.
   */
  async remove(id: string): Promise<void> {
    const recipe = await this.findOne(id);

    const usageCount = await this.assignmentModel
      .countDocuments({ ownerId: this.ownerId, recipeId: recipe._id })
      .exec();

    if (usageCount > 0) {
      throw new ConflictException({
        message:
          `"${recipe.name}" esta asignada en ${usageCount} ` +
          `${usageCount === 1 ? 'comida planificada' : 'comidas planificadas'}. ` +
          'Quita esas asignaciones o desactiva la receta en lugar de eliminarla.',
        code: 'RECIPE_IN_USE',
      });
    }

    await this.recipeModel.deleteOne({ _id: recipe._id, ownerId: this.ownerId }).exec();
  }

  /** En cuantas comidas planificadas se esta usando la receta. */
  async countUsage(id: string): Promise<number> {
    return this.assignmentModel
      .countDocuments({ ownerId: this.ownerId, recipeId: new Types.ObjectId(id) })
      .exec();
  }

  /** Etiquetas usadas por el dueno, con su cantidad de recetas. */
  async listTags(): Promise<{ tag: string; count: number }[]> {
    const result = await this.recipeModel
      .aggregate<{ _id: string; count: number }>([
        { $match: { ownerId: this.ownerId } },
        { $unwind: '$tags' },
        { $group: { _id: '$tags', count: { $sum: 1 } } },
        { $sort: { count: -1, _id: 1 } },
        { $limit: 100 },
      ])
      .exec();

    return result.map(({ _id, count }) => ({ tag: _id, count }));
  }

  /**
   * Comprueba que los ingredientes referenciados existan en el catalogo.
   *
   * Sin esta validacion una receta podria quedar apuntando a un ingrediente
   * inexistente y mostrarse con lineas sin nombre.
   */
  private async assertIngredientsExist(
    ingredients: { ingredientId: string }[] | undefined,
  ): Promise<void> {
    if (!ingredients?.length) return;

    const missing = await this.ingredientsService.findMissing(
      ingredients.map((item) => item.ingredientId),
    );

    if (missing.length > 0) {
      throw new BadRequestException({
        message:
          missing.length === 1
            ? `El ingrediente ${missing[0]} no existe en el catalogo.`
            : `Estos ingredientes no existen en el catalogo: ${missing.join(', ')}.`,
        code: 'INGREDIENT_NOT_FOUND',
      });
    }
  }

  private async loadView(id: string): Promise<RecipeViewDto> {
    const recipe = await this.recipeModel
      .findOne({ _id: id, ownerId: this.ownerId })
      .populate('ingredients.ingredientId', 'name defaultUnit')
      .exec();

    if (!recipe) {
      throw new NotFoundException({
        message: `No existe una receta con el identificador ${id}.`,
        code: 'RECIPE_NOT_FOUND',
      });
    }

    return this.toView(recipe);
  }

  /** Aplana la receta resolviendo el nombre de cada ingrediente. */
  private toView(recipe: RecipeDocument): RecipeViewDto {
    return {
      id: String(recipe._id),
      name: recipe.name,
      description: recipe.description ?? null,
      imageUrl: recipe.imageUrl ?? null,
      category: recipe.category,
      servings: recipe.servings,
      prepTimeMinutes: recipe.prepTimeMinutes,
      cookTimeMinutes: recipe.cookTimeMinutes,
      totalTimeMinutes: (recipe.prepTimeMinutes ?? 0) + (recipe.cookTimeMinutes ?? 0),
      ingredients: (recipe.ingredients ?? []).map((item) => this.toIngredientView(item)),
      instructions: recipe.instructions ?? [],
      tags: recipe.tags ?? [],
      notes: recipe.notes ?? null,
      isActive: recipe.isActive,
      preparationTasks: recipe.preparationTasks ?? [],
      createdAt: recipe.createdAt,
      updatedAt: recipe.updatedAt,
    };
  }

  private toIngredientView(item: {
    ingredientId: unknown;
    quantity?: number | null;
    unit: RecipeIngredientViewDto['unit'];
    notes?: string | null;
  }): RecipeIngredientViewDto {
    const populated = item.ingredientId as PopulatedIngredient;

    return {
      ingredientId: String(populated?._id ?? item.ingredientId),
      // Si el ingrediente se borro por fuera, al menos la linea no desaparece.
      name: populated?.name ?? '(ingrediente eliminado)',
      defaultUnit: (populated?.defaultUnit as RecipeIngredientViewDto['defaultUnit']) ?? null,
      quantity: item.quantity ?? null,
      unit: item.unit,
      notes: item.notes ?? null,
    };
  }

  private buildFilter(query: QueryRecipesDto): QueryFilter<Recipe> {
    const filter: QueryFilter<Recipe> = { ownerId: this.ownerId };

    // Sin indicacion explicita se listan solo las recetas activas.
    filter.isActive = query.isActive ?? true;

    if (query.category) filter.category = query.category;
    if (query.tags?.length) filter.tags = { $all: query.tags };

    if (query.hasPreparationTasks !== undefined) {
      filter.preparationTasks = query.hasPreparationTasks
        ? { $exists: true, $not: { $size: 0 } }
        : { $size: 0 };
    }

    if (query.search) {
      const pattern = new RegExp(escapeRegExp(query.search), 'i');
      filter.$or = [{ name: pattern }, { description: pattern }, { tags: pattern }];
    }

    return filter;
  }
}
