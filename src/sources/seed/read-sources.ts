import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseSources, type SeedSource } from './parse-sources.js';

export const readSources = async (seedsDir: string): Promise<SeedSource[]> =>
  parseSources(await readFile(join(seedsDir, 'sources.json'), 'utf8'));
