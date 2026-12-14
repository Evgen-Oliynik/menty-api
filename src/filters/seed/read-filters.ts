import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseFilters, type SeedFilter } from './parse-filters.js';

export const readFilters = async (seedsDir: string): Promise<SeedFilter[]> =>
  parseFilters(await readFile(join(seedsDir, 'filters.json'), 'utf8'));
