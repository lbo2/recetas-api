/**
 * Base de datos aislada para las pruebas de extremo a extremo.
 *
 * Estas pruebas crean y borran datos, de modo que no pueden correr contra la
 * base real. Se fija `MONGODB_URI` antes de que la aplicacion lea su
 * configuracion: `@nestjs/config` no sobreescribe lo que ya esta en el entorno,
 * asi que esto manda sobre el `.env`.
 *
 * Por defecto se usa el MongoDB local de `docker compose`. Con `E2E_MONGODB_URI`
 * se puede apuntar a otro servidor, siempre a una base dedicada.
 */
export const E2E_MONGODB_URI =
  process.env.E2E_MONGODB_URI ?? 'mongodb://localhost:27017/recetas_e2e';

process.env.MONGODB_URI = E2E_MONGODB_URI;

// Las pruebas no deben hablar con Google ni depender de credenciales reales.
process.env.GOOGLE_CLIENT_ID = '';
process.env.GOOGLE_CLIENT_SECRET = '';
process.env.GOOGLE_REDIRECT_URI = '';
process.env.GOOGLE_SYNC_AUTO = 'false';
