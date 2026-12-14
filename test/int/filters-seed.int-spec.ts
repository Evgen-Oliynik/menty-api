import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { asc } from 'drizzle-orm';
import { AppModule } from '../../src/app.module.js';
import { DB, type Db } from '../../src/db/db.module.js';
import { contentFilters } from '../../src/db/schema/index.js';
import { EmbeddingService } from '../../src/embedding/embedding.service.js';
import type { SeedFilter } from '../../src/filters/seed/parse-filters.js';
import { seedFilters } from '../../src/filters/seed/seed-filters.js';

const spiders = { key: 'spiders', description: 'Spiders.', threshold: 0.84 };
const snakes = { key: 'snakes', description: 'Snakes.', threshold: 0.5 };

describe('filter seeding', () => {
  let app: INestApplication;
  let db: Db;
  let embedder: EmbeddingService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get<Db>(DB);
    embedder = app.get(EmbeddingService);
  });

  beforeEach(async () => {
    await db.delete(contentFilters);
  });

  afterAll(async () => {
    await db.delete(contentFilters);
    await app.close();
  });

  const seed = (...filters: SeedFilter[]) => seedFilters(db, filters, embedder);

  const allRows = () =>
    db.select().from(contentFilters).orderBy(asc(contentFilters.key));

  const counts = (
    added: number,
    updated: number,
    deactivated: number,
    embedded: number,
  ) => ({ added, updated, deactivated, embedded });

  it('inserts and embeds, and a second run changes nothing', async () => {
    expect(await seed(spiders, snakes)).toEqual(counts(2, 0, 0, 2));
    const before = await allRows();
    const [vector] = await embedder.embedQuery([spiders.description]);

    expect(before).toMatchObject([
      { ...snakes, embeddingModel: 'fake', isActive: true },
      { ...spiders, embeddingModel: 'fake', isActive: true },
    ]);
    expect(before[1].embedding).toHaveLength(384);
    expect(before[1].embedding![0]).toBeCloseTo(vector[0], 6);

    expect(await seed(spiders, snakes)).toEqual(counts(0, 0, 0, 0));
    expect(await allRows()).toEqual(before);
  });

  it('embeds a changed description again', async () => {
    await seed(spiders, snakes);
    const [, before] = await allRows();

    const changed = { ...spiders, description: 'Big spiders.' };
    expect(await seed(changed, snakes)).toEqual(counts(0, 1, 0, 1));

    const [, after] = await allRows();
    expect(after.description).toBe('Big spiders.');
    expect(after.embedding).not.toEqual(before.embedding);
  });

  it('writes a changed threshold without embedding', async () => {
    await seed(spiders);
    const [before] = await allRows();
    const embedQuery = vi.spyOn(embedder, 'embedQuery');

    expect(await seed({ ...spiders, threshold: 0.9 })).toEqual(
      counts(0, 1, 0, 0),
    );

    expect(embedQuery).not.toHaveBeenCalled();
    expect(await allRows()).toEqual([{ ...before, threshold: 0.9 }]);
    embedQuery.mockRestore();
  });

  it('embeds again what another model embedded', async () => {
    await seed(spiders, snakes);
    await db
      .update(contentFilters)
      .set({ embeddingModel: 'multilingual-e5-small@q8' });

    expect(await seed(spiders, snakes)).toEqual(counts(0, 2, 0, 2));
    expect((await allRows()).map((row) => row.embeddingModel)).toEqual([
      'fake',
      'fake',
    ]);
  });

  it('deactivates what the file dropped, and brings it back', async () => {
    await seed(spiders, snakes);
    const before = await allRows();

    expect(await seed(spiders)).toEqual(counts(0, 0, 1, 0));
    expect((await allRows()).map((row) => [row.key, row.isActive])).toEqual([
      ['snakes', false],
      ['spiders', true],
    ]);

    expect(await seed(spiders, snakes)).toEqual(counts(0, 1, 0, 0));
    expect(await allRows()).toEqual(before);
  });
});
