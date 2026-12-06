import { plainToInstance } from 'class-transformer';
import { describe, expect, it } from 'vitest';
import { QueryIngredientsDto } from '../../modules/ingredients/dto/query-ingredients.dto.js';
import { QueryPreparationTasksDto } from '../../modules/preparation-tasks/dto/query-preparation-tasks.dto.js';
import { QueryRecipesDto } from '../../modules/recipes/dto/query-recipes.dto.js';

/**
 * Las consultas llegan como texto en la URL. Estas transformaciones son las que
 * convierten ese texto en los tipos que esperan los servicios, y un descuido
 * aqui se traduce en filtros que no filtran.
 */
describe('transformaciones de las consultas', () => {
  describe('booleanos', () => {
    it('acepta las formas habituales de verdadero', () => {
      for (const value of ['true', '1', 'si', 'yes', 'TRUE']) {
        const dto = plainToInstance(QueryRecipesDto, { isActive: value });
        expect(dto.isActive, `para "${value}"`).toBe(true);
      }
    });

    it('trata cualquier otro texto como falso', () => {
      for (const value of ['false', '0', 'no', 'off']) {
        const dto = plainToInstance(QueryRecipesDto, { isActive: value });
        expect(dto.isActive, `para "${value}"`).toBe(false);
      }
    });

    it('deja el filtro sin aplicar cuando no viene', () => {
      // Es lo que permite distinguir "no filtrar" de "filtrar por false".
      expect(plainToInstance(QueryRecipesDto, {}).isActive).toBeUndefined();
      expect(plainToInstance(QueryRecipesDto, { isActive: '' }).isActive).toBeUndefined();
    });

    it('descarta un valor que no es texto ni booleano', () => {
      // Un cliente puede enviar ?isActive[a]=1, que llega como objeto.
      const dto = plainToInstance(QueryRecipesDto, { isActive: { a: '1' } });

      expect(dto.isActive).toBe(false);
    });
  });

  describe('listas separadas por coma', () => {
    it('divide y normaliza las etiquetas', () => {
      const dto = plainToInstance(QueryRecipesDto, { tags: ' Chileno , VERANO ,, ' });

      expect(dto.tags).toEqual(['chileno', 'verano']);
    });

    it('acepta tambien un arreglo repetido en la URL', () => {
      const dto = plainToInstance(QueryRecipesDto, { tags: ['Chileno', 'verano'] });

      expect(dto.tags).toEqual(['chileno', 'verano']);
    });

    it('divide los estados de las tareas sin cambiarles las mayusculas', () => {
      const dto = plainToInstance(QueryPreparationTasksDto, {
        status: 'pending,completed',
      });

      // Los estados son identificadores, no texto del usuario.
      expect(dto.status).toEqual(['pending', 'completed']);
    });

    it('deja la lista sin aplicar cuando viene vacia', () => {
      expect(plainToInstance(QueryRecipesDto, { tags: '' }).tags).toBeUndefined();
      expect(plainToInstance(QueryPreparationTasksDto, { status: '' }).status).toBeUndefined();
    });
  });

  describe('valores por defecto', () => {
    it('las recetas se ordenan por nombre y de forma ascendente', () => {
      const dto = plainToInstance(QueryRecipesDto, {}, { exposeDefaultValues: true });

      expect(dto.sortBy).toBe('name');
      expect(dto.order).toBe('asc');
      expect(dto.page).toBe(1);
      expect(dto.limit).toBe(20);
    });

    it('los ingredientes tambien', () => {
      const dto = plainToInstance(QueryIngredientsDto, {}, { exposeDefaultValues: true });

      expect(dto.sortBy).toBe('name');
      expect(dto.order).toBe('asc');
    });

    it('la pagina solicitada se traduce a cuantos elementos saltar', () => {
      const dto = plainToInstance(QueryRecipesDto, { page: '3', limit: '15' });

      expect(dto.skip).toBe(30);
    });
  });
});
