import { createHash } from 'node:crypto';

/** Items whose titles match count as one story only within this window. */
export const TITLE_DEDUPE_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

const TRACKING_PARAM = /^(utm_.*|fbclid|gclid)$/i;

const sha256 = (text: string): string =>
  createHash('sha256').update(text).digest('hex');

/** Lower-case scheme and host, no fragment, no tracking parameters, no trailing slash. */
export function normalizeUrl(raw: string): string {
  const url = new URL(raw.trim());
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING_PARAM.test(key)) url.searchParams.delete(key);
  }
  url.pathname = url.pathname.replace(/\/+$/, '');
  return url.href.replace(/\/(?=\?|$)/, '');
}

export const urlHash = (raw: string): string => sha256(normalizeUrl(raw));

/** SHA-256 of the lower-cased title, punctuation and whitespace collapsed; null when nothing is left. */
export function titleFingerprint(title: string): string | null {
  const folded = title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return folded === '' ? null : sha256(folded);
}
