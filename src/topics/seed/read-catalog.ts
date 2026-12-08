import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseTopics, type CatalogTopic } from './parse-topics.js';

export const readCatalog = async (seedsDir: string): Promise<CatalogTopic[]> =>
  parseTopics(await readFile(join(seedsDir, 'topics.json'), 'utf8'));
