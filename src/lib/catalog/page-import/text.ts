/**
 * Turning text from an untrusted page into text this platform can keep.
 *
 * The result is plain text that cannot become markup again. Escaping is not enough, because these
 * values travel: the description is opened in a Markdown editor whose preview renders HTML, and is
 * saved back as HTML from there.
 */

import { isBlock, walkHtml } from './walk-html';

/** Elements whose contents are not prose. */
const HIDDEN = new Set(['script', 'style', 'template', 'noscript', 'iframe', 'object', 'svg', 'textarea', 'select']);

/**
 * Control characters, invisible spaces and direction overrides, which can disguise what a word says.
 * The zero-width joiners stay: Persian spelling and combined emoji need them.
 */
const INVISIBLE =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u200B\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF\uFFF9-\uFFFB]/g;

/** Markup is far heavier than its text, so this sits well above any limit asked for. */
const MAX_INPUT = 300_000;

/**
 * Read the text out of HTML once.
 *
 * @param html - HTML or plain text.
 * @returns Its text, entities decoded, with a newline at each block edge.
 */
function textOf(html: string): string {
  let text = '';
  let hidden = 0;
  walkHtml(html, {
    open(name) {
      if (HIDDEN.has(name)) hidden += 1;
      if (name === 'li') text += '\n- ';
      else if (isBlock(name)) text += '\n';
    },
    text(chunk) {
      if (hidden === 0) text += chunk;
    },
    close(name) {
      if (HIDDEN.has(name)) hidden -= 1;
      if (name === 'p') text += '\n\n';
      else if (isBlock(name) && name !== 'br') text += '\n';
    },
  });
  return text;
}

/**
 * Reduce HTML, or text that may contain it, to plain paragraphs.
 *
 * Shops often store a description escaped inside their data, so decoding once can reveal tags. It is
 * read again until nothing changes, then any `<` that could still open a tag is removed.
 *
 * @param input - Untrusted HTML or text.
 * @param limit - Most characters to keep.
 * @returns Plain text, with paragraphs separated by a blank line.
 */
export function toPlainText(input: string, limit: number): string {
  let text = input.slice(0, MAX_INPUT);
  for (let pass = 0; pass < 3 && /<[a-z/!?]|&[a-z#]/i.test(text); pass += 1) text = textOf(text);
  text = text
    .replace(INVISIBLE, '')
    // One character at a time. `<+` would retry a long run of them from every position.
    .replace(/<(?=[<a-z/!?])/gi, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/^-$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return truncate(text, limit);
}

/**
 * Reduce HTML or text to a single line.
 *
 * @param input - Untrusted HTML or text.
 * @param limit - Most characters to keep.
 * @returns One line of plain text.
 */
export function toLine(input: string, limit: number): string {
  return truncate(toPlainText(input, MAX_INPUT).replace(/\s+/g, ' '), limit);
}

/**
 * Cut text to a length without splitting a character in two.
 *
 * @param text - The text.
 * @param limit - Most UTF-16 units to keep.
 * @returns The text, shortened if needed.
 */
function truncate(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '').trimEnd();
}
