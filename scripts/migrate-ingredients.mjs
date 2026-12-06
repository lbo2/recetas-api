#!/usr/bin/env node
/**
 * Convierte los ingredientes de las recetas al catalogo de ingredientes.
 *
 * Antes cada receta guardaba sus ingredientes como texto libre
 * (`{ name, quantity, unit, notes }`). Ahora referencian la coleccion
 * `ingredients` (`{ ingredientId, quantity, unit, notes }`).
 *
 * El script:
 *
 *   1. Recoge los nombres distintos de todas las recetas, normalizados sin
 *      acentos ni mayusculas, de modo que "Cebolla" y "cebolla" terminan en un
 *      solo ingrediente.
 *   2. Crea el catalogo, deduciendo la unidad habitual de cada ingrediente a
 *      partir de la mas usada en las recetas.
 *   3. Reescribe cada receta apuntando al catalogo.
 *
 * Es idempotente: las lineas que ya tienen `ingredientId` se dejan intactas, de
 * modo que volver a ejecutarlo no duplica nada.
 *
 * Uso:
 *   node --env-file=.env scripts/migrate-ingredients.mjs --dry-run
 *   node --env-file=.env scripts/migrate-ingredients.mjs
 */

import mongoose from 'mongoose';

const OWNER_ID = new mongoose.Types.ObjectId('000000000000000000000001');

function normalizeName(value) {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const dryRun = process.argv.includes('--dry-run');

function redactUri(uri) {
  return uri.replace(/\/\/([^:/@]+):([^@]+)@/, '//$1:***@');
}

async function main() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('Falta MONGODB_URI.');

  console.log(`Base   : ${redactUri(uri)}`);
  console.log(dryRun ? 'Modo   : simulacion, no se escribe nada\n' : '');

  await mongoose.connect(uri);
  const db = mongoose.connection.db;
  const recipes = db.collection('recipes');
  const ingredients = db.collection('ingredients');

  const all = await recipes.find({ ownerId: OWNER_ID }).toArray();
  console.log(`Recetas: ${all.length}\n`);

  // --- 1. Inventario de nombres y unidades ---------------------------------
  /** @type {Map<string, { name: string, units: Map<string, number>, lines: number }>} */
  const catalog = new Map();
  let alreadyMigrated = 0;
  let legacyLines = 0;

  for (const recipe of all) {
    for (const line of recipe.ingredients ?? []) {
      if (line.ingredientId) {
        alreadyMigrated += 1;
        continue;
      }
      if (!line.name) continue;

      legacyLines += 1;
      const key = normalizeName(line.name);
      const entry = catalog.get(key) ?? {
        name: String(line.name).trim(),
        units: new Map(),
        lines: 0,
      };

      entry.lines += 1;
      if (line.unit) entry.units.set(line.unit, (entry.units.get(line.unit) ?? 0) + 1);
      catalog.set(key, entry);
    }
  }

  console.log(`Lineas por migrar      : ${legacyLines}`);
  console.log(`Lineas ya referenciadas: ${alreadyMigrated}`);
  console.log(`Ingredientes distintos : ${catalog.size}\n`);

  if (catalog.size === 0) {
    console.log('No hay nada que migrar.');
    return;
  }

  // --- 2. Catalogo ---------------------------------------------------------
  /** @type {Map<string, mongoose.Types.ObjectId>} */
  const idByKey = new Map();

  console.log('Catalogo:');
  for (const [key, entry] of [...catalog.entries()].sort()) {
    // La unidad habitual es la mas repetida; "a gusto" no se considera, porque
    // describe la falta de cantidad y no una unidad de medida.
    const units = [...entry.units.entries()]
      .filter(([unit]) => unit !== 'to_taste')
      .sort((a, b) => b[1] - a[1]);
    const defaultUnit = units[0]?.[0] ?? null;

    const existing = await ingredients.findOne({ ownerId: OWNER_ID, nameNormalized: key });

    if (existing) {
      idByKey.set(key, existing._id);
      console.log(`   = ${entry.name.padEnd(24)} ya existia`);
      continue;
    }

    if (dryRun) {
      idByKey.set(key, new mongoose.Types.ObjectId());
      console.log(
        `   + ${entry.name.padEnd(24)} unidad ${String(defaultUnit).padEnd(8)} ` +
          `(${entry.lines} ${entry.lines === 1 ? 'receta' : 'lineas'})`,
      );
      continue;
    }

    const now = new Date();
    const result = await ingredients.insertOne({
      ownerId: OWNER_ID,
      name: entry.name,
      nameNormalized: key,
      defaultUnit,
      notes: null,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });

    idByKey.set(key, result.insertedId);
    console.log(
      `   + ${entry.name.padEnd(24)} unidad ${String(defaultUnit).padEnd(8)} ` +
        `(${entry.lines} ${entry.lines === 1 ? 'receta' : 'lineas'})`,
    );
  }

  // --- 3. Recetas ----------------------------------------------------------
  console.log('\nRecetas:');
  let updated = 0;

  for (const recipe of all) {
    const lines = recipe.ingredients ?? [];
    if (lines.length === 0) continue;

    const rewritten = lines.map((line) => {
      if (line.ingredientId) return line;

      const key = line.name ? normalizeName(line.name) : null;
      const ingredientId = key ? idByKey.get(key) : null;
      if (!ingredientId) return line;

      return {
        ingredientId,
        quantity: line.quantity ?? null,
        unit: line.unit,
        notes: line.notes ?? null,
      };
    });

    const changed = rewritten.some((line, index) => line !== lines[index]);
    if (!changed) {
      console.log(`   = ${recipe.name}`);
      continue;
    }

    if (!dryRun) {
      await recipes.updateOne(
        { _id: recipe._id },
        { $set: { ingredients: rewritten, updatedAt: new Date() } },
      );
    }

    updated += 1;
    console.log(`   > ${recipe.name.padEnd(24)} ${rewritten.length} ingredientes referenciados`);
  }

  console.log('');
  console.log(
    dryRun
      ? `Simulacion: se crearian ${catalog.size} ingredientes y se actualizarian ${updated} recetas.`
      : `Listo: ${catalog.size} ingredientes en el catalogo, ${updated} recetas actualizadas.`,
  );
}

try {
  await main();
} catch (error) {
  console.error(`\nError: ${error.message}`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect().catch(() => undefined);
}
