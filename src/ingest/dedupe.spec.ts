import { createHash } from 'node:crypto';
import { normalizeUrl, titleFingerprint, urlHash } from './dedupe.js';

describe('normalizeUrl', () => {
  it('lower-cases scheme and host, drops the fragment and trailing slash', () => {
    expect(normalizeUrl('HTTPS://Example.COM/Path/Page/#top')).toBe(
      'https://example.com/Path/Page',
    );
    expect(normalizeUrl('https://example.com/')).toBe('https://example.com');
  });

  it('drops utm_*, fbclid and gclid but keeps other parameters', () => {
    expect(
      normalizeUrl(
        'https://a.com/x/?id=3&utm_source=t&UTM_medium=m&fbclid=1&gclid=2',
      ),
    ).toBe('https://a.com/x?id=3');
    expect(normalizeUrl('https://a.com/x/?utm_source=t')).toBe(
      'https://a.com/x',
    );
  });

  it('rejects a string that is not a URL', () => {
    expect(() => normalizeUrl('not a url')).toThrow();
  });
});

describe('urlHash', () => {
  it('is the SHA-256 of the normalised URL', () => {
    expect(urlHash('https://A.com/x/?utm_x=1#f')).toBe(
      createHash('sha256').update('https://a.com/x').digest('hex'),
    );
  });
});

describe('titleFingerprint', () => {
  it('ignores case, punctuation and whitespace', () => {
    expect(titleFingerprint('  Hello,   WORLD! ')).toBe(
      titleFingerprint('hello world'),
    );
    expect(titleFingerprint('hello world')).toBe(
      createHash('sha256').update('hello world').digest('hex'),
    );
  });

  it('keeps non-latin letters and differs for different titles', () => {
    expect(titleFingerprint('Привіт, світ')).not.toBe(
      titleFingerprint('Привіт'),
    );
  });

  it('is null when no letters or digits remain', () => {
    expect(titleFingerprint('?!…')).toBeNull();
  });
});
