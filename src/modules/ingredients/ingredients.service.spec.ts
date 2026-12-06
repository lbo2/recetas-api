import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MeasurementUnit } from '../../common/enums/index.js';
import { Recipe } from '../recipes/schemas/recipe.schema.js';
import { IngredientsService } from './ingredients.service.js';
import { Ingredient } from './schemas/ingredient.schema.js';

const SOURCE_ID = new Types.ObjectId();
const TARGET_ID = new Types.ObjectId();

function exec<T>(value: T) {
  return { exec: vi.fn().mockResolvedValue(value) };
}

function duplicateKeyError(): Error & { code: number } {
  return Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
}

function ingredientDoc(overrides: Record<string, unknown> = {}) {
  const doc: Record<string, unknown> = {
    _id: new Types.ObjectId(),
    name: 'Cebolla',
    nameNormalized: 'cebolla',
    defaultUnit: MeasurementUnit.Unit,
    notes: null,
    isActive: true,
    ...overrides,
  };
  doc.save = vi.fn().mockResolvedValue(doc);
  doc.toObject = vi.fn().mockReturnValue({ ...doc });
  return doc;
}

/** Receta con lineas de ingrediente como objetos planos y `save()` espiado. */
function recipeDoc(ingredients: Record<string, unknown>[]) {
  const doc: Record<string, unknown> = {
    _id: new Types.ObjectId(),
    name: 'Receta de prueba',
    ingredients,
  };
  doc.save = vi.fn().mockResolvedValue(doc);
  doc.markModified = vi.fn();
  return doc;
}

describe('IngredientsService', () => {
  let service: IngredientsService;
  let ingredientModel: Record<string, ReturnType<typeof vi.fn>>;
  /** El modelo simulado expone funciones y, ademas, el nombre de su coleccion. */
  let recipeModel: Record<string, unknown>;

  beforeEach(async () => {
    ingredientModel = {
      create: vi.fn(),
      find: vi.fn(),
      findOne: vi.fn(),
      findOneAndUpdate: vi.fn(),
      deleteOne: vi.fn().mockReturnValue(exec({ deletedCount: 1 })),
      aggregate: vi.fn(),
    };
    recipeModel = {
      find: vi.fn().mockReturnValue(exec([])),
      countDocuments: vi.fn().mockReturnValue(exec(0)),
      collection: { name: 'recipes' },
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        IngredientsService,
        { provide: getModelToken(Ingredient.name), useValue: ingredientModel },
        { provide: getModelToken(Recipe.name), useValue: recipeModel },
      ],
    }).compile();

    service = moduleRef.get(IngredientsService);
  });

  describe('create', () => {
    it('guarda el nombre normalizado junto al escrito por el usuario', async () => {
      ingredientModel.create.mockResolvedValue(ingredientDoc());

      await service.create({ name: '  Zapallo  Camoté ' });

      expect(ingredientModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Zapallo  Camoté',
          nameNormalized: 'zapallo camote',
        }),
      );
    });

    it('devuelve 409 con el identificador del existente cuando ya hay uno igual', async () => {
      ingredientModel.create.mockRejectedValue(duplicateKeyError());
      const existing = ingredientDoc({ name: 'Zapallo camote' });
      ingredientModel.findOne.mockReturnValue(exec(existing));

      // El cliente puede usar el que ya existe en lugar de solo ver el fallo.
      await expect(service.create({ name: 'ZAPALLO CAMOTE' })).rejects.toMatchObject({
        response: {
          code: 'INGREDIENT_DUPLICATE',
          meta: { ingredientId: String(existing._id) },
        },
      });
    });
  });

  describe('findOrCreateByName', () => {
    it('usa el nombre normalizado como clave del upsert', async () => {
      ingredientModel.findOneAndUpdate.mockReturnValue(exec(ingredientDoc()));

      await service.findOrCreateByName('  CEBOLLA  ', MeasurementUnit.Unit);

      const [filter, update, options] = ingredientModel.findOneAndUpdate.mock.calls[0];
      expect(filter.nameNormalized).toBe('cebolla');
      expect(update.$setOnInsert).toMatchObject({
        name: 'CEBOLLA',
        defaultUnit: MeasurementUnit.Unit,
      });
      expect(options).toMatchObject({ upsert: true, returnDocument: 'after' });
    });

    it('rechaza un nombre vacio', async () => {
      await expect(service.findOrCreateByName('   ')).rejects.toThrow(BadRequestException);
    });
  });

  describe('update', () => {
    it('recalcula el nombre normalizado al renombrar', async () => {
      const doc = ingredientDoc();
      ingredientModel.findOne.mockReturnValueOnce(exec(doc)).mockReturnValueOnce(exec(null));

      await service.update(String(doc._id), { name: 'Cebollín' });

      expect(doc.name).toBe('Cebollín');
      expect(doc.nameNormalized).toBe('cebollin');
    });

    it('impide renombrar a un nombre que ya tiene otro ingrediente', async () => {
      const doc = ingredientDoc();
      const clash = ingredientDoc({ name: 'Cebollin', nameNormalized: 'cebollin' });
      ingredientModel.findOne.mockReturnValueOnce(exec(doc)).mockReturnValueOnce(exec(clash));

      await expect(service.update(String(doc._id), { name: 'cebollin' })).rejects.toThrow(
        ConflictException,
      );
    });

    it('no comprueba colisiones si el nombre no cambia de forma significativa', async () => {
      const doc = ingredientDoc();
      ingredientModel.findOne.mockReturnValue(exec(doc));

      // "  CEBOLLA " normaliza igual que "cebolla": no es un cambio real.
      await service.update(String(doc._id), { name: '  CEBOLLA ' });

      expect(doc.nameNormalized).toBe('cebolla');
      expect(ingredientModel.findOne).toHaveBeenCalledTimes(1);
    });
  });

  describe('remove', () => {
    it('impide eliminar un ingrediente usado en recetas', async () => {
      const doc = ingredientDoc();
      ingredientModel.findOne.mockReturnValue(exec(doc));
      (recipeModel.countDocuments as ReturnType<typeof vi.fn>).mockReturnValue(exec(2));

      await expect(service.remove(String(doc._id))).rejects.toMatchObject({
        response: { code: 'INGREDIENT_IN_USE' },
      });
      expect(ingredientModel.deleteOne).not.toHaveBeenCalled();
    });

    it('elimina el que no se usa', async () => {
      const doc = ingredientDoc();
      ingredientModel.findOne.mockReturnValue(exec(doc));
      (recipeModel.countDocuments as ReturnType<typeof vi.fn>).mockReturnValue(exec(0));

      await expect(service.remove(String(doc._id))).resolves.toBeUndefined();
      expect(ingredientModel.deleteOne).toHaveBeenCalled();
    });

    it('lanza 404 si no existe', async () => {
      ingredientModel.findOne.mockReturnValue(exec(null));

      await expect(service.remove(String(new Types.ObjectId()))).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('merge', () => {
    function setUpMerge(ingredients: Record<string, unknown>[]) {
      const source = ingredientDoc({ _id: SOURCE_ID, name: 'Cebollas' });
      const target = ingredientDoc({ _id: TARGET_ID, name: 'Cebolla' });

      ingredientModel.findOne
        .mockReturnValueOnce(exec(source))
        .mockReturnValueOnce(exec(target));

      const recipe = recipeDoc(ingredients);
      (recipeModel.find as ReturnType<typeof vi.fn>).mockReturnValue(exec([recipe]));

      return { recipe };
    }

    it('traslada las referencias al ingrediente de destino', async () => {
      const { recipe } = setUpMerge([
        { ingredientId: SOURCE_ID, quantity: 3, unit: MeasurementUnit.Unit, notes: null },
      ]);

      const result = await service.merge(String(SOURCE_ID), String(TARGET_ID));

      expect(result).toMatchObject({ targetName: 'Cebolla', updatedRecipes: 1 });
      const lines = recipe.ingredients as Record<string, unknown>[];
      expect(String(lines[0].ingredientId)).toBe(String(TARGET_ID));
    });

    it('suma las cantidades cuando la receta usaba los dos y la unidad coincide', async () => {
      // Regresion: esparcir el subdocumento de Mongoose rompia la deteccion de
      // lineas repetidas y las cantidades quedaban sin sumar.
      const { recipe } = setUpMerge([
        { ingredientId: SOURCE_ID, quantity: 3, unit: MeasurementUnit.Unit, notes: null },
        { ingredientId: TARGET_ID, quantity: 2, unit: MeasurementUnit.Unit, notes: null },
      ]);

      await service.merge(String(SOURCE_ID), String(TARGET_ID));

      const lines = recipe.ingredients as Record<string, unknown>[];
      expect(lines).toHaveLength(1);
      expect(lines[0].quantity).toBe(5);
    });

    it('conserva por separado las lineas de otra unidad', async () => {
      const { recipe } = setUpMerge([
        { ingredientId: SOURCE_ID, quantity: 3, unit: MeasurementUnit.Unit, notes: null },
        { ingredientId: TARGET_ID, quantity: 50, unit: MeasurementUnit.Gram, notes: null },
      ]);

      await service.merge(String(SOURCE_ID), String(TARGET_ID));

      const lines = recipe.ingredients as Record<string, unknown>[];
      // 3 unidades y 50 gramos no son sumables.
      expect(lines).toHaveLength(2);
      expect(lines.map((line) => line.unit)).toEqual([
        MeasurementUnit.Unit,
        MeasurementUnit.Gram,
      ]);
    });

    it('no inventa una cantidad cuando una de las lineas era "a gusto"', async () => {
      const { recipe } = setUpMerge([
        { ingredientId: SOURCE_ID, quantity: null, unit: MeasurementUnit.ToTaste, notes: null },
        { ingredientId: TARGET_ID, quantity: null, unit: MeasurementUnit.ToTaste, notes: null },
      ]);

      await service.merge(String(SOURCE_ID), String(TARGET_ID));

      const lines = recipe.ingredients as Record<string, unknown>[];
      expect(lines).toHaveLength(1);
      expect(lines[0].quantity).toBeNull();
    });

    it('rechaza fusionar un ingrediente consigo mismo', async () => {
      await expect(service.merge(String(SOURCE_ID), String(SOURCE_ID))).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('findMissing', () => {
    it('devuelve solo los identificadores que no existen', async () => {
      const existing = new Types.ObjectId();
      const missing = new Types.ObjectId();
      ingredientModel.find.mockReturnValue({
        select: vi.fn().mockReturnValue(exec([{ _id: existing }])),
      });

      await expect(
        service.findMissing([String(existing), String(missing)]),
      ).resolves.toEqual([String(missing)]);
    });

    it('no consulta nada con una lista vacia', async () => {
      await expect(service.findMissing([])).resolves.toEqual([]);
      expect(ingredientModel.find).not.toHaveBeenCalled();
    });
  });

  describe('findAll', () => {
    it('busca sobre el nombre normalizado, sin acentos ni mayusculas', async () => {
      ingredientModel.aggregate.mockReturnValue({
        collation: vi.fn().mockReturnValue(exec([{ items: [], total: [] }])),
      });

      await service.findAll(
        Object.assign(Object.create(Object.getPrototypeOf({})), {
          page: 1,
          limit: 20,
          skip: 0,
          order: 'asc',
          sortBy: 'name',
          search: 'CAMOTÉ',
        }) as never,
      );

      const [pipeline] = ingredientModel.aggregate.mock.calls[0];
      const pattern = pipeline[0].$match.nameNormalized as RegExp;
      expect('zapallo camote').toMatch(pattern);
    });
  });
});
