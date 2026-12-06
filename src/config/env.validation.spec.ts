// El esquema usa @Type de class-transformer, que necesita el polyfill de
// metadatos. En la aplicacion lo carga NestJS al arrancar; aqui no hay Nest.
import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { validateEnv } from './env.validation.js';

/** Minimo con el que la aplicacion arranca. */
const base = { MONGODB_URI: 'mongodb://localhost:27017/recetas' };

describe('validateEnv', () => {
  it('exige MONGODB_URI', () => {
    expect(() => validateEnv({})).toThrow(/Configuracion de entorno invalida/);
  });

  describe('FRONTEND_URL', () => {
    /*
     * La API construye con esta variable la vuelta del callback de Google. Un
     * valor sin esquema hace que `new URL()` lance, y eso ocurria dentro del
     * callback: el usuario autorizaba la aplicacion y recibia un 500. Se valida
     * al arrancar para que el fallo salga en el despliegue.
     */
    it('rechaza un valor sin esquema', () => {
      expect(() => validateEnv({ ...base, FRONTEND_URL: 'recetas.midominio.cl' })).toThrow(
        /Configuracion de entorno invalida/,
      );
    });

    it('acepta un dominio con https', () => {
      const env = validateEnv({ ...base, FRONTEND_URL: 'https://recetas.midominio.cl' });
      expect(env.FRONTEND_URL).toBe('https://recetas.midominio.cl');
    });

    // Sin TLD, pero es la URL de desarrollo: tiene que seguir valiendo.
    it('acepta localhost con puerto', () => {
      const env = validateEnv({ ...base, FRONTEND_URL: 'http://localhost:4200' });
      expect(env.FRONTEND_URL).toBe('http://localhost:4200');
    });

    it('vuelve al valor por defecto si queda vacia', () => {
      const env = validateEnv({ ...base, FRONTEND_URL: '' });
      expect(env.FRONTEND_URL).toBe('http://localhost:4200');
    });

    it('aceptaria cualquier texto antes de la correccion', () => {
      // Comprobacion de que la validacion es real y no un default silencioso.
      expect(() => validateEnv({ ...base, FRONTEND_URL: 'TU_DOMINIO' })).toThrow();
    });
  });
});
