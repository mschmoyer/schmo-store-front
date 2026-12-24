/**
 * Reading untrusted HTML as a stream of events.
 *
 * Nothing is executed and no resource is loaded. Nesting is capped because every parser searches its
 * stack of open elements when one closes: a few megabytes of tags that never close, followed by tags
 * that were never opened, would otherwise take minutes. Browsers stop at the same depth.
 */

import { Parser } from 'htmlparser2';

/** Deepest nesting read. The rest of a page that goes deeper is ignored. */
const MAX_DEPTH = 512;

/** What to do with each part of the page, in document order. */
export interface HtmlHandler {
  /** An element started. Names are lower-case and entities in attributes are decoded. */
  open: (name: string, attributes: Record<string, string>) => void;
  /** Some text, entities decoded. One run of text can arrive in several pieces. */
  text: (text: string) => void;
  /** An element ended. Called once for every `open`, void and unclosed elements included. */
  close: (name: string) => void;
}

/** Thrown to leave the parser, which has no other way to stop part-way. */
const TOO_DEEP = Symbol('too deep');

/** Elements that start a new line. */
const BLOCKS = new Set([
  'address', 'article', 'blockquote', 'br', 'dd', 'div', 'dl', 'dt', 'figure', 'footer', 'h1', 'h2',
  'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'li', 'ol', 'p', 'pre', 'section', 'table', 'tr', 'ul',
]);

/**
 * Whether an element breaks the line.
 *
 * @param name - The lower-case tag name.
 * @returns True for block elements and `br`.
 */
export function isBlock(name: string): boolean {
  return BLOCKS.has(name);
}

/**
 * Walk through HTML.
 *
 * @param html - The page. Untrusted, and possibly not HTML at all.
 * @param handler - {@link HtmlHandler}
 */
export function walkHtml(html: string, handler: HtmlHandler): void {
  let depth = 0;
  const parser = new Parser({
    onopentag(name, attributes) {
      depth += 1;
      if (depth > MAX_DEPTH) throw TOO_DEEP;
      handler.open(name, attributes);
    },
    ontext: handler.text,
    onclosetag(name) {
      depth -= 1;
      handler.close(name);
    },
  });
  try {
    parser.end(html);
  } catch (error) {
    if (error !== TOO_DEEP) throw error;
  }
}
