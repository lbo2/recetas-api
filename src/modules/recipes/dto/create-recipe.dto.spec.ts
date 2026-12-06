import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import type { ValidationError } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { MeasurementUnit, RecipeCategory } from '../../../common/enums/index.js';
import { CreateRecipeDto } from './create-recipe.dto.js';

/** Recoge los mensajes de todo el arbol: las validaciones anidadas viven en `children`. */
function collectMessages(errors: ValidationError[]): string[] {
  return errors.flatMap((error) => [
    ...Object.values(error.constraints ?? {}),
    ...collectMessages(error.children ?? []),
  ]);
}

function validate(payload: Record<string, unknown>) {
  const dto = plainToInstance(CreateRecipeDto, payload);
  const errors = validateSync(dto, { whitelist: true, forbidNonWhitelisted: true });
  return { dto, errors, messages: collectMessages(errors) };
}

/** Identificador valido de un ingrediente del catalogo. */
const INGREDIENT_ID = '6b149825a13ecead5f7c4c1a';

const base = {
  name: 'Porotos granados',
  category: RecipeCategory.Legumes,
  servings: 4,
  prepTimeMinutes: 30,
  cookTimeMinutes: 60,
  ingredients: [
    { ingredientId: INGREDIENT_ID, quantity: 500, unit: MeasurementUnit.Gram },
  ],
  instructions: ['Cocinar'],
};

describe('CreateRecipeDto', () => {
  it('acepta una receta completa', () => {
    expect(validate(base).errors).toHaveLength(0);
  });

  it('normaliza las etiquetas a minusculas y elimina las repetidas', () => {
    const { dto } = validate({ ...base, tags: [' Chileno ', 'chileno', 'VERANO', ''] });

    expect(dto.tags).toEqual(['chileno', 'verano']);
  });

  it('exige cantidad en los ingredientes salvo cuando la unidad es "a gusto"', () => {
    const sinCantidad = validate({
      ...base,
      ingredients: [{ ingredientId: INGREDIENT_ID, unit: MeasurementUnit.Gram }],
    });
    expect(sinCantidad.errors.length).toBeGreaterThan(0);

    const aGusto = validate({
      ...base,
      ingredients: [{ ingredientId: INGREDIENT_ID, unit: MeasurementUnit.ToTaste }],
    });
    expect(aGusto.errors).toHaveLength(0);
  });

  it('exige que el ingrediente venga referenciado por identificador', () => {
    // El nombre libre ya no vale: el catalogo es la unica fuente del nombre.
    const porNombre = validate({
      ...base,
      ingredients: [{ name: 'Porotos', quantity: 500, unit: MeasurementUnit.Gram }],
    });

    expect(porNombre.errors.length).toBeGreaterThan(0);
  });

  it('rechaza un identificador de ingrediente mal formado', () => {
    const { messages } = validate({
      ...base,
      ingredients: [{ ingredientId: 'no-es-un-id', unit: MeasurementUnit.Gram, quantity: 1 }],
    });

    expect(messages.join(' ')).toMatch(/ingredientId/);
  });

  it('rechaza una hora sugerida que no tenga el formato HH:mm', () => {
    const { messages } = validate({
      ...base,
      preparationTasks: [
        {
          name: 'Remojar',
          anticipationAmount: 1,
          anticipationUnit: 'days',
          suggestedTime: '8 pm',
          type: 'soak',
        },
      ],
    });

    expect(messages).toContain('suggestedTime debe tener el formato HH:mm.');
  });

  it('acepta una tarea previa con anticipacion en dias y hora sugerida', () => {
    const { errors } = validate({
      ...base,
      preparationTasks: [
        {
          name: 'Remojar los porotos',
          description: 'Cubrir con agua fria',
          anticipationAmount: 1,
          anticipationUnit: 'days',
          suggestedTime: '20:00',
          type: 'soak',
        },
      ],
    });

    expect(errors).toHaveLength(0);
  });

  it('rechaza porciones menores a una', () => {
    expect(validate({ ...base, servings: 0 }).errors.length).toBeGreaterThan(0);
  });

  it('rechaza propiedades desconocidas', () => {
    expect(validate({ ...base, inventado: true }).errors.length).toBeGreaterThan(0);
  });
});
