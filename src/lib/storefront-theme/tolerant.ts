import type { z } from 'zod';

/** Each pass removes at least one bad value, so this only bounds a pathological document. */
const MAX_PASSES = 200;

/**
 * Remove whatever sits at a path: an array item is taken out of its list, anything else is deleted.
 * A path that is already missing means its *parent* is unusable, so that goes instead.
 * @param root - Document to change in place
 * @param path - Path from a Zod issue
 * @returns False when nothing is left to remove but the root itself
 */
function removeAt(root: unknown, path: ReadonlyArray<string | number>): boolean {
  if (path.length === 0) return false;
  const parent = path
    .slice(0, -1)
    .reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], root);
  const key = path[path.length - 1];
  if (Array.isArray(parent) && typeof key === 'number' && key in parent) {
    parent.splice(key, 1);
    return true;
  }
  if (typeof parent === 'object' && parent !== null && Object.hasOwn(parent, key)) {
    delete (parent as Record<string, unknown>)[key];
    return true;
  }
  return removeAt(root, path.slice(0, -1));
}

/**
 * Keep the parts of a stored document this build understands and drop the rest.
 *
 * The save schemas are strict, which is right for a request and wrong for a document written by an
 * older or newer build: one unknown setting would make every later autosave of that draft a 400.
 *
 * @param schema - An object schema whose fields are optional
 * @param value - The stored document
 * @returns A document the schema accepts, empty when nothing in it is usable
 */
export function keepUsable<T extends object>(
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  value: unknown,
): T {
  const copy: unknown = JSON.parse(JSON.stringify(value ?? {}));
  for (let pass = 0; pass < MAX_PASSES; pass += 1) {
    const parsed = schema.safeParse(copy);
    if (parsed.success) return parsed.data;
    const [issue] = parsed.error.issues;
    const paths =
      issue.code === 'unrecognized_keys'
        ? issue.keys.map((key) => [...issue.path, key])
        : [issue.path];
    if (!paths.every((path) => removeAt(copy, path))) break;
  }
  return {} as T;
}
