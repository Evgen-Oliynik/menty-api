import { defaultSeedsDir } from '../../topics/seeds-dir.js';
import { FILTER_KEYS } from '../filter-keys.js';
import { parseFilters } from './parse-filters.js';
import { readFilters } from './read-filters.js';

const filter = (over: Record<string, unknown> = {}) => ({
  key: 'spiders',
  description: 'Spiders.',
  threshold: 0.8,
  ...over,
});
const parse = (...filters: unknown[]) => parseFilters(JSON.stringify(filters));

describe('parseFilters', () => {
  it('reads the filters and trims a description', () => {
    expect(parse(filter({ description: ' Spiders. ' }))).toEqual([filter()]);
  });

  it.each([0, 1])('takes a threshold of %o', (threshold) => {
    expect(parse(filter({ threshold }))[0].threshold).toBe(threshold);
  });

  it('refuses a duplicate key', () => {
    expect(() => parse(filter(), filter({ description: 'Snakes.' }))).toThrow(
      'Duplicate filter key "spiders"',
    );
  });

  it.each(['', '   '])('refuses the empty description %o', (description) => {
    expect(() => parse(filter({ description }))).toThrow(/description/);
  });

  it.each([-0.1, 1.1, '0.8'])('refuses a threshold of %o', (threshold) => {
    expect(() => parse(filter({ threshold }))).toThrow(/threshold/);
  });

  it('the real file has a filter for every key the code relies on', async () => {
    const keys = (await readFilters(defaultSeedsDir)).map(({ key }) => key);

    expect(keys).toEqual(expect.arrayContaining(Object.values(FILTER_KEYS)));
  });
});
