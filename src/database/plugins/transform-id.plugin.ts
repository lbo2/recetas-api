import { Schema } from 'mongoose';

/**
 * Normaliza la serializacion de todos los documentos: expone `id` en lugar de
 * `_id`, oculta `__v` y mantiene fuera los campos marcados como privados en el
 * esquema (por ejemplo los tokens cifrados de Google).
 */
export function transformIdPlugin(schema: Schema): void {
  const transform = (_doc: unknown, ret: Record<string, unknown>): Record<string, unknown> => {
    const id = ret._id;
    if (id !== undefined && ret.id === undefined) {
      // `_id` es un ObjectId; se convierte por su propio toString, no por el
      // de Object, que daria "[object Object]".
      ret.id = typeof id === 'string' ? id : (id as { toString(): string }).toString();
    }
    delete ret._id;
    delete ret.__v;
    return ret;
  };

  schema.set('toJSON', { virtuals: true, versionKey: false, transform });
  schema.set('toObject', { virtuals: true, versionKey: false, transform });
}
