#!/usr/bin/env node
/**
 * Copia los datos de una base MongoDB a otra.
 *
 * Esta pensado para llevar el contenido de la base local de desarrollo a la
 * base real (por ejemplo la hospedada en Hostinger) sin perder nada:
 *
 *   - Nunca borra documentos del destino. Cada documento se escribe con
 *     `replaceOne` + `upsert` usando su `_id`, de modo que volver a ejecutar el
 *     script deja el mismo resultado (es idempotente) y se puede reintentar sin
 *     duplicar datos.
 *   - Replica los indices de cada coleccion, para que las consultas en el
 *     destino tengan el mismo plan que en el origen.
 *   - Se niega a correr si el origen y el destino son la misma base.
 *
 * Uso:
 *   node --env-file=.env scripts/migrate-data.mjs --target "mongodb+srv://..."
 *   node --env-file=.env scripts/migrate-data.mjs --dry-run
 *
 * Variables de entorno reconocidas:
 *   SOURCE_MONGODB_URI  origen (por defecto MONGODB_URI, o la base local)
 *   TARGET_MONGODB_URI  destino
 *
 * Opciones:
 *   --source <uri>   origen explicito
 *   --target <uri>   destino explicito
 *   --only a,b       limita la copia a esas colecciones
 *   --dry-run        solo informa lo que haria, sin escribir
 */

import mongoose from 'mongoose';

const { MongoClient } = mongoose.mongo;

const BATCH_SIZE = 500;

function parseArgs(argv) {
  const options = { dryRun: false, only: null, source: null, target: null };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--source') options.source = argv[++i];
    else if (arg === '--target') options.target = argv[++i];
    else if (arg === '--only') options.only = argv[++i]?.split(',').map((name) => name.trim());
    else if (arg.startsWith('--source=')) options.source = arg.slice('--source='.length);
    else if (arg.startsWith('--target=')) options.target = arg.slice('--target='.length);
    else if (arg.startsWith('--only=')) {
      options.only = arg.slice('--only='.length).split(',').map((name) => name.trim());
    } else {
      throw new Error(`Opcion no reconocida: ${arg}`);
    }
  }

  return options;
}

/** Oculta las credenciales para poder registrar la URI sin filtrar la clave. */
function redactUri(uri) {
  return uri.replace(/\/\/([^:/@]+):([^@]+)@/, '//$1:***@');
}

/** Nombre de la base que trae la URI; si no la trae, hay que indicarla. */
function databaseNameOf(uri) {
  const withoutQuery = uri.split('?')[0];
  const afterHost = withoutQuery.replace(/^mongodb(\+srv)?:\/\//, '');
  const slash = afterHost.indexOf('/');
  const name = slash === -1 ? '' : afterHost.slice(slash + 1);
  return name || null;
}

async function connect(uri, label) {
  const client = new MongoClient(uri, {
    serverSelectionTimeoutMS: 15_000,
    connectTimeoutMS: 15_000,
  });

  try {
    await client.connect();
  } catch (error) {
    await client.close().catch(() => undefined);
    throw new Error(
      `No se pudo conectar al ${label} (${redactUri(uri)}): ${error.message}\n` +
        'Revisa las credenciales, que la base acepte conexiones desde esta IP y, si el ' +
        'servidor exige TLS, que la URI lo incluya.',
    );
  }

  const dbName = databaseNameOf(uri);
  if (!dbName) {
    await client.close();
    throw new Error(
      `La URI del ${label} no indica el nombre de la base. Agregalo al final: ` +
        'mongodb+srv://usuario:clave@host/NOMBRE_BASE',
    );
  }

  return { client, db: client.db(dbName), dbName };
}

async function copyIndexes(sourceCollection, targetCollection, dryRun) {
  const indexes = await sourceCollection.indexes();
  const copied = [];

  for (const index of indexes) {
    // El indice de _id lo crea MongoDB solo.
    if (index.name === '_id_') continue;

    const { key, name, v, ns, background, ...options } = index;
    copied.push(name);

    if (dryRun) continue;

    try {
      await targetCollection.createIndex(key, { name, ...options });
    } catch (error) {
      // Un indice ya existente con la misma definicion no es un problema.
      if (error.codeName !== 'IndexOptionsConflict' && error.code !== 85 && error.code !== 86) {
        throw error;
      }
      console.warn(`    ! el indice "${name}" ya existe con otra definicion, se conserva`);
    }
  }

  return copied;
}

async function copyCollection(sourceDb, targetDb, name, dryRun) {
  const source = sourceDb.collection(name);
  const target = targetDb.collection(name);

  const sourceCount = await source.countDocuments();
  const targetBefore = await target.countDocuments();

  let upserted = 0;
  let replaced = 0;

  if (!dryRun && sourceCount > 0) {
    const cursor = source.find({});
    let batch = [];

    const flush = async () => {
      if (batch.length === 0) return;
      const result = await target.bulkWrite(batch, { ordered: false });
      upserted += result.upsertedCount;
      replaced += result.modifiedCount;
      batch = [];
    };

    for await (const document of cursor) {
      batch.push({
        replaceOne: { filter: { _id: document._id }, replacement: document, upsert: true },
      });
      if (batch.length >= BATCH_SIZE) await flush();
    }

    await flush();
  }

  const indexes = await copyIndexes(source, target, dryRun);
  const targetAfter = dryRun ? targetBefore : await target.countDocuments();

  return { name, sourceCount, targetBefore, targetAfter, upserted, replaced, indexes };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));

  const sourceUri =
    options.source ??
    process.env.SOURCE_MONGODB_URI ??
    process.env.MONGODB_URI ??
    'mongodb://localhost:27017/recetas';

  const targetUri = options.target ?? process.env.TARGET_MONGODB_URI;

  if (!targetUri) {
    throw new Error(
      'Falta el destino. Indicalo con --target "mongodb+srv://..." o definiendo ' +
        'TARGET_MONGODB_URI en el archivo .env.',
    );
  }

  console.log(`Origen : ${redactUri(sourceUri)}`);
  console.log(`Destino: ${redactUri(targetUri)}`);
  if (options.dryRun) console.log('Modo   : simulacion, no se escribe nada\n');
  else console.log('');

  const source = await connect(sourceUri, 'origen');
  let target;

  try {
    target = await connect(targetUri, 'destino');

    const sameServer =
      source.client.options.hosts.map(String).join(',') ===
      target.client.options.hosts.map(String).join(',');

    if (sameServer && source.dbName === target.dbName) {
      throw new Error('El origen y el destino son la misma base. No hay nada que copiar.');
    }

    const existing = await source.db.listCollections().toArray();
    const names = existing
      .filter((collection) => collection.type !== 'view')
      .map((collection) => collection.name)
      .filter((name) => !name.startsWith('system.'))
      .filter((name) => !options.only || options.only.includes(name))
      .sort();

    if (names.length === 0) {
      console.log('El origen no tiene colecciones que copiar.');
      return;
    }

    const results = [];
    for (const name of names) {
      process.stdout.write(`  ${name} ... `);
      const result = await copyCollection(source.db, target.db, name, options.dryRun);
      results.push(result);
      console.log(
        options.dryRun
          ? `${result.sourceCount} documentos por copiar (destino tiene ${result.targetBefore})`
          : `${result.upserted} nuevos, ${result.replaced} actualizados, ` +
              `destino queda con ${result.targetAfter}`,
      );
      if (result.indexes.length > 0) {
        console.log(`    indices: ${result.indexes.join(', ')}`);
      }
    }

    console.log('\nResumen');
    console.log('-------');
    for (const result of results) {
      const ok = options.dryRun || result.targetAfter >= result.sourceCount;
      console.log(
        `  ${ok ? 'OK' : '!!'}  ${result.name.padEnd(20)} ` +
          `origen ${String(result.sourceCount).padStart(5)}  ` +
          `destino ${String(result.targetAfter).padStart(5)}`,
      );
    }

    if (!options.dryRun) {
      console.log(
        '\nListo. Para que la API use la base de destino, cambia MONGODB_URI en el .env ' +
          'y reinicia recetas-api.',
      );
    }
  } finally {
    await source.client.close().catch(() => undefined);
    await target?.client.close().catch(() => undefined);
  }
}

try {
  await main();
} catch (error) {
  console.error(`\nError: ${error.message}`);
  process.exitCode = 1;
}
