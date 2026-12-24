'use client';

import { useEffect, useState } from 'react';
import { Box, Stack, Text, LoadingOverlay } from '@mantine/core';

// Rich text editor component (dynamic import to avoid SSR issues)
import dynamic from 'next/dynamic';
const MDEditor = dynamic(() => import('@uiw/react-md-editor'), { 
  ssr: false,
  loading: () => <div>Loading editor...</div>
});

interface RichTextEditorProps {
  initialContent?: string;
  onChange: (content: string) => void;
  placeholder?: string;
  readOnly?: boolean;
  height?: number;
  label?: string;
  description?: string;
  error?: string;
  showStats?: boolean;
  /** On a phone, offer only bold, italic, link and the two lists, and leave out the statistics. */
  compactOnPhones?: boolean;
}

/**
 * Rich Text Editor Component
 * 
 * A reusable markdown editor component for product descriptions and content editing.
 * Based on the BlogEditor but adapted for product use cases.
 * 
 * @param props - RichTextEditorProps
 * @returns JSX.Element
 */
export default function RichTextEditor({ 
  initialContent = '', 
  onChange, 
  readOnly = false,
  height = 300,
  label,
  description,
  error,
  showStats = false,
  compactOnPhones = false
}: RichTextEditorProps) {
  const [content, setContent] = useState(initialContent);
  const [isLoading] = useState(false);

  useEffect(() => {
    setContent(initialContent);
  }, [initialContent]);

  const handleChange = (value: string | undefined) => {
    const newContent = value || '';
    setContent(newContent);
    onChange(newContent);
  };

  const calculateReadingTime = (text: string) => {
    const wordsPerMinute = 200;
    const words = text.replace(/[#*`_~\[\]()]/g, '').split(/\s+/).filter(word => word.length > 0);
    return Math.ceil(words.length / wordsPerMinute);
  };

  return (
    <Box pos="relative" className={compactOnPhones ? 'rte-compact' : undefined}>
      <LoadingOverlay visible={isLoading} />
      
      <Stack gap="sm">
        {/* Label and Description */}
        {label && (
          <Text size="sm" fw={500}>
            {label}
          </Text>
        )}
        {description && (
          <Text size="xs" c="dimmed">
            {description}
          </Text>
        )}

        {/* Markdown Editor */}
        <Box style={{ position: 'relative' }}>
          <MDEditor
            value={content}
            onChange={handleChange}
            preview="edit"
            hideToolbar={readOnly}
            visibleDragbar={false}
            height={height}
            textareaProps={{ 'aria-label': label }}
            data-color-mode="light"
            style={{
              backgroundColor: 'var(--mantine-color-body)',
              borderRadius: '8px',
              border: error ? '1px solid var(--mantine-color-error-filled)' : '1px solid var(--mantine-color-default-border)',
            }}
          />
        </Box>

        {/* Error Message */}
        {error && (
          <Text size="xs" c="var(--danger-text)">
            {error}
          </Text>
        )}

        {/* Editor Statistics */}
        {showStats && (
          <Stack gap="xs" className="rte-stats">
            <Text size="xs" c="dimmed">
              {content.replace(/[#*`_~\[\]()]/g, '').length} characters
            </Text>
            <Text size="xs" c="dimmed">
              ~{calculateReadingTime(content)} min read
            </Text>
          </Stack>
        )}
      </Stack>

      {/* Custom Styles for the markdown editor */}
      <style jsx global>{`
        .w-md-editor {
          background-color: var(--mantine-color-body) !important;
          border: 1px solid var(--mantine-color-default-border) !important;
          border-radius: 8px !important;
        }
        
        .w-md-editor-toolbar {
          background-color: var(--surface-2) !important;
          border-bottom: 1px solid var(--mantine-color-default-border) !important;
          border-radius: 8px 8px 0 0 !important;
        }
        
        .w-md-editor-toolbar button {
          color: var(--mantine-color-text) !important;
          background: transparent !important;
        }
        
        .w-md-editor-toolbar button:hover {
          background-color: var(--surface-2) !important;
        }
        
        .w-md-editor-text-textarea,
        .w-md-editor-text {
          background-color: var(--mantine-color-body) !important;
          color: var(--mantine-color-text) !important;
          font-family: var(--font-geist-sans) !important;
          font-size: 14px !important;
          line-height: 1.6 !important;
          border: none !important;
        }
        
        .w-md-editor-text-textarea::placeholder {
          color: var(--mantine-color-placeholder) !important;
        }
        
        .w-md-editor-preview {
          background-color: var(--mantine-color-body) !important;
          color: var(--mantine-color-text) !important;
        }
        
        .w-md-editor-preview h1,
        .w-md-editor-preview h2,
        .w-md-editor-preview h3,
        .w-md-editor-preview h4,
        .w-md-editor-preview h5,
        .w-md-editor-preview h6 {
          color: var(--mantine-color-text) !important;
        }
        
        .w-md-editor-preview blockquote {
          border-left: 4px solid var(--text-primary) !important;
          background-color: var(--surface-2) !important;
          padding: 12px 16px !important;
          margin: 16px 0 !important;
          color: var(--mantine-color-text) !important;
        }
        
        .w-md-editor-preview code {
          background-color: var(--surface-2) !important;
          padding: 2px 4px !important;
          border-radius: 3px !important;
          color: var(--mantine-color-text) !important;
        }
        
        .w-md-editor-preview pre {
          background-color: var(--surface-2) !important;
          padding: 12px !important;
          border-radius: 6px !important;
          border: 1px solid var(--mantine-color-default-border) !important;
          color: var(--mantine-color-text) !important;
        }
        
        .w-md-editor-preview a {
          color: var(--text-primary) !important;
        }
        
        .w-md-editor-preview a:hover {
          color: var(--text-primary) !important;
        }
        
        .w-md-editor-preview table {
          border-collapse: collapse !important;
          margin: 16px 0 !important;
        }
        
        .w-md-editor-preview table th,
        .w-md-editor-preview table td {
          border: 1px solid var(--mantine-color-default-border) !important;
          padding: 8px 12px !important;
          color: var(--mantine-color-text) !important;
        }
        
        .w-md-editor-preview table th {
          background-color: var(--surface-2) !important;
          font-weight: 600 !important;
        }
        
        @media (max-width: 47.99em) {
          .rte-compact .rte-stats {
            display: none;
          }

          .rte-compact .w-md-editor-toolbar > ul:nth-child(2),
          .rte-compact
            .w-md-editor-toolbar
            > ul:first-child
            > li:not(:has(> button:is([data-name='bold'], [data-name='italic'], [data-name='link'],
              [data-name='unordered-list'], [data-name='ordered-list']))) {
            display: none !important;
          }

          .rte-compact .w-md-editor-toolbar button {
            width: 44px;
            height: 44px;
            padding: 0;
          }

          .rte-compact .w-md-editor-toolbar button svg {
            width: 16px;
            height: 16px;
          }

          /* The typed text and the highlighted copy under it have to stay the same size. */
          .rte-compact .w-md-editor-text-textarea,
          .rte-compact .w-md-editor-text,
          .rte-compact .w-md-editor-text-pre,
          .rte-compact .w-md-editor-text-pre > code {
            font-size: 16px !important;
          }
        }

        /* Dark mode styles */
        [data-mantine-color-scheme="dark"] .w-md-editor {
          background-color: var(--surface-raised) !important;
          border: 1px solid var(--border) !important;
        }
        
        [data-mantine-color-scheme="dark"] .w-md-editor-toolbar {
          background-color: var(--surface-2) !important;
          border-bottom: 1px solid var(--border) !important;
        }
        
        [data-mantine-color-scheme="dark"] .w-md-editor-toolbar button:hover {
          background-color: var(--border-strong) !important;
        }
        
        [data-mantine-color-scheme="dark"] .w-md-editor-text-textarea,
        [data-mantine-color-scheme="dark"] .w-md-editor-text {
          background-color: var(--surface-raised) !important;
          color: var(--text-primary) !important;
        }
        
        [data-mantine-color-scheme="dark"] .w-md-editor-preview {
          background-color: var(--surface-raised) !important;
          color: var(--text-primary) !important;
        }
        
        [data-mantine-color-scheme="dark"] .w-md-editor-preview blockquote {
          background-color: var(--surface-2) !important;
        }
        
        [data-mantine-color-scheme="dark"] .w-md-editor-preview code {
          background-color: var(--surface-2) !important;
        }
        
        [data-mantine-color-scheme="dark"] .w-md-editor-preview pre {
          background-color: var(--surface-2) !important;
          border: 1px solid var(--border) !important;
        }
        
        [data-mantine-color-scheme="dark"] .w-md-editor-preview table th,
        [data-mantine-color-scheme="dark"] .w-md-editor-preview table td {
          border: 1px solid var(--border) !important;
          color: var(--text-primary) !important;
        }
        
        [data-mantine-color-scheme="dark"] .w-md-editor-preview table th {
          background-color: var(--surface-2) !important;
        }
      `}</style>
    </Box>
  );
}