import { join } from 'node:path';

/**
 * The repo's `seeds/`, from `src/topics/` as from `dist/topics/`. Holds
 * `topics.json` and `topic-icons/<slug>.svg`.
 */
export const defaultSeedsDir = join(import.meta.dirname, '../../seeds');

/** Injection token of that folder, so a test can point the app at its own. */
export const SEEDS_DIR = Symbol('SEEDS_DIR');
