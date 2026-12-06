import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { AppConfigService } from '../../../config/app-config.service.js';

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;

/**
 * Cifra y descifra los tokens de Google con AES-256-GCM.
 *
 * Se usa un modo autenticado a proposito: si alguien altera el texto cifrado en
 * la base de datos, el descifrado falla en lugar de devolver basura. Cada
 * operacion usa un vector de inicializacion nuevo, de modo que cifrar dos veces
 * el mismo token produce resultados distintos.
 *
 * Formato almacenado: `iv.authTag.ciphertext`, cada parte en base64url.
 */
@Injectable()
export class TokenCipherService {
  private readonly logger = new Logger(TokenCipherService.name);

  constructor(private readonly config: AppConfigService) {}

  /** `true` si hay una clave valida configurada. */
  get isConfigured(): boolean {
    try {
      this.key();
      return true;
    } catch {
      return false;
    }
  }

  private key(): Buffer {
    const raw = this.config.tokenEncryptionKey;

    if (!raw) {
      throw new InternalServerErrorException({
        message:
          'Falta TOKEN_ENCRYPTION_KEY. Generala con: ' +
          'node -e "console.log(require(\'node:crypto\').randomBytes(32).toString(\'hex\'))"',
        code: 'TOKEN_ENCRYPTION_KEY_MISSING',
      });
    }

    const key = Buffer.from(raw.trim(), 'hex');

    if (key.length !== KEY_BYTES) {
      throw new InternalServerErrorException({
        message:
          `TOKEN_ENCRYPTION_KEY debe tener ${KEY_BYTES} bytes en hexadecimal ` +
          `(${KEY_BYTES * 2} caracteres); tiene ${key.length}.`,
        code: 'TOKEN_ENCRYPTION_KEY_INVALID',
      });
    }

    return key;
  }

  encrypt(plainText: string): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.key(), iv);

    const ciphertext = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();

    return [
      iv.toString('base64url'),
      authTag.toString('base64url'),
      ciphertext.toString('base64url'),
    ].join('.');
  }

  decrypt(payload: string): string {
    const parts = payload.split('.');

    if (parts.length !== 3) {
      throw new InternalServerErrorException({
        message: 'El token guardado no tiene el formato esperado.',
        code: 'TOKEN_DECRYPT_FAILED',
      });
    }

    const [ivPart, authTagPart, ciphertextPart] = parts;
    const iv = Buffer.from(ivPart, 'base64url');
    const authTag = Buffer.from(authTagPart, 'base64url');

    if (iv.length !== IV_BYTES || authTag.length !== AUTH_TAG_BYTES) {
      throw new InternalServerErrorException({
        message: 'El token guardado no tiene el formato esperado.',
        code: 'TOKEN_DECRYPT_FAILED',
      });
    }

    try {
      const decipher = createDecipheriv(ALGORITHM, this.key(), iv);
      decipher.setAuthTag(authTag);

      return Buffer.concat([
        decipher.update(Buffer.from(ciphertextPart, 'base64url')),
        decipher.final(),
      ]).toString('utf8');
    } catch (error) {
      // No se registra el contenido: solo que no se pudo descifrar.
      this.logger.error(
        'No se pudo descifrar un token de Google. Si cambio TOKEN_ENCRYPTION_KEY, ' +
          'hay que volver a conectar la cuenta.',
      );
      throw new InternalServerErrorException({
        message:
          'No se pudo descifrar el token de Google guardado. Vuelve a conectar la cuenta.',
        code: 'TOKEN_DECRYPT_FAILED',
        cause: error instanceof Error ? error.message : undefined,
      });
    }
  }
}
