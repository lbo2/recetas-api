/** Estado de la conexion con una cuenta de Google. */
export enum ConnectionStatus {
  /** Nunca se conecto, o el usuario desconecto la cuenta. */
  Disconnected = 'disconnected',
  /** Conectada y operativa. */
  Connected = 'connected',
  /**
   * Google rechazo las credenciales guardadas (el usuario revoco el acceso o
   * el refresh token caduco). Requiere volver a autorizar.
   */
  NeedsReauth = 'needs_reauth',
}
