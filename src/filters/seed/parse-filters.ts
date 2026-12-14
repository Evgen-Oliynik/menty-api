import { z } from 'zod';

export interface SeedFilter {
  key: string;
  description: string;
  /** A similarity, 0 to 1. */
  threshold: number;
}

const fileSchema = z.array(
  z.strictObject({
    // The length of `content_filters.key`.
    key: z.string().min(1).max(32),
    description: z.string().trim().min(1),
    threshold: z.number().min(0).max(1),
  }),
);

/**
 * The text of `filters.json`. Throws on a wrong shape, an empty description, a
 * threshold outside 0 to 1 and a repeated key.
 */
export function parseFilters(json: string): SeedFilter[] {
  const parsed = fileSchema.safeParse(JSON.parse(json));
  if (!parsed.success) {
    throw new Error(`Invalid filters file:\n${z.prettifyError(parsed.error)}`);
  }

  const keys = new Set<string>();
  for (const { key } of parsed.data) {
    if (keys.has(key)) throw new Error(`Duplicate filter key "${key}"`);
    keys.add(key);
  }
  return parsed.data;
}
