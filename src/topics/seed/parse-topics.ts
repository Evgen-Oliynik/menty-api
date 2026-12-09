import { z } from 'zod';

export interface CatalogEntry {
  slug: string;
  name: string;
  description: string | null;
}

export interface CatalogTopic extends CatalogEntry {
  subtopics: CatalogEntry[];
}

// The lengths of `topics.name` and `topics.slug`.
const MAX_NAME = 80;
export const MAX_SLUG = 64;

const name = z.string().trim().min(1).max(MAX_NAME);
const description = z.string().trim().min(1).optional();
const subtopic = z.union([
  name.transform((value) => ({ name: value, description: undefined })),
  z.strictObject({ name, description }),
]);
const fileSchema = z.array(
  z.strictObject({ topic: name, description, subtopics: z.array(subtopic) }),
);

/** `Lo-fi` -> `lo-fi`, `Café & Tea` -> `cafe-tea`. */
export const toSlug = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/**
 * The text of `topics.json` as the catalog, in file order. Throws on a wrong
 * shape, on a name that gives no usable slug and on two names with one slug.
 */
export function parseTopics(json: string): CatalogTopic[] {
  const parsed = fileSchema.safeParse(JSON.parse(json));
  if (!parsed.success) {
    throw new Error(`Invalid topics file:\n${z.prettifyError(parsed.error)}`);
  }

  const taken = new Map<string, string>();
  const claim = (slug: string, label: string): void => {
    const other = taken.get(slug);
    if (other !== undefined) {
      throw new Error(
        `Duplicate topic slug "${slug}": "${other}" and "${label}"`,
      );
    }
    if (slug.length > MAX_SLUG) {
      throw new Error(
        `The slug of "${label}" is longer than ${MAX_SLUG} characters`,
      );
    }
    taken.set(slug, label);
  };
  const ownSlug = (text: string): string => {
    const slug = toSlug(text);
    if (!slug) {
      throw new Error(`"${text}" needs a Latin letter or a digit for its slug`);
    }
    return slug;
  };

  return parsed.data.map(({ topic, description, subtopics }) => {
    const slug = ownSlug(topic);
    claim(slug, topic);
    return {
      slug,
      name: topic,
      description: description ?? null,
      subtopics: subtopics.map((child) => {
        const childSlug = `${slug}-${ownSlug(child.name)}`;
        claim(childSlug, `${topic} > ${child.name}`);
        return {
          slug: childSlug,
          name: child.name,
          description: child.description ?? null,
        };
      }),
    };
  });
}
