import { describe, expect, it } from 'vitest';
import { htmlToBlocks } from './html-to-blocks.js';

describe('htmlToBlocks', () => {
  it('converts headings, with h4 as level 3', () => {
    expect(htmlToBlocks('<h2>A</h2><h3>B</h3><h4>C</h4>')).toEqual([
      { type: 'heading', level: 2, spans: [{ text: 'A' }] },
      { type: 'heading', level: 3, spans: [{ text: 'B' }] },
      { type: 'heading', level: 3, spans: [{ text: 'C' }] },
    ]);
  });

  it('converts a paragraph with bold, italic and a link', () => {
    expect(
      htmlToBlocks(
        '<p>Hi <strong>big <em>deal</em></strong> <a href="https://x.test/">go</a>.</p>',
      ),
    ).toEqual([
      {
        type: 'paragraph',
        spans: [
          { text: 'Hi ' },
          { text: 'big ', bold: true },
          { text: 'deal', bold: true, italic: true },
          { text: ' ' },
          { text: 'go', href: 'https://x.test/' },
          { text: '.' },
        ],
      },
    ]);
  });

  it('converts a quote', () => {
    expect(
      htmlToBlocks('<blockquote><p>Wise</p><p>words</p></blockquote>'),
    ).toEqual([{ type: 'quote', spans: [{ text: 'Wise\nwords' }] }]);
  });

  it('converts ordered and unordered lists', () => {
    expect(
      htmlToBlocks('<ul><li>a</li><li><b>b</b></li></ul><ol><li>c</li></ol>'),
    ).toEqual([
      {
        type: 'list',
        ordered: false,
        items: [[{ text: 'a' }], [{ text: 'b', bold: true }]],
      },
      { type: 'list', ordered: true, items: [[{ text: 'c' }]] },
    ]);
  });

  it('converts a figure to an image with caption, and a bare image', () => {
    expect(
      htmlToBlocks(
        '<figure><img src="https://x.test/a.png" alt="A"><figcaption>Cap</figcaption></figure><p>t<img src="https://x.test/b.png">u</p>',
      ),
    ).toEqual([
      { type: 'image', url: 'https://x.test/a.png', alt: 'A', caption: 'Cap' },
      { type: 'paragraph', spans: [{ text: 't' }] },
      { type: 'image', url: 'https://x.test/b.png' },
      { type: 'paragraph', spans: [{ text: 'u' }] },
    ]);
  });

  it('turns loose text into a paragraph and skips empty blocks', () => {
    expect(htmlToBlocks('loose <i>text</i><p> </p>')).toEqual([
      {
        type: 'paragraph',
        spans: [{ text: 'loose ' }, { text: 'text', italic: true }],
      },
    ]);
  });
});
