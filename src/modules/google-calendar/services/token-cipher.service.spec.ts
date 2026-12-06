import { InternalServerErrorException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AppConfigService } from '../../../config/app-config.service.js';
import { TokenCipherService } from './token-cipher.service.js';

function cipherWith(key: string | undefined): TokenCipherService {
  return new TokenCipherService({ tokenEncryptionKey: key } as AppConfigService);
}

const VALID_KEY = randomBytes(32).toString('hex');

describe('TokenCipherService', () => {
  it('descifra lo que cifro', () => {
    const cipher = cipherWith(VALID_KEY);
    const token = 'ya29.a0AfH6SMB-token-de-ejemplo';

    expect(cipher.decrypt(cipher.encrypt(token))).toBe(token);
  });

  it('produce textos cifrados distintos para el mismo token', () => {
    const cipher = cipherWith(VALID_KEY);

    // Cada operacion usa un vector de inicializacion nuevo: dos tokens iguales
    // no se delatan por tener el mismo texto cifrado.
    expect(cipher.encrypt('mismo-token')).not.toBe(cipher.encrypt('mismo-token'));
  });

  it('no deja el token en claro dentro del resultado', () => {
    const cipher = cipherWith(VALID_KEY);

    expect(cipher.encrypt('token-secreto')).not.toContain('token-secreto');
  });

  it('rechaza un texto cifrado alterado', () => {
    const cipher = cipherWith(VALID_KEY);
    const [iv, authTag, payload] = cipher.encrypt('token').split('.');

    // Se invierte un byte del contenido. Se opera sobre los bytes y no sobre el
    // texto en base64url porque cambiar un caracter puede decodificar a los
    // mismos bytes y la prueba no comprobaria nada.
    const bytes = Buffer.from(payload, 'base64url');
    bytes[0] ^= 0xff;

    const tampered = [iv, authTag, bytes.toString('base64url')].join('.');

    // La etiqueta de autenticacion de GCM ya no cuadra: el descifrado falla en
    // lugar de devolver basura.
    expect(() => cipher.decrypt(tampered)).toThrow(InternalServerErrorException);
  });

  it('rechaza un texto cifrado con la etiqueta de autenticacion alterada', () => {
    const cipher = cipherWith(VALID_KEY);
    const [iv, authTag, payload] = cipher.encrypt('token').split('.');

    const tag = Buffer.from(authTag, 'base64url');
    tag[0] ^= 0xff;

    expect(() => cipher.decrypt([iv, tag.toString('base64url'), payload].join('.'))).toThrow(
      InternalServerErrorException,
    );
  });

  it('rechaza un texto cifrado de otra clave', () => {
    const encrypted = cipherWith(VALID_KEY).encrypt('token');
    const otherCipher = cipherWith(randomBytes(32).toString('hex'));

    expect(() => otherCipher.decrypt(encrypted)).toThrow(InternalServerErrorException);
  });

  it('rechaza un formato que no tenga las tres partes', () => {
    const cipher = cipherWith(VALID_KEY);

    expect(() => cipher.decrypt('solo-una-parte')).toThrow(InternalServerErrorException);
    expect(() => cipher.decrypt('dos.partes')).toThrow(InternalServerErrorException);
  });

  it('exige una clave configurada', () => {
    const cipher = cipherWith(undefined);

    expect(cipher.isConfigured).toBe(false);
    expect(() => cipher.encrypt('token')).toThrow(InternalServerErrorException);
  });

  it('exige una clave de 32 bytes', () => {
    const corta = cipherWith(randomBytes(16).toString('hex'));

    expect(corta.isConfigured).toBe(false);
    expect(() => corta.encrypt('token')).toThrow(/32 bytes/);
  });

  it('reconoce una clave valida', () => {
    expect(cipherWith(VALID_KEY).isConfigured).toBe(true);
  });
});
