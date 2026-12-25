import * as React from 'react';
import { MCP_SCOPES } from '@/lib/mcp/scopes';
import type { Entry } from './content';
import { Inline } from './Inline';
import type { DocsTool } from './tools';
import styles from './DocsParts.module.css';

/**
 * Headings with a sentence or two each, side by side.
 *
 * @param props - The entries, and what to call each heading's level.
 * @returns The list.
 */
export function EntryList({ entries }: { entries: readonly Entry[] }): React.JSX.Element {
  return (
    <ul className={styles.entries}>
      {entries.map(({ title, text }) => (
        <li key={title}>
          <h2>{title}</h2>
          <p>
            <Inline text={text} />
          </p>
        </li>
      ))}
    </ul>
  );
}

/**
 * Sentences as paragraphs.
 *
 * @param props - The sentences.
 * @returns The paragraphs.
 */
export function Paragraphs({ lines }: { lines: readonly string[] }): React.JSX.Element {
  return (
    <div className={styles.prose}>
      {lines.map((line) => (
        <p key={line}>
          <Inline text={line} />
        </p>
      ))}
    </div>
  );
}

/**
 * Every permission, and whether it starts ticked.
 *
 * @returns The table.
 */
export function PermissionTable(): React.JSX.Element {
  return (
    <table className={styles.table}>
      <thead>
        <tr>
          <th scope="col">Permission</th>
          <th scope="col">Ticked at first</th>
        </tr>
      </thead>
      <tbody>
        {Object.entries(MCP_SCOPES).map(([scope, { label, optIn }]) => (
          <tr key={scope}>
            <td>{label}</td>
            <td>{optIn ? 'No' : 'Yes'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Tools, with what each does and needs.
 *
 * @param props - The tools.
 * @returns The table.
 */
export function ToolTable({ tools }: { tools: readonly DocsTool[] }): React.JSX.Element {
  return (
    <table className={`${styles.table} ${styles.stacked}`}>
      <thead>
        <tr>
          <th scope="col">Tool</th>
          <th scope="col">What it does</th>
          <th scope="col">Permission</th>
        </tr>
      </thead>
      <tbody>
        {tools.map((tool) => (
          <tr key={tool.name}>
            <th scope="row">
              {tool.title}
              <code>{tool.name}</code>
            </th>
            <td>
              {tool.summary}
              <q>{tool.example}</q>
            </td>
            <td>{tool.permission}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
