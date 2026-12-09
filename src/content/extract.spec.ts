import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  EXTRACTOR,
  extractArticle,
  MIN_WORDS,
  readingTimeSec,
  sanitizeHtml,
} from './extract.js';

const fixture = (name: string) =>
  readFileSync(
    new URL(`../../test/fixtures/articles/${name}`, import.meta.url),
    'utf8',
  );
const base = 'https://example.com/news/post';

describe('sanitizeHtml', () => {
  it('keeps the allowed tags and unwraps the rest', () => {
    expect(
      sanitizeHtml(
        '<div><span>Hi <b>there</b></span><section><p>x</p></section></div>',
        base,
      ),
    ).toBe('Hi <b>there</b><p>x</p>');
  });

  it('drops scripts, styles, iframes and event attributes', () => {
    const out = sanitizeHtml(
      '<p onclick="x()" class="c">a</p><script>bad()</script><style>p{}</style><iframe src="http://x.test"></iframe>',
      base,
    );
    expect(out).toBe('<p>a</p>');
  });

  it('turns h1 into h2', () => {
    expect(sanitizeHtml('<h1>T</h1>', base)).toBe('<h2>T</h2>');
  });

  it('makes URLs absolute and keeps only http(s) links', () => {
    const out = sanitizeHtml(
      '<a href="/a">1</a><a href="javascript:x()">2</a><a href="mailto:a@b.c">3</a><img src="p.png" alt="P"><img src="data:image/png;base64,AA">',
      base,
    );
    expect(out).toBe(
      '<a href="https://example.com/a">1</a>23<img src="https://example.com/news/p.png" alt="P">',
    );
  });

  it('escapes text', () => {
    expect(sanitizeHtml('<p>a &lt; b &amp; c</p>', base)).toBe(
      '<p>a &lt; b &amp; c</p>',
    );
  });
});

describe('extractArticle', () => {
  it('extracts and sanitises a full article', () => {
    const result = extractArticle(fixture('article.html'), base);
    expect(result).not.toBeNull();
    expect(result!.wordCount).toBeGreaterThanOrEqual(MIN_WORDS);
    expect(result!.extractor).toBe(EXTRACTOR);
    expect(result!.imageUrl).toBe('https://example.com/img/cover.jpg');
    expect(result!.html).toContain('href="https://example.com/relative/path"');
    expect(result!.html).toContain('src="https://example.com/news/pics/a.png"');
    expect(result!.html).not.toMatch(
      /<script|<iframe|onclick|javascript:|<h1|<div|<span/,
    );
    expect(result!.html).not.toContain('Footer junk');
    expect(result!.text).not.toContain('<');
  });

  it('reports fewer than the minimum words for a short page', () => {
    const result = extractArticle(fixture('short.html'), base);
    expect(result === null || result.wordCount < MIN_WORDS).toBe(true);
  });
});

describe('readingTimeSec', () => {
  it('is words / 200 minutes, rounded to seconds', () => {
    expect(readingTimeSec(200)).toBe(60);
    expect(readingTimeSec(150)).toBe(45);
    expect(readingTimeSec(1000)).toBe(300);
  });
});
