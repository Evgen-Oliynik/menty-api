import { defaultSeedsDir } from '../seeds-dir.js';
import { parseTopics, toSlug } from './parse-topics.js';
import { readCatalog } from './read-catalog.js';

const parse = (file: unknown) => parseTopics(JSON.stringify(file));
const topic = (name: string, ...subtopics: string[]) => ({
  topic: name,
  subtopics,
});

describe('toSlug', () => {
  it.each([
    ['Music', 'music'],
    ['Lo-fi', 'lo-fi'],
    ['  Deep   Work ', 'deep-work'],
    ['Café & Tea!', 'cafe-tea'],
    ['80s_Pop/Rock', '80s-pop-rock'],
  ])('turns %o into %o', (name, slug) => {
    expect(toSlug(name)).toBe(slug);
  });
});

describe('parseTopics', () => {
  it('keeps file order and prefixes a subtopic with its parent', () => {
    expect(
      parse([topic(' Sport ', 'Yoga', 'Gym'), topic('Music', 'Lo-fi')]),
    ).toEqual([
      {
        slug: 'sport',
        name: 'Sport',
        description: null,
        subtopics: [
          { slug: 'sport-yoga', name: 'Yoga', description: null },
          { slug: 'sport-gym', name: 'Gym', description: null },
        ],
      },
      {
        slug: 'music',
        name: 'Music',
        description: null,
        subtopics: [{ slug: 'music-lo-fi', name: 'Lo-fi', description: null }],
      },
    ]);
  });

  it('takes a subtopic as a string or as an object, and descriptions', () => {
    const [music] = parse([
      {
        topic: 'Music',
        description: ' Sounds. ',
        subtopics: [
          'Jazz',
          { name: 'Lo-fi', description: 'Chill beats.' },
          { name: 'Pop' },
        ],
      },
    ]);
    expect(music.description).toBe('Sounds.');
    expect(music.subtopics).toEqual([
      { slug: 'music-jazz', name: 'Jazz', description: null },
      { slug: 'music-lo-fi', name: 'Lo-fi', description: 'Chill beats.' },
      { slug: 'music-pop', name: 'Pop', description: null },
    ]);
  });

  it('lets two parents have a subtopic of one name', () => {
    const [a, b] = parse([topic('Music', 'Live'), topic('Sport', 'Live')]);
    expect([a.subtopics[0].slug, b.subtopics[0].slug]).toEqual([
      'music-live',
      'sport-live',
    ]);
  });

  it.each([
    [
      [topic('Music'), topic('MUSIC!')],
      'Duplicate topic slug "music": "Music" and "MUSIC!"',
    ],
    [
      [topic('Music', 'Lo-fi', 'Lo fi')],
      'Duplicate topic slug "music-lo-fi": "Music > Lo-fi" and "Music > Lo fi"',
    ],
    [
      [topic('Music Jazz'), topic('Music', 'Jazz')],
      'Duplicate topic slug "music-jazz": "Music Jazz" and "Music > Jazz"',
    ],
  ])('names both sides of the collision in %o', (file, message) => {
    expect(() => parse(file)).toThrow(message);
  });

  it.each([
    [{ topic: 'Music', subtopics: [] }],
    [[{ topic: 'Music' }]],
    [[{ topic: 'Music', subtopics: [], icon: 'x' }]],
    [[topic('  ')]],
    [[topic('Music', '')]],
    [[{ topic: 'Music', subtopics: [{ name: 'Jazz', icon: 'x' }] }]],
    [[{ topic: 'Music', description: '', subtopics: [] }]],
    [[topic('x'.repeat(81))]],
  ])('rejects the shape of %o', (file) => {
    expect(() => parse(file)).toThrow('Invalid topics file');
  });

  it('rejects a name that leaves no slug', () => {
    expect(() => parse([topic('Music', 'Джаз')])).toThrow(
      '"Джаз" needs a Latin letter or a digit',
    );
  });

  it('rejects a slug too long for the column', () => {
    expect(() => parse([topic('a'.repeat(40), 'b'.repeat(40))])).toThrow(
      'longer than 64 characters',
    );
  });

  it('rejects a file that is not JSON', () => {
    expect(() => parseTopics('[')).toThrow(SyntaxError);
  });

  it('accepts the shipped catalog', async () => {
    const catalog = await readCatalog(defaultSeedsDir);
    expect(catalog.length).toBeGreaterThan(0);
  });
});
