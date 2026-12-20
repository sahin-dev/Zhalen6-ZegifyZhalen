import 'dotenv/config';

import { setServers } from 'dns';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { getDMMF } from '@prisma/internals';
import { MongoClient, type IndexDescription } from 'mongodb';

/**
 * Creates the MongoDB collections and indexes declared in prisma/*.prisma.
 *
 * Use this (`pnpm db:sync`) instead of `prisma db push`. MongoDB stores a
 * missing/null value in a unique index as `null`, so a plain unique index on
 * an optional field (e.g. `payments.order_id`) would only allow one document
 * without a value. Prisma cannot declare partial indexes and `db push` keeps
 * trying to replace them, so this script owns all Prisma-declared indexes and
 * makes unique indexes over optional fields partial (only real values count).
 *
 * Safe to re-run: it only creates missing indexes, rebuilds changed ones and
 * drops stale indexes that follow Prisma's `<collection>_<fields>_key|idx`
 * naming. Indexes created by other tools are left alone.
 */

const BSON_TYPES: Record<string, string> = {
  String: 'string',
  Int: 'int',
  BigInt: 'long',
  Float: 'double',
  Decimal: 'decimal',
  Boolean: 'bool',
  DateTime: 'date',
};

interface DesiredIndex extends IndexDescription {
  name: string;
  key: Record<string, 1>;
}

async function loadDesiredIndexes(): Promise<Map<string, DesiredIndex[]>> {
  const schemaDirectory = join(__dirname, '..', '..', 'prisma');
  const schemas = readdirSync(schemaDirectory)
    .filter((file) => file.endsWith('.prisma'))
    .map((file): [string, string] => {
      const path = join(schemaDirectory, file);
      return [path, readFileSync(path, 'utf8')];
    });
  const { datamodel } = await getDMMF({ datamodel: schemas });

  const byCollection = new Map<string, DesiredIndex[]>();
  for (const model of datamodel.models) {
    byCollection.set(model.dbName ?? model.name, []);
  }

  for (const index of datamodel.indexes) {
    if (index.type !== 'unique' && index.type !== 'normal') continue;
    const model = datamodel.models.find((entry) => entry.name === index.model)!;
    const collection = model.dbName ?? model.name;
    const fields = index.fields.map(
      (indexField) =>
        model.fields.find((field) => field.name === indexField.name)!,
    );
    const columns = fields.map((field) => field.dbName ?? field.name);
    const unique = index.type === 'unique';
    const name =
      index.dbName ??
      `${collection}_${columns.join('_')}_${unique ? 'key' : 'idx'}`;

    const desired: DesiredIndex = {
      name,
      key: Object.fromEntries(columns.map((column) => [column, 1 as const])),
      ...(unique ? { unique: true } : {}),
    };
    const optional = fields.filter((field) => !field.isRequired);
    if (unique && optional.length) {
      desired.partialFilterExpression = Object.fromEntries(
        optional.map((field) => [
          field.dbName ?? field.name,
          { $type: BSON_TYPES[field.type] ?? 'string' },
        ]),
      );
    }
    byCollection.get(collection)!.push(desired);
  }
  return byCollection;
}

function sameIndex(existing: IndexDescription, desired: DesiredIndex) {
  return (
    JSON.stringify(existing.key) === JSON.stringify(desired.key) &&
    Boolean(existing.unique) === Boolean(desired.unique) &&
    JSON.stringify(existing.partialFilterExpression ?? null) ===
      JSON.stringify(desired.partialFilterExpression ?? null)
  );
}

async function connect(url: string): Promise<MongoClient> {
  try {
    return await new MongoClient(url).connect();
  } catch (error) {
    // Some local resolvers (notably on Windows) refuse SRV queries that the
    // Prisma engine resolves fine; retry mongodb+srv lookups via public DNS.
    if ((error as { syscall?: string }).syscall !== 'querySrv') throw error;
    console.warn(
      'SRV lookup failed with the system resolver; retrying via public DNS',
    );
    setServers(['1.1.1.1', '8.8.8.8']);
    return new MongoClient(url).connect();
  }
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');

  const desiredIndexes = await loadDesiredIndexes();
  const client = await connect(url);
  try {
    const db = client.db();
    const existingCollections = new Set(
      (await db.listCollections({}, { nameOnly: true }).toArray()).map(
        (collection) => collection.name,
      ),
    );
    let changes = 0;

    for (const [collectionName, desired] of desiredIndexes) {
      if (!existingCollections.has(collectionName)) {
        await db.createCollection(collectionName);
        console.log(`[+] collection ${collectionName}`);
        changes += 1;
      }
      const collection = db.collection(collectionName);
      const existing = await collection.indexes();

      for (const index of existing) {
        if (index.name === '_id_' || !index.name) continue;
        const wanted = desired.find((entry) => entry.name === index.name);
        const prismaManaged = /_(key|idx)$/.test(index.name);
        if (
          (wanted && !sameIndex(index, wanted)) ||
          (!wanted && prismaManaged)
        ) {
          await collection.dropIndex(index.name);
          console.log(`[-] index ${collectionName}.${index.name}`);
          changes += 1;
        }
      }

      const remaining = new Set(
        (await collection.indexes()).map((index) => index.name),
      );
      const missing = desired.filter((index) => !remaining.has(index.name));
      if (missing.length) {
        await collection.createIndexes(missing);
        for (const index of missing) {
          const kind = index.partialFilterExpression
            ? 'partial unique'
            : index.unique
              ? 'unique'
              : 'index';
          console.log(`[+] ${kind} ${collectionName}.${index.name}`);
        }
        changes += missing.length;
      }
    }

    console.log(
      changes
        ? `Database in sync (${changes} change(s)).`
        : 'Database already in sync.',
    );
  } finally {
    await client.close();
  }
}

main().catch((error: unknown) => {
  console.error('Database sync failed:', error);
  process.exitCode = 1;
});
