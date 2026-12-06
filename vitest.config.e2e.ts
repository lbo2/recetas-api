import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    /*
     * El setup aisla la base de datos antes de que la aplicacion lea su
     * configuracion. Las pruebas crean y borran datos: no pueden correr contra
     * la base real.
     */
    setupFiles: ['./test/setup-e2e.ts'],
    // Comparten una base: ejecutarlas en paralelo las haria pisarse.
    fileParallelism: false,
  },
});
