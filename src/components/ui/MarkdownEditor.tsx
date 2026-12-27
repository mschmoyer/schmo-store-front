'use client';

import dynamic from 'next/dynamic';
import type { MDEditorProps } from '@uiw/react-md-editor';
import rehypeSanitize from 'rehype-sanitize';

const MDEditor = dynamic(() => import('@uiw/react-md-editor'), {
  ssr: false,
  loading: () => <div>Loading editor...</div>
});

/** Stable, so the preview is not rebuilt on every keystroke. */
const SAFE_PREVIEW = { rehypePlugins: [rehypeSanitize] };

/**
 * The Markdown editor. Its preview draws any HTML in the text, an `<iframe srcdoc>` included, on the admin's
 * own origin, and the text may have been synced or generated. Use this, never `@uiw/react-md-editor` directly.
 *
 * @param props - As for `MDEditor`.
 * @returns The editor.
 */
export function MarkdownEditor(props: MDEditorProps) {
  return <MDEditor {...props} previewOptions={SAFE_PREVIEW} />;
}
