import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { PipelineStage, QueryFilter } from 'mongoose';
import { DEFAULT_OWNER_ID } from '../../common/constants.js';
import { buildPaginatedResult, PaginatedResultDto, SortOrder } from '../../common/dto/index.js';
import { MeasurementUnit } from '../../common/enums/index.js';
import { escapeRegExp, normalizeName } from '../../common/utils/text.util.js';
import { Recipe } from '../recipes/schemas/recipe.schema.js';
import {
  CreateIngredientDto,
  IngredientViewDto,
  QueryIngredientsDto,
  UpdateIngredientDto,
} from './dto/index.js';
import { Ingredient, IngredientDocument } from './schemas/ingredient.schema.js';

interface MongoDuplicateKeyError {
  code?: number;
}

const DUPLICATE_KEY = 11000;

export interface MergeResult {
  targetId: string;
  targetName: string;
  /** Recetas cuyas referencias se trasladaron. */
  updatedRecipes: number;
}

@Injectable()
export class IngredientsService {
  private readonly logger = new Logger(IngredientsService.name);

  constructor(
    @InjectModel(Ingredient.name) private readonly ingredientModel: Model<Ingredient>,
    /**
     * Las recetas se consultan para contar el uso de cada ingrediente, para
     * impedir borrar uno en uso y para trasladar referencias al fusionar. Se
     * inyecta el modelo y no el servicio de recetas porque ese servicio ya
     * depende de este.
     */
    @InjectModel(Recipe.name) private readonly recipeModel: Model<Recipe>,
  ) {}

  private get ownerId(): Types.ObjectId {
    return new Types.ObjectId(DEFAULT_OWNER_ID);
  }

  async create(dto: CreateIngredientDto): Promise<IngredientDocument> {
    const name = dto.name.trim();

    try {
      return await this.ingredientModel.create({
        ownerId: this.ownerId,
        name,
        nameNormalized: normalizeName(name),
        defaultUnit: dto.defaultUnit ?? null,
        notes: dto.notes ?? null,
        isActive: dto.isActive ?? true,
      });
    } catch (error) {
      if ((error as MongoDuplicateKeyError)?.code === DUPLICATE_KEY) {
        const existing = await this.findByName(name);

        throw new ConflictException({
          message: `Ya existe el ingrediente "${existing?.name ?? name}".`,
          code: 'INGREDIENT_DUPLICATE',
          // El cliente puede usar el existente en lugar de insistir.
          meta: existing ? { ingredientId: String(existing._id) } : undefined,
        });
      }
      throw error;
    }
  }

  /**
   * Devuelve el ingrediente con ese nombre o lo crea.
   *
   * Lo usa la migracion de recetas antiguas y cualquier flujo que trabaje con
   * nombres en lugar de identificadores. La busqueda es por nombre normalizado,
   * de modo que no crea un duplicado por una diferencia de acentos.
   */
  async findOrCreateByName(
    name: string,
    defaultUnit?: MeasurementUnit | null,
  ): Promise<IngredientDocument> {
    const clean = name.trim();
    const normalized = normalizeName(clean);

    if (normalized.length === 0) {
      throw new BadRequestException({
        message: 'El nombre del ingrediente no puede estar vacio.',
        code: 'INGREDIENT_NAME_REQUIRED',
      });
    }

    return this.ingredientModel
      .findOneAndUpdate(
        { ownerId: this.ownerId, nameNormalized: normalized },
        {
          $setOnInsert: {
            ownerId: this.ownerId,
            name: clean,
            nameNormalized: normalized,
            defaultUnit: defaultUnit ?? null,
            notes: null,
            isActive: true,
          },
        },
        { returnDocument: 'after', upsert: true },
      )
      .exec();
  }

  async findByName(name: string): Promise<IngredientDocument | null> {
    return this.ingredientModel
      .findOne({ ownerId: this.ownerId, nameNormalized: normalizeName(name) })
      .exec();
  }

  /** Listado con la cantidad de recetas que usa cada ingrediente. */
  async findAll(query: QueryIngredientsDto): Promise<PaginatedResultDto<IngredientViewDto>> {
    const direction = query.order === SortOrder.Asc ? 1 : -1;
    const sortField = query.sortBy === 'usageCount' ? 'usageCount' : query.sortBy;

    const sort: Record<string, 1 | -1> = { [sortField]: direction };
    // El nombre desempata para que la paginacion sea estable.
    if (sortField !== 'name') sort.name = 1;

    const pipeline: PipelineStage[] = [
      { $match: this.buildFilter(query) },
      {
        // Cuenta las recetas que referencian este ingrediente.
        $lookup: {
          from: this.recipeModel.collection.name,
          let: { ingredientId: '$_id' },
          pipeline: [
            {
              $match: {
                $expr: {
                  $in: ['$$ingredientId', { $ifNull: ['$ingredients.ingredientId', []] }],
                },
              },
            },
            { $count: 'total' },
          ],
          as: 'usage',
        },
      },
      {
        $addFields: {
          usageCount: { $ifNull: [{ $arrayElemAt: ['$usage.total', 0] }, 0] },
        },
      },
      ...(query.unused === true ? [{ $match: { usageCount: 0 } }] : []),
      ...(query.unused === false ? [{ $match: { usageCount: { $gt: 0 } } }] : []),
      {
        $facet: {
          items: [{ $sort: sort }, { $skip: query.skip }, { $limit: query.limit }],
          total: [{ $count: 'value' }],
        },
      },
    ];

    const [result] = await this.ingredientModel
      .aggregate<{
        items: (Ingredient & { _id: Types.ObjectId; usageCount: number })[];
        total: { value: number }[];
      }>(pipeline)
      .collation({ locale: 'es', strength: 1 })
      .exec();

    const items = (result?.items ?? []).map((item) => this.toView(item));
    const total = result?.total[0]?.value ?? 0;

    return buildPaginatedResult(items, total, query.page, query.limit);
  }

  async findOne(id: string): Promise<IngredientDocument> {
    const ingredient = await this.ingredientModel
      .findOne({ _id: id, ownerId: this.ownerId })
      .exec();

    if (!ingredient) {
      throw new NotFoundException({
        message: `No existe un ingrediente con el identificador ${id}.`,
        code: 'INGREDIENT_NOT_FOUND',
      });
    }

    return ingredient;
  }

  /** Ingrediente con su cantidad de uso, para la vista de detalle. */
  async findOneWithUsage(id: string): Promise<IngredientViewDto> {
    const ingredient = await this.findOne(id);
    const usageCount = await this.countUsage(ingredient._id);

    // `toObject()` ya devuelve un objeto plano.
    // oxlint-disable-next-line typescript/no-misused-spread
    return this.toView({ ...ingredient.toObject(), _id: ingredient._id, usageCount });
  }

  async update(id: string, dto: UpdateIngredientDto): Promise<IngredientDocument> {
    const ingredient = await this.findOne(id);

    if (dto.name !== undefined) {
      const name = dto.name.trim();
      const normalized = normalizeName(name);

      if (normalized !== ingredient.nameNormalized) {
        const clash = await this.ingredientModel
          .findOne({ ownerId: this.ownerId, nameNormalized: normalized, _id: { $ne: ingredient._id } })
          .exec();

        if (clash) {
          throw new ConflictException({
            message:
              `Ya existe el ingrediente "${clash.name}". Si son el mismo, usa la opcion de ` +
              'fusionar para trasladar las recetas.',
            code: 'INGREDIENT_DUPLICATE',
            meta: { ingredientId: String(clash._id) },
          });
        }
      }

      ingredient.name = name;
      ingredient.nameNormalized = normalized;
    }

    if (dto.defaultUnit !== undefined) ingredient.defaultUnit = dto.defaultUnit ?? null;
    if (dto.notes !== undefined) ingredient.notes = dto.notes ?? null;
    if (dto.isActive !== undefined) ingredient.isActive = dto.isActive;

    return ingredient.save();
  }

  /**
   * Elimina un ingrediente que no este en uso.
   *
   * Si alguna receta lo referencia, borrarlo dejaria esa receta con un
   * ingrediente inexistente, de modo que se devuelve 409 y se sugiere
   * desactivarlo: un ingrediente inactivo desaparece del autocompletado pero
   * las recetas que ya lo usan siguen mostrandolo.
   */
  async remove(id: string): Promise<void> {
    const ingredient = await this.findOne(id);
    const usageCount = await this.countUsage(ingredient._id);

    if (usageCount > 0) {
      throw new ConflictException({
        message:
          `"${ingredient.name}" se usa en ${usageCount} ` +
          `${usageCount === 1 ? 'receta' : 'recetas'}. ` +
          'Quitalo de esas recetas o desactivalo en lugar de eliminarlo.',
        code: 'INGREDIENT_IN_USE',
      });
    }

    await this.ingredientModel.deleteOne({ _id: ingredient._id, ownerId: this.ownerId }).exec();
  }

  /** Traslada las referencias de un ingrediente a otro y elimina el origen. */
  async merge(sourceId: string, targetId: string): Promise<MergeResult> {
    if (sourceId === targetId) {
      throw new BadRequestException({
        message: 'El ingrediente de origen y el de destino son el mismo.',
        code: 'INGREDIENT_MERGE_SAME',
      });
    }

    const [source, target] = await Promise.all([this.findOne(sourceId), this.findOne(targetId)]);

    /*
     * Si una receta usa los dos ingredientes, trasladar sin mas dejaria la
     * misma referencia repetida. Esas recetas se arreglan una por una: se
     * suman las cantidades cuando la unidad coincide y, si no, se conservan
     * las dos lineas con el ingrediente de destino.
     */
    const recipes = await this.recipeModel
      .find({ ownerId: this.ownerId, 'ingredients.ingredientId': source._id })
      .exec();

    for (const recipe of recipes) {
      const merged: Recipe['ingredients'] = [];

      for (const item of recipe.ingredients) {
        const isSource = String(item.ingredientId) === String(source._id);
        const ingredientId = isSource ? target._id : item.ingredientId;

        const existing = merged.find(
          (candidate) =>
            String(candidate.ingredientId) === String(ingredientId) &&
            candidate.unit === item.unit,
        );

        if (existing) {
          const left = existing.quantity ?? null;
          const right = item.quantity ?? null;

          // Si a alguna de las dos lineas no se le puso cantidad ("a gusto"),
          // sumar no significa nada: se conserva la que la tenga.
          existing.quantity = left === null || right === null ? (left ?? right) : left + right;
          continue;
        }

        /*
         * Se copian los campos uno a uno en lugar de esparcir `item`: las
         * lineas son subdocumentos de Mongoose, y esparcirlas copia sus
         * propiedades internas en vez de los campos, con lo que la busqueda de
         * coincidencias de arriba nunca encontraria nada y las cantidades no se
         * sumarian.
         */
        merged.push({
          ingredientId,
          quantity: item.quantity ?? null,
          unit: item.unit,
          notes: item.notes ?? null,
        });
      }

      recipe.ingredients = merged;
      recipe.markModified('ingredients');
      await recipe.save();
    }

    await this.ingredientModel.deleteOne({ _id: source._id, ownerId: this.ownerId }).exec();

    this.logger.log(
      `Ingrediente "${source.name}" fusionado en "${target.name}": ` +
        `${recipes.length} ${recipes.length === 1 ? 'receta actualizada' : 'recetas actualizadas'}`,
    );

    return {
      targetId: String(target._id),
      targetName: target.name,
      updatedRecipes: recipes.length,
    };
  }

  /** En cuantas recetas se usa el ingrediente. */
  async countUsage(ingredientId: Types.ObjectId | string): Promise<number> {
    return this.recipeModel
      .countDocuments({
        ownerId: this.ownerId,
        'ingredients.ingredientId': new Types.ObjectId(String(ingredientId)),
      })
      .exec();
  }

  /** Comprueba que todos los identificadores existan; devuelve los que no. */
  async findMissing(ids: (Types.ObjectId | string)[]): Promise<string[]> {
    const unique = [...new Set(ids.map((id) => String(id)))];
    if (unique.length === 0) return [];

    const found = await this.ingredientModel
      .find({ ownerId: this.ownerId, _id: { $in: unique } })
      .select('_id')
      .exec();

    const foundIds = new Set(found.map((item) => String(item._id)));
    return unique.filter((id) => !foundIds.has(id));
  }

  private buildFilter(query: QueryIngredientsDto): QueryFilter<Ingredient> {
    const filter: QueryFilter<Ingredient> = { ownerId: this.ownerId };

    filter.isActive = query.isActive ?? true;
    if (query.defaultUnit) filter.defaultUnit = query.defaultUnit;

    if (query.search) {
      // Se busca sobre el nombre normalizado: asi "camote" encuentra "Camoté".
      filter.nameNormalized = new RegExp(escapeRegExp(normalizeName(query.search)), 'i');
    }

    return filter;
  }

  private toView(
    item: Partial<Ingredient> & { _id: Types.ObjectId; usageCount?: number },
  ): IngredientViewDto {
    return {
      id: String(item._id),
      name: item.name ?? '',
      defaultUnit: item.defaultUnit ?? null,
      notes: item.notes ?? null,
      isActive: item.isActive ?? true,
      usageCount: item.usageCount ?? 0,
      createdAt: item.createdAt ?? new Date(),
      updatedAt: item.updatedAt ?? new Date(),
    };
  }
}
