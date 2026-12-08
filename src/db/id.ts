import { randomUUIDv7 } from 'node:crypto';

/**
 * A UUIDv7, for the cases where the id is needed before the insert. Otherwise
 * leave the column to its `DEFAULT uuidv7()`.
 */
export const newId = (): string => randomUUIDv7();
