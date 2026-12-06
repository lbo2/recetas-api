/**
 * Identificador del unico usuario mientras el sistema no tiene autenticacion.
 * Todas las entidades guardan `ownerId`, de modo que al incorporar login solo
 * hay que reemplazar este valor por el del usuario autenticado, sin migrar el
 * modelo de datos ni los indices.
 */
export const DEFAULT_OWNER_ID = '000000000000000000000001';

/** Prefijo de los identificadores externos que se envian a Google Calendar. */
export const SYNC_SOURCE = 'recetas-app';
