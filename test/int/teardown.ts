/** Jest `globalTeardown`: drops the database `setup.ts` created. */
export default async function teardown(): Promise<void> {
  await globalThis.dropTestDatabase?.();
}
