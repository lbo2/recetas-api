import { describe, expect, it } from 'vitest';
import { escapeRegExp, normalizeName } from './text.util.js';

describe('normalizeName', () => {
  it('iguala mayusculas y minusculas', () => {
    expect(normalizeName('Cebolla')).toBe(normalizeName('cebolla'));
    expect(normalizeName('CEBOLLA')).toBe('cebolla');
  });

  it('quita los acentos', () => {
    expect(normalizeName('Zapallo Camoté')).toBe('zapallo camote');
    expect(normalizeName('Piña')).toBe('pina');
    expect(normalizeName('Jamón serrano')).toBe('jamon serrano');
  });

  it('colapsa los espacios sobrantes', () => {
    expect(normalizeName('  harina   de  trigo ')).toBe('harina de trigo');
  });

  it('trata como iguales dos escrituras del mismo ingrediente', () => {
    // Es el caso que el indice unico tiene que bloquear.
    expect(normalizeName(' Zapallo  Camoté ')).toBe(normalizeName('zapallo camote'));
  });

  it('no confunde ingredientes distintos', () => {
    expect(normalizeName('cebolla')).not.toBe(normalizeName('cebollin'));
    expect(normalizeName('aceite de oliva')).not.toBe(normalizeName('aceite de maravilla'));
  });

  it('deja intacto un nombre ya normalizado', () => {
    expect(normalizeName('porotos granados')).toBe('porotos granados');
  });
});

describe('escapeRegExp', () => {
  it('escapa los metacaracteres', () => {
    const pattern = new RegExp(escapeRegExp('arroz (c/pollo)'), 'i');

    expect('Arroz (c/pollo)').toMatch(pattern);
    expect('Arroz cpollo').not.toMatch(pattern);
  });
});
