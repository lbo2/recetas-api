/**
 * Crea en la base los indices que declaran los esquemas.
 *
 * En produccion `autoIndex` esta desactivado, de modo que Mongoose no los crea
 * al arrancar. Esto no es una optimizacion que se pueda omitir: los indices
 * unicos son lo que impide ingredientes duplicados, comidas repetidas y tareas
 * generadas dos veces. Sin ellos, la aplicacion funciona pero pierde esas
 * garantias sin dar ningun error.
 *
 * Hay que ejecutarlo una vez por despliegue, despues de `npm run build`:
 *
 *   npm run indexes:sync
 *
 * Usa los esquemas reales de la aplicacion, no una copia, para que nunca se
 * desincronicen. Reconcilia: crea los que faltan y elimina los que ya no
 * declara ningun esquema, informando de ambos.
 */
import { NestFactory } from '@nestjs/core';
import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { AppModule } from '../app.module.js';

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });

  try {
    const connection = app.get<Connection>(getConnectionToken());
    console.log(`Base: ${connection.name}\n`);

    let created = 0;
    let dropped = 0;

    for (const name of [...new Set(connection.modelNames())].sort()) {
      const model = connection.model(name);

      const before = await model.collection
        .indexes()
        .catch(() => [] as { name?: string }[]);
      const removed = await model.syncIndexes();
      const after = await model.collection.indexes();

      const beforeNames = new Set(before.map((index) => index.name));
      const added = after
        .map((index) => index.name)
        .filter((indexName) => indexName && !beforeNames.has(indexName));

      created += added.length;
      dropped += removed.length;

      console.log(`${name} (${model.collection.name})`);
      for (const index of after) {
        const unique = index.unique === true ? '  [unico]' : '';
        const mark = index.name && added.includes(index.name) ? '+' : ' ';
        console.log(`  ${mark} ${String(index.name).padEnd(44)}${unique}`);
      }
      for (const indexName of removed) {
        console.log(`  - ${indexName}  (ya no lo declara ningun esquema)`);
      }
      console.log('');
    }

    console.log(`Listo: ${created} indices creados, ${dropped} eliminados.`);
  } finally {
    await app.close();
  }
}

try {
  await main();
} catch (error) {
  console.error(`\nError: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
