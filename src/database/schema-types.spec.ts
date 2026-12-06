import { describe, expect, it } from 'vitest';
import { MealAssignmentSchema } from '../modules/meal-assignments/schemas/meal-assignment.schema.js';
import { MealPlanSchema } from '../modules/meal-plans/schemas/meal-plan.schema.js';
import { PreparationTaskSchema } from '../modules/preparation-tasks/schemas/preparation-task.schema.js';
import { RecipeSchema } from '../modules/recipes/schemas/recipe.schema.js';

/**
 * Los campos de referencia tienen que declararse con `SchemaTypes.ObjectId`.
 *
 * `Types.ObjectId` es la clase BSON de tiempo de ejecucion: Mongoose no la
 * reconoce como tipo de esquema y cae a `Mixed`. Con `Mixed` deja de convertir
 * los strings, de modo que una consulta por un identificador en texto devuelve
 * cero resultados sin ningun error. Esta prueba existe porque ese fallo ya
 * ocurrio y es invisible desde fuera.
 */
describe('tipos de los campos de referencia', () => {
  const cases: [string, ReturnType<typeof Object>, string[]][] = [
    ['Recipe', RecipeSchema, ['ownerId']],
    ['MealPlan', MealPlanSchema, ['ownerId']],
    ['MealAssignment', MealAssignmentSchema, ['ownerId', 'mealPlanId', 'recipeId']],
    [
      'PreparationTask',
      PreparationTaskSchema,
      ['ownerId', 'mealAssignmentId', 'mealPlanId', 'recipeId', 'templateId'],
    ],
  ];

  for (const [name, schema, paths] of cases) {
    for (const path of paths) {
      it(`${name}.${path} es ObjectId y no Mixed`, () => {
        const instance = (schema as { path(p: string): { instance?: string } }).path(path)
          ?.instance;

        expect(instance).toBeDefined();
        expect(instance).not.toBe('Mixed');
        expect(String(instance).toLowerCase()).toBe('objectid');
      });
    }
  }
});
