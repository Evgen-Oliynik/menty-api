import { parseHtml } from './extract.js';

export type Span = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  href?: string;
};

export type Block =
  | { type: 'heading'; level: 2 | 3; spans: Span[] }
  | { type: 'paragraph'; spans: Span[] }
  | { type: 'quote'; spans: Span[] }
  | { type: 'list'; ordered: boolean; items: Span[][] }
  | { type: 'image'; url: string; alt?: string; caption?: string };

type Style = { bold?: boolean; italic?: boolean; href?: string };

const sameStyle = (a: Span, b: Span): boolean =>
  a.bold === b.bold && a.italic === b.italic && a.href === b.href;

/** Collapses whitespace, merges neighbours of one style, trims the ends. */
function tidy(spans: Span[]): Span[] {
  const merged: Span[] = [];
  for (const span of spans) {
    const last = merged[merged.length - 1];
    if (last && sameStyle(last, span)) last.text += span.text;
    else merged.push({ ...span });
  }
  for (const span of merged) {
    span.text = span.text.replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n');
  }
  while (merged.length && !merged[0].text.trimStart()) merged.shift();
  while (merged.length && !merged[merged.length - 1].text.trimEnd()) {
    merged.pop();
  }
  if (merged.length) {
    merged[0].text = merged[0].text.trimStart();
    merged[merged.length - 1].text = merged[merged.length - 1].text.trimEnd();
  }
  return merged.filter((span) => span.text);
}

/** Inline content of one node as spans; `onImage` receives images met on the way. */
function inlineNode(
  child: Node,
  style: Style,
  out: Span[],
  onImage?: (img: Element) => void,
): void {
  if (child.nodeType === 3) {
    const text = child.textContent ?? '';
    if (text) out.push({ text, ...style });
    return;
  }
  if (child.nodeType !== 1) return;
  const element = child as Element;
  const tag = element.tagName.toLowerCase();
  if (tag === 'br') out.push({ text: '\n', ...style });
  else if (tag === 'img') onImage?.(element);
  else if (tag === 'strong' || tag === 'b') {
    inline(element, { ...style, bold: true }, out, onImage);
  } else if (tag === 'em' || tag === 'i') {
    inline(element, { ...style, italic: true }, out, onImage);
  } else if (tag === 'a' && element.getAttribute('href')) {
    inline(
      element,
      { ...style, href: element.getAttribute('href') ?? undefined },
      out,
      onImage,
    );
  } else inline(element, style, out, onImage);
}

function inline(
  node: Node,
  style: Style,
  out: Span[],
  onImage?: (img: Element) => void,
): void {
  for (const child of Array.from(node.childNodes)) {
    inlineNode(child, style, out, onImage);
  }
}

const imageBlock = (img: Element, caption?: string): Block | null => {
  const url = img.getAttribute('src');
  if (!url) return null;
  const alt = img.getAttribute('alt') || undefined;
  return {
    type: 'image',
    url,
    ...(alt ? { alt } : {}),
    ...(caption ? { caption } : {}),
  };
};

const plain = (spans: Span[]): string => spans.map((s) => s.text).join('');

/** Blocks of one container; loose inline content becomes paragraphs. */
function walk(container: Node, blocks: Block[]): void {
  const run: Span[] = [];
  const flush = () => {
    const spans = tidy(run);
    run.length = 0;
    if (spans.length) blocks.push({ type: 'paragraph', spans });
  };
  const pushImage = (img: Element) => {
    flush();
    const block = imageBlock(img);
    if (block) blocks.push(block);
  };
  for (const child of Array.from(container.childNodes)) {
    if (child.nodeType === 3) {
      run.push({ text: child.textContent ?? '' });
      continue;
    }
    if (child.nodeType !== 1) continue;
    const element = child as Element;
    const tag = element.tagName.toLowerCase();
    switch (tag) {
      case 'h2':
      case 'h3':
      case 'h4': {
        flush();
        const spans: Span[] = [];
        inline(element, {}, spans);
        const tidied = tidy(spans);
        if (tidied.length) {
          blocks.push({
            type: 'heading',
            level: tag === 'h2' ? 2 : 3,
            spans: tidied,
          });
        }
        break;
      }
      case 'p': {
        flush();
        inline(element, {}, run, pushImage);
        flush();
        break;
      }
      case 'blockquote': {
        flush();
        const spans: Span[] = [];
        const paragraphs = Array.from(element.querySelectorAll('p'));
        if (paragraphs.length) {
          paragraphs.forEach((paragraph, index) => {
            const part: Span[] = [];
            inline(paragraph, {}, part);
            const tidied = tidy(part);
            if (!tidied.length) return;
            if (index > 0 && spans.length) spans.push({ text: '\n' });
            spans.push(...tidied);
          });
        } else inline(element, {}, spans);
        const tidied = tidy(spans);
        if (tidied.length) blocks.push({ type: 'quote', spans: tidied });
        break;
      }
      case 'ul':
      case 'ol': {
        flush();
        const items: Span[][] = [];
        for (const li of Array.from(element.children)) {
          if (li.tagName.toLowerCase() !== 'li') continue;
          const spans: Span[] = [];
          inline(li, {}, spans);
          const tidied = tidy(spans);
          if (tidied.length) items.push(tidied);
        }
        if (items.length) {
          blocks.push({ type: 'list', ordered: tag === 'ol', items });
        }
        break;
      }
      case 'figure': {
        flush();
        const img = element.querySelector('img');
        const captionSpans: Span[] = [];
        const figcaption = element.querySelector('figcaption');
        if (figcaption) inline(figcaption, {}, captionSpans);
        const caption = plain(tidy(captionSpans)) || undefined;
        const block = img ? imageBlock(img, caption) : null;
        if (block) blocks.push(block);
        else if (!img) walk(element, blocks);
        break;
      }
      case 'img':
        pushImage(element);
        break;
      default:
        // Anything else (an unwrapped container) is inline content.
        inlineNode(element, {}, run, pushImage);
    }
  }
  flush();
}

/** Converts the sanitised Reader HTML into Reader blocks. */
export function htmlToBlocks(html: string): Block[] {
  const document = parseHtml(`<body>${html}</body>`);
  const blocks: Block[] = [];
  walk(document.body, blocks);
  return blocks;
}
