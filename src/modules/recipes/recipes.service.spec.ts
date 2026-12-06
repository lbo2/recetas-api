import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_OWNER_ID } from '../../common/constants.js';
import { SortOrder } from '../../common/dto/index.js';
import { MeasurementUnit, RecipeCategory } from '../../common/enums/index.js';
import { IngredientsService } from '../ingredients/ingredients.service.js';
import { MealAssignment } from '../meal-assignments/schemas/meal-assignment.schema.js';
import { QueryRecipesDto } from './dto/query-recipes.dto.js';
import { RecipesService } from './recipes.service.js';
import { Recipe } from './schemas/recipe.schema.js';

/** Cadena de Mongoose simulada: `find().sort().skip().limit().collation().exec()`. */
function createQueryChain(result: unknown) {
  const chain = {
    sort: vi.fn().mockReturnThis(),
    skip: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    collation: vi.fn().mockReturnThis(),
    populate: vi.fn().mockReturnThis(),
    exec: vi.fn().mockResolvedValue(result),
  };
  return chain;
}

/** Receta minima tal como la devuelve Mongoose, para poder aplanarla. */
function recipeDoc(overrides: Record<string, unknown> = {}) {
  return {
    _id: new Types.ObjectId(),
    name: 'Porotos granados',
    category: RecipeCategory.Legumes,
    servings: 4,
    prepTimeMinutes: 30,
    cookTimeMinutes: 60,
    ingredients: [],
    instructions: [],
    tags: [],
    isActive: true,
    preparationTasks: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function buildQuery(overrides: Partial<QueryRecipesDto> = {}): QueryRecipesDto {
  return Object.assign(new QueryRecipesDto(), {
    page: 1,
    limit: 20,
    order: SortOrder.Asc,
    sortBy: 'name' as const,
    ...overrides,
  });
}

describe('RecipesService', () => {
  let service: RecipesService;
  let model: {
    create: ReturnType<typeof vi.fn>;
    find: ReturnType<typeof vi.fn>;
    countDocuments: ReturnType<typeof vi.fn>;
    findOne: ReturnType<typeof vi.fn>;
    findOneAndUpdate: ReturnType<typeof vi.fn>;
    deleteOne: ReturnType<typeof vi.fn>;
    aggregate: ReturnType<typeof vi.fn>;
  };
  let assignmentModel: { countDocuments: ReturnType<typeof vi.fn> };
  let ingredientsService: { findMissing: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    model = {
      create: vi.fn(),
      find: vi.fn(),
      countDocuments: vi.fn(),
      findOne: vi.fn(),
      findOneAndUpdate: vi.fn(),
      deleteOne: vi.fn(),
      aggregate: vi.fn(),
    };
    assignmentModel = { countDocuments: vi.fn() };
    // Por defecto todos los ingredientes referenciados existen.
    ingredientsService = { findMissing: vi.fn().mockResolvedValue([]) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        RecipesService,
        { provide: getModelToken(Recipe.name), useValue: model },
        { provide: getModelToken(MealAssignment.name), useValue: assignmentModel },
        { provide: IngredientsService, useValue: ingredientsService },
      ],
    }).compile();

    service = moduleRef.get(RecipesService);
  });

  describe('create', () => {
    it('asigna el dueno actual a la receta', async () => {
      const doc = recipeDoc({ name: 'Lentejas' });
      model.create.mockResolvedValue(doc);
      model.findOne.mockReturnValue(createQueryChain(doc));

      await service.create({
        name: 'Lentejas',
        category: RecipeCategory.Legumes,
        servings: 4,
        prepTimeMinutes: 15,
        cookTimeMinutes: 45,
        ingredients: [],
        instructions: [],
      });

      expect(model.create).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Lentejas',
          ownerId: new Types.ObjectId(DEFAULT_OWNER_ID),
        }),
      );
    });

    it('rechaza una receta que referencia un ingrediente inexistente', async () => {
      ingredientsService.findMissing.mockResolvedValue(['000000000000000000000999']);

      await expect(
        service.create({
          name: 'Lentejas',
          category: RecipeCategory.Legumes,
          servings: 4,
          prepTimeMinutes: 15,
          cookTimeMinutes: 45,
          ingredients: [
            { ingredientId: '000000000000000000000999', unit: MeasurementUnit.Gram, quantity: 400 },
          ],
          instructions: [],
        }),
      ).rejects.toThrow(BadRequestException);

      // La receta no se crea: quedaria con una linea sin nombre.
      expect(model.create).not.toHaveBeenCalled();
    });

    it('resuelve el nombre del ingrediente al devolver la receta', async () => {
      const ingredientId = new Types.ObjectId();
      const doc = recipeDoc({
        ingredients: [
          {
            ingredientId: { _id: ingredientId, name: 'Lentejas', defaultUnit: 'g' },
            quantity: 400,
            unit: MeasurementUnit.Gram,
            notes: null,
          },
        ],
      });
      model.create.mockResolvedValue(doc);
      model.findOne.mockReturnValue(createQueryChain(doc));

      const result = await service.create({
        name: 'Lentejas con chorizo',
        category: RecipeCategory.Legumes,
        servings: 4,
        prepTimeMinutes: 15,
        cookTimeMinutes: 45,
        ingredients: [
          { ingredientId: String(ingredientId), unit: MeasurementUnit.Gram, quantity: 400 },
        ],
        instructions: [],
      });

      expect(result.ingredients[0]).toMatchObject({
        ingredientId: String(ingredientId),
        name: 'Lentejas',
        quantity: 400,
      });
    });

    it('no oculta la linea si el ingrediente ya no existe', async () => {
      const doc = recipeDoc({
        ingredients: [
          { ingredientId: null, quantity: 400, unit: MeasurementUnit.Gram, notes: null },
        ],
      });
      model.create.mockResolvedValue(doc);
      model.findOne.mockReturnValue(createQueryChain(doc));

      const result = await service.create({
        name: 'Receta huerfana',
        category: RecipeCategory.Other,
        servings: 1,
        prepTimeMinutes: 1,
        cookTimeMinutes: 1,
        ingredients: [],
        instructions: [],
      });

      expect(result.ingredients[0].name).toBe('(ingrediente eliminado)');
    });
  });

  describe('findAll', () => {
    beforeEach(() => {
      model.find.mockReturnValue(createQueryChain([]));
      model.countDocuments.mockReturnValue({ exec: vi.fn().mockResolvedValue(0) });
    });

    it('lista solo las recetas activas del dueno cuando no se indica lo contrario', async () => {
      await service.findAll(buildQuery());

      expect(model.find).toHaveBeenCalledWith({
        ownerId: new Types.ObjectId(DEFAULT_OWNER_ID),
        isActive: true,
      });
    });

    it('permite listar las inactivas de forma explicita', async () => {
      await service.findAll(buildQuery({ isActive: false }));

      expect(model.find).toHaveBeenCalledWith(expect.objectContaining({ isActive: false }));
    });

    it('busca por coincidencia parcial en nombre, descripcion y etiquetas', async () => {
      await service.findAll(buildQuery({ search: 'poro' }));

      const filter = model.find.mock.calls[0][0];
      expect(filter.$or).toHaveLength(3);
      expect(filter.$or[0].name).toBeInstanceOf(RegExp);
      expect('Porotos granados').toMatch(filter.$or[0].name);
    });

    it('escapa los metacaracteres del termino buscado', async () => {
      await service.findAll(buildQuery({ search: 'arroz (c/pollo)' }));

      const filter = model.find.mock.calls[0][0];
      // Sin escapar, los parentesis crearian un grupo y la busqueda no seria literal.
      expect('Arroz (c/pollo)').toMatch(filter.$or[0].name);
      expect('Arroz cpollo').not.toMatch(filter.$or[0].name);
    });

    it('filtra las recetas que tienen tareas previas configuradas', async () => {
      await service.findAll(buildQuery({ hasPreparationTasks: true }));

      expect(model.find).toHaveBeenCalledWith(
        expect.objectContaining({ preparationTasks: { $exists: true, $not: { $size: 0 } } }),
      );
    });

    it('exige todas las etiquetas solicitadas', async () => {
      await service.findAll(buildQuery({ tags: ['chileno', 'verano'] }));

      expect(model.find).toHaveBeenCalledWith(
        expect.objectContaining({ tags: { $all: ['chileno', 'verano'] } }),
      );
    });

    it('ordena por tiempo total usando los dos campos de tiempo', async () => {
      const chain = createQueryChain([]);
      model.find.mockReturnValue(chain);

      await service.findAll(buildQuery({ sortBy: 'totalTime', order: SortOrder.Desc }));

      expect(chain.sort).toHaveBeenCalledWith({
        prepTimeMinutes: -1,
        cookTimeMinutes: -1,
        name: 1,
      });
    });

    it('calcula la paginacion a partir del total', async () => {
      model.find.mockReturnValue(createQueryChain([{ id: 'r1' }]));
      model.countDocuments.mockReturnValue({ exec: vi.fn().mockResolvedValue(45) });

      const result = await service.findAll(buildQuery({ page: 2, limit: 20 }));

      expect(result.meta).toEqual({
        total: 45,
        page: 2,
        limit: 20,
        totalPages: 3,
        hasNextPage: true,
      });
    });

    it('salta los elementos de las paginas anteriores', async () => {
      const chain = createQueryChain([]);
      model.find.mockReturnValue(chain);

      await service.findAll(buildQuery({ page: 3, limit: 15 }));

      expect(chain.skip).toHaveBeenCalledWith(30);
      expect(chain.limit).toHaveBeenCalledWith(15);
    });
  });

  describe('findOne', () => {
    it('devuelve el documento de la receta del dueno', async () => {
      const recipe = { id: 'r1' };
      model.findOne.mockReturnValue({ exec: vi.fn().mockResolvedValue(recipe) });

      await expect(service.findOne('6b149825a13ecead5f7c4c1b')).resolves.toBe(recipe);
    });

    it('lanza 404 con un codigo estable cuando no existe', async () => {
      model.findOne.mockReturnValue({ exec: vi.fn().mockResolvedValue(null) });

      await expect(service.findOne('6b149825a13ecead5f7c4c1b')).rejects.toThrow(NotFoundException);
      await expect(service.findOne('6b149825a13ecead5f7c4c1b')).rejects.toMatchObject({
        response: { code: 'RECIPE_NOT_FOUND' },
      });
    });
  });

  describe('remove', () => {
    const id = '6b149825a13ecead5f7c4c1b';

    function recipeExists(name = 'Porotos granados') {
      model.findOne.mockReturnValue({
        exec: vi.fn().mockResolvedValue({ _id: new Types.ObjectId(id), name }),
      });
    }

    it('lanza 404 cuando la receta no existe', async () => {
      model.findOne.mockReturnValue({ exec: vi.fn().mockResolvedValue(null) });

      await expect(service.remove(id)).rejects.toThrow(NotFoundException);
    });

    it('elimina la receta cuando no esta usada en ninguna comida', async () => {
      recipeExists();
      assignmentModel.countDocuments.mockReturnValue({ exec: vi.fn().mockResolvedValue(0) });
      model.deleteOne.mockReturnValue({ exec: vi.fn().mockResolvedValue({ deletedCount: 1 }) });

      await expect(service.remove(id)).resolves.toBeUndefined();
      expect(model.deleteOne).toHaveBeenCalled();
    });

    it('impide eliminar una receta que esta usada en la planificacion', async () => {
      recipeExists();
      assignmentModel.countDocuments.mockReturnValue({ exec: vi.fn().mockResolvedValue(3) });

      await expect(service.remove(id)).rejects.toThrow(ConflictException);
      // Borrarla dejaria comidas apuntando a una receta inexistente.
      expect(model.deleteOne).not.toHaveBeenCalled();
    });

    it('explica en el mensaje cuantas comidas la estan usando', async () => {
      recipeExists('Pollo al horno');
      assignmentModel.countDocuments.mockReturnValue({ exec: vi.fn().mockResolvedValue(1) });

      await expect(service.remove(id)).rejects.toMatchObject({
        response: {
          code: 'RECIPE_IN_USE',
          message: expect.stringContaining('1 comida planificada'),
        },
      });
    });
  });

  describe('listTags', () => {
    it('devuelve las etiquetas con su cantidad', async () => {
      model.aggregate.mockReturnValue({
        exec: vi.fn().mockResolvedValue([
          { _id: 'chileno', count: 3 },
          { _id: 'verano', count: 1 },
        ]),
      });

      await expect(service.listTags()).resolves.toEqual([
        { tag: 'chileno', count: 3 },
        { tag: 'verano', count: 1 },
      ]);
    });
  });
});
