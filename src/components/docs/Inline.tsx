import * as React from 'react';

/** `**bold**`, `` `code` `` or `[words](address)`. */
const MARK = /\*\*(.+?)\*\*|`(.+?)`|\[(.+?)\]\((.+?)\)/g;

export interface InlineProps {
  /** One of our own sentences. Never something a visitor typed: links are drawn as written. */
  text: string;
}

/**
 * Draw the three bits of Markdown the docs use, so a page and its `.md` version share one string.
 *
 * @param props - {@link InlineProps}
 * @returns The sentence, marked up.
 */
export function Inline({ text }: InlineProps): React.JSX.Element {
  const parts: React.ReactNode[] = [];
  let from = 0;
  for (const match of text.matchAll(MARK)) {
    const [whole, bold, code, words, href] = match;
    parts.push(text.slice(from, match.index));
    if (bold) parts.push(<strong key={match.index}>{bold}</strong>);
    else if (code) parts.push(<code key={match.index}>{code}</code>);
    else
      parts.push(
        <a key={match.index} href={href} {...(href.startsWith('http') && { target: '_blank', rel: 'noopener noreferrer' })}>
          {words}
        </a>
      );
    from = match.index + whole.length;
  }
  parts.push(text.slice(from));
  return <>{parts}</>;
}
