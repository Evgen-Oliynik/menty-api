import { Readability } from '@mozilla/readability';
import { JSDOM, VirtualConsole } from 'jsdom';

export const MIN_WORDS = 150;
export const READING_WORDS_PER_MINUTE = 200;

/** Keep in step with the installed `@mozilla/readability`. */
export const EXTRACTOR = 'readability@0.6.0';

export type Extracted = {
  html: string;
  text: string;
  wordCount: number;
  extractor: string;
  /** The page's `og:image`, absolute, http(s) only. */
  imageUrl?: string;
};

/** Elements kept, with the attributes each may carry. Every other tag is unwrapped. */
const ALLOWED = new Set([
  'p',
  'h2',
  'h3',
  'h4',
  'blockquote',
  'ul',
  'ol',
  'li',
  'a',
  'strong',
  'b',
  'em',
  'i',
  'br',
  'img',
  'figure',
  'figcaption',
]);
/** Dropped with their content. */
const DROPPED = new Set([
  'script',
  'style',
  'iframe',
  'noscript',
  'object',
  'embed',
  'template',
  'svg',
  'math',
  'form',
  'button',
  'input',
  'select',
  'textarea',
  'head',
  'title',
]);
const VOID = new Set(['br', 'img']);
const BLOCKS = new Set([
  'p',
  'h2',
  'h3',
  'h4',
  'blockquote',
  'ul',
  'ol',
  'li',
  'figure',
  'figcaption',
  'br',
]);

const escapeText = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (text: string): string =>
  escapeText(text).replace(/"/g, '&quot;');

/** The absolute http(s) form of `raw`, or undefined. */
export function absoluteHttpUrl(
  raw: string | null | undefined,
  base: string,
): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw.trim(), base);
    return url.protocol === 'http:' || url.protocol === 'https:'
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

/** A DOM of `html` that runs no script and loads nothing. */
export function parseHtml(html: string, url?: string): Document {
  const virtualConsole = new VirtualConsole();
  return new JSDOM(html, { url, virtualConsole }).window.document;
}

function serialize(node: Node, base: string): string {
  if (node.nodeType === 3) return escapeText(node.textContent ?? '');
  if (node.nodeType !== 1) return '';
  const element = node as Element;
  let tag = element.tagName.toLowerCase();
  if (DROPPED.has(tag)) return '';
  const inner = () =>
    Array.from(element.childNodes)
      .map((child) => serialize(child, base))
      .join('');
  if (tag === 'h1') tag = 'h2';
  if (!ALLOWED.has(tag) && tag !== 'h2') return inner();
  if (tag === 'a') {
    const href = absoluteHttpUrl(element.getAttribute('href'), base);
    return href ? `<a href="${escapeAttr(href)}">${inner()}</a>` : inner();
  }
  if (tag === 'img') {
    const src = absoluteHttpUrl(element.getAttribute('src'), base);
    if (!src) return '';
    const alt = element.getAttribute('alt');
    return `<img src="${escapeAttr(src)}"${
      alt ? ` alt="${escapeAttr(alt)}"` : ''
    }>`;
  }
  if (VOID.has(tag)) return `<${tag}>`;
  return `<${tag}>${inner()}</${tag}>`;
}

/** Reduces `html` to the Reader's tags; relative URLs resolve against `baseUrl`. */
export function sanitizeHtml(html: string, baseUrl: string): string {
  const document = parseHtml(`<body>${html}</body>`);
  return serialize(document.body, baseUrl)
    .replace(/^<body>|<\/body>$/g, '')
    .trim();
}

/** Plain text of sanitised HTML, one block per paragraph. */
export function htmlToText(html: string): string {
  const document = parseHtml(`<body>${html}</body>`);
  for (const element of Array.from(document.body.querySelectorAll('*'))) {
    if (BLOCKS.has(element.tagName.toLowerCase())) {
      element.after(document.createTextNode('\n'));
    }
  }
  return (document.body.textContent ?? '')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n\n');
}

export const countWords = (text: string): number =>
  text.split(/\s+/).filter(Boolean).length;

export const readingTimeSec = (wordCount: number): number =>
  Math.round((wordCount / READING_WORDS_PER_MINUTE) * 60);

/**
 * Runs Readability on a page and sanitises the article. Null when the page has
 * no article. The caller judges the length (`MIN_WORDS`).
 */
export function extractArticle(
  pageHtml: string,
  pageUrl: string,
): Extracted | null {
  const document = parseHtml(pageHtml, pageUrl);
  const imageUrl = absoluteHttpUrl(
    document
      .querySelector('meta[property="og:image"]')
      ?.getAttribute('content'),
    pageUrl,
  );
  const article = new Readability(document).parse();
  if (!article?.content) return null;
  const html = sanitizeHtml(article.content, pageUrl);
  const text = htmlToText(html);
  return {
    html,
    text,
    wordCount: countWords(text),
    extractor: EXTRACTOR,
    imageUrl,
  };
}
