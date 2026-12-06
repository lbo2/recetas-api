/** Estado de sincronizacion de una entidad con Google Calendar. */
export enum SyncStatus {
  /** Nunca se intento sincronizar (sin conexion o sync desactivado). */
  NotSynced = 'not_synced',
  /** Hay cambios locales pendientes de enviar. */
  Pending = 'pending',
  /** El evento remoto esta al dia. */
  Synced = 'synced',
  /** El ultimo intento fallo; ver syncError. */
  Error = 'error',
}
