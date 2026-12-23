import { type Access, type FieldGroup, fieldGroupOf } from '@wbssms/shared/access';
import { z, type ZodType } from 'zod';

/** Schemas around another one that change nothing about where its fields are. */
const wrappers = [
  z.ZodOptional,
  z.ZodNullable,
  z.ZodReadonly,
  z.ZodDefault,
  z.ZodPrefault,
  z.ZodCatch,
];

/** Kinds of values that have no fields. */
const plain: ReadonlySet<string> = new Set([
  ...['string', 'number', 'boolean', 'bigint', 'date', 'enum', 'literal', 'template_literal'],
  ...['null', 'undefined', 'void', 'never'],
]);

/**
 * Throws if the schema has a part in which `withoutRestricted` could miss a restricted field. Every
 * kind of schema that is not named here is refused, so a new kind has to be added in both.
 */
export function requireVisibleFields(schema: ZodType, seen = new Set<ZodType>()): void {
  if (groupOf(schema)) throw new Error('inFieldGroup works only on a field of an object');
  requireVisibleContents(schema, seen);
}

function requireVisibleContents(schema: ZodType, seen: Set<ZodType>): void {
  if (seen.has(schema)) return;
  seen.add(schema);
  const inner = unwrapOnce(schema);
  if (inner) return requireVisibleContents(inner, seen);
  const visit = (part: unknown) => requireVisibleFields(part as ZodType, seen);

  if (schema instanceof z.ZodObject) {
    const { catchall } = schema.def;
    if (catchall && !(catchall instanceof z.ZodNever)) {
      throw new Error('An object with fields that it does not name cannot be answered');
    }
    for (const field of Object.values(schema.shape)) requireVisibleContents(field as ZodType, seen);
  } else if (schema instanceof z.ZodArray) visit(schema.element);
  else if (schema instanceof z.ZodRecord) visit(schema.valueType);
  else if (schema instanceof z.ZodUnion) schema.options.forEach(visit);
  else if (schema instanceof z.ZodTuple)
    [...schema.def.items, schema.def.rest ?? []].flat().forEach(visit);
  else if (schema instanceof z.ZodIntersection) [schema.def.left, schema.def.right].forEach(visit);
  else if (!plain.has(schema.def.type)) {
    throw new Error(`Restricted fields cannot be found in a schema of the kind ${schema.def.type}`);
  }
}

/** The answer without the fields whose group the user may not see. */
export function withoutRestricted(
  value: unknown,
  wrapped: unknown,
  access: Access | undefined,
): unknown {
  if (value === null || value === undefined) return value;
  const schema = unwrapped(wrapped as ZodType);
  const within = (item: unknown, part: unknown) => withoutRestricted(item, part, access);

  if (schema instanceof z.ZodArray && Array.isArray(value)) {
    return value.map((item) => within(item, schema.element));
  }
  if (schema instanceof z.ZodTuple && Array.isArray(value)) {
    return value.map((item, index) => within(item, schema.def.items[index] ?? schema.def.rest));
  }
  if (schema instanceof z.ZodUnion) return schema.options.reduce(within, value);
  if (schema instanceof z.ZodIntersection) {
    return within(within(value, schema.def.left), schema.def.right);
  }
  // In a union, the value may be a list although this option is not.
  if (typeof value !== 'object' || Array.isArray(value)) return value;
  if (schema instanceof z.ZodRecord) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, within(item, schema.valueType)]),
    );
  }
  if (schema instanceof z.ZodObject) {
    const kept: Record<string, unknown> = { ...value };
    for (const [name, field] of Object.entries(schema.shape)) {
      if (isRestricted(name, field as ZodType, kept, access)) delete kept[name];
      else if (name in kept) kept[name] = within(kept[name], field);
    }
    return kept;
  }
  return value;
}

function isRestricted(
  name: string,
  field: ZodType,
  holder: Record<string, unknown>,
  access: Access | undefined,
): boolean {
  const group = groupOf(field);
  if (!group || holder[name] === undefined) return false;
  const { sectionId } = holder;
  if (sectionId !== null && typeof sectionId !== 'string') {
    throw new Error(
      `Return \`sectionId\` (or null) beside ${name}: it decides who may see its field group`,
    );
  }
  return !access?.may(`${group}.view`, { sectionId });
}

/** The mark may be under further wrappers, each of which makes a new schema. */
function groupOf(schema: ZodType): FieldGroup | undefined {
  const inner = unwrapOnce(schema);
  return fieldGroupOf(schema) ?? (inner && groupOf(inner));
}

function unwrapped(schema: ZodType): ZodType {
  const inner = unwrapOnce(schema);
  return inner ? unwrapped(inner) : schema;
}

function unwrapOnce(schema: ZodType): ZodType | undefined {
  // Its `unwrap` would make the schema again for every value.
  if (schema instanceof z.ZodLazy) return schema._zod.innerType as ZodType;
  const isWrapper = wrappers.some((wrapper) => schema instanceof wrapper);
  return isWrapper ? (schema as z.ZodOptional<ZodType>).unwrap() : undefined;
}
