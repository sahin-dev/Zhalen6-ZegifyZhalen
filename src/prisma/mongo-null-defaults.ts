/**
 * MongoDB null normalisation for Prisma.
 *
 * Prisma's MongoDB connector does not store optional fields that are omitted on
 * create, and a `where: { field: null }` filter only matches documents where
 * the field is explicitly `null`, not where it is missing. The services rely on
 * SQL-style null filters (`deletedAt: null`, `readAt: null`, ...), so every
 * create path (including nested creates, createMany and upsert) writes `null`
 * for each optional scalar the caller left out. Unique indexes on optional
 * fields are partial indexes for the same reason (see prisma/mongo-indexes.ts).
 */

import type { PrismaClient } from '../../generated/prisma/client';

interface RuntimeField {
  name: string;
  kind: 'scalar' | 'enum' | 'object' | 'unsupported';
  isList: boolean;
  isRequired: boolean;
  hasDefaultValue: boolean;
  isUpdatedAt?: boolean;
  type: string;
  relationName?: string;
  relationFromFields?: string[];
}

export interface RuntimeDataModel {
  models: Record<string, { fields: RuntimeField[] }>;
}

interface RelationInfo {
  model: string;
  /** Scalar FK fields on the related model that point back at this model. */
  backReferenceFields: Set<string>;
}

interface ModelInfo {
  optionalScalars: string[];
  /** FK scalar fields owned by this model (e.g. `seller_id`). */
  foreignKeys: Set<string>;
  /** Relation fields that own FK scalars (checked-input markers). */
  owningRelations: Set<string>;
  relations: Map<string, RelationInfo>;
}

type Data = Record<string, unknown>;

const EMPTY = new Set<string>();

function isObject(value: unknown): value is Data {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function eachOrOne<T>(value: T | T[], map: (item: T) => T): T | T[] {
  return Array.isArray(value) ? value.map(map) : map(value);
}

export class MongoNullDefaults {
  private readonly models = new Map<string, ModelInfo>();

  constructor(dataModel: RuntimeDataModel) {
    for (const [name, model] of Object.entries(dataModel.models)) {
      const info: ModelInfo = {
        optionalScalars: [],
        foreignKeys: new Set(),
        owningRelations: new Set(),
        relations: new Map(),
      };
      for (const field of model.fields) {
        if (field.kind === 'object') {
          if (field.relationFromFields?.length) {
            info.owningRelations.add(field.name);
            field.relationFromFields.forEach((fk) => info.foreignKeys.add(fk));
          }
          const back = dataModel.models[field.type]?.fields.find(
            (candidate) =>
              candidate.kind === 'object' &&
              candidate.relationName === field.relationName &&
              !(candidate.type === name && candidate.name === field.name),
          );
          info.relations.set(field.name, {
            model: field.type,
            backReferenceFields: new Set(back?.relationFromFields ?? []),
          });
        } else if (
          !field.isRequired &&
          !field.isList &&
          !field.hasDefaultValue &&
          !field.isUpdatedAt
        ) {
          info.optionalScalars.push(field.name);
        }
      }
      this.models.set(name, info);
    }
  }

  /** Normalises top-level query args for the given operation. */
  apply(
    model: string,
    operation: string,
    args: Data | undefined,
  ): Data | undefined {
    if (!args || !this.models.has(model)) return args;
    switch (operation) {
      case 'create':
        return { ...args, data: this.create(model, args.data) };
      case 'createMany':
        return {
          ...args,
          data: eachOrOne(
            args.data as Data | Data[],
            (item) => this.create(model, item) as Data,
          ),
        };
      case 'upsert':
        return {
          ...args,
          create: this.create(model, args.create),
          update: this.update(model, args.update),
        };
      case 'update':
        return { ...args, data: this.update(model, args.data) };
      default:
        return args;
    }
  }

  private create(model: string, data: unknown, exclude: Set<string> = EMPTY) {
    if (!isObject(data)) return data;
    const info = this.models.get(model);
    if (!info) return data;
    const result: Data = { ...data };
    // A "checked" input sets relations through relation fields; mixing in raw
    // FK scalars would make Prisma reject the query.
    const checked = Object.keys(result).some((key) =>
      info.owningRelations.has(key),
    );
    for (const field of info.optionalScalars) {
      if (result[field] !== undefined || exclude.has(field)) continue;
      if (checked && info.foreignKeys.has(field)) continue;
      result[field] = null;
    }
    return this.nested(info, result);
  }

  private update(model: string, data: unknown) {
    if (!isObject(data)) return data;
    const info = this.models.get(model);
    return info ? this.nested(info, { ...data }) : data;
  }

  /** Recurses into nested relation writes that can create documents. */
  private nested(info: ModelInfo, data: Data): Data {
    for (const [field, relation] of info.relations) {
      const ops = data[field];
      if (!isObject(ops)) continue;
      const exclude = relation.backReferenceFields;
      const create = (value: unknown) =>
        this.create(relation.model, value, exclude);
      const update = (value: unknown) => this.update(relation.model, value);
      const next: Data = { ...ops };

      if (next.create !== undefined) {
        next.create = eachOrOne(
          next.create as Data | Data[],
          (item) => create(item) as Data,
        );
      }
      if (isObject(next.createMany) && next.createMany.data !== undefined) {
        next.createMany = {
          ...next.createMany,
          data: eachOrOne(
            next.createMany.data as Data | Data[],
            (item) => create(item) as Data,
          ),
        };
      }
      if (next.connectOrCreate !== undefined) {
        next.connectOrCreate = eachOrOne(
          next.connectOrCreate as Data | Data[],
          (item) =>
            isObject(item) ? { ...item, create: create(item.create) } : item,
        );
      }
      if (next.upsert !== undefined) {
        next.upsert = eachOrOne(next.upsert as Data | Data[], (item) =>
          isObject(item)
            ? {
                ...item,
                create: create(item.create),
                update: update(item.update),
              }
            : item,
        );
      }
      if (next.update !== undefined) {
        next.update = eachOrOne(next.update as Data | Data[], (item) =>
          isObject(item) && isObject(item.data) && 'where' in item
            ? { ...item, data: update(item.data) }
            : (update(item) as Data),
        );
      }
      data[field] = next;
    }
    return data;
  }
}

/**
 * Returns `client` extended with null normalisation. The result shares the
 * client's connection; its static type is unchanged because the extension only
 * rewrites query arguments.
 */
export function withMongoNullDefaults<T extends PrismaClient>(client: T): T {
  const dataModel = (
    client as unknown as { _runtimeDataModel?: RuntimeDataModel }
  )._runtimeDataModel;
  if (!dataModel?.models) {
    throw new Error('Prisma runtime data model is unavailable');
  }
  const nullDefaults = new MongoNullDefaults(dataModel);
  return client.$extends({
    name: 'mongo-null-defaults',
    query: {
      $allModels: {
        $allOperations({ model, operation, args, query }) {
          return query(
            nullDefaults.apply(model, operation, args as never) as typeof args,
          );
        },
      },
    },
  }) as unknown as T;
}
