import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { FontId } from '@/lib/storefront-theme';

/**
 * The storefront's heading faces, for the card renderer.
 *
 * They are files in this repository because the renderer cannot read the WOFF2 that `next/font` serves,
 * and a card that waited on Google Fonts would fail when Google did. One weight each, bold where the face
 * has it: the renderer does not synthesise others. `next.config.ts` lists the folder so the deployment includes it.
 */

const FOLDER = path.join(process.cwd(), 'src/lib/social-preview/fonts');

export const HEADING_FONT = 'Heading';
export const BODY_FONT = 'Body';

/** Faces never drawn beyond basic Latin. An accented letter comes from the body font. */
const LATIN_ONLY: readonly FontId[] = ['permanent-marker'];

interface CardFont {
  name: string;
  data: Buffer;
  weight: 400;
  style: 'normal';
}

const files = new Map<string, Promise<Buffer>>();

/**
 * Read a font file once per process.
 *
 * @param name - The file name without its extension.
 * @returns Its bytes.
 */
function fontFile(name: string): Promise<Buffer> {
  const known = files.get(name);
  if (known) return known;
  const reading = readFile(path.join(FOLDER, `${name}.woff`));
  // A failed read must not be remembered.
  reading.catch(() => files.delete(name));
  files.set(name, reading);
  return reading;
}

/**
 * The fonts for one card.
 *
 * Both subsets of each face, so an accented name is not half in another typeface. Every font is
 * registered at weight 400, since the file already is the weight we want.
 *
 * @param heading - The theme's heading font.
 * @returns Fonts named {@link HEADING_FONT} and {@link BODY_FONT}.
 */
export async function cardFonts(heading: FontId): Promise<CardFont[]> {
  const wanted: [string, string][] = [
    [HEADING_FONT, `${heading}-latin`],
    ...(LATIN_ONLY.includes(heading)
      ? []
      : [[`${HEADING_FONT} Ext`, `${heading}-latin-ext`] satisfies [string, string]]),
    [BODY_FONT, 'body-latin'],
    [`${BODY_FONT} Ext`, 'body-latin-ext'],
  ];
  return Promise.all(
    wanted.map(async ([name, file]) => ({
      name,
      data: await fontFile(file),
      weight: 400 as const,
      style: 'normal' as const,
    })),
  );
}
