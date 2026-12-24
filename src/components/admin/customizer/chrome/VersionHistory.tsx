'use client';

/**
 * The last published versions of whatever is open, and the way back to one.
 *
 * Restoring fills the draft and nothing else, so the preview shows the version while shoppers still
 * see the live one. The panel then offers Publish in the same place: a merchant undoing a bad publish
 * is in a hurry, and that is two clicks without hiding which of them changes the shop.
 */

import * as React from 'react';
import { IconRocket } from '@tabler/icons-react';

import { Badge, Button, Drawer, EmptyState, Spinner } from '@/components/ui';

import { loadVersions, type PublishedVersion } from '../api';
import { versionDocument } from '../state/documents';
import { summariseVersion } from '../state/documentDiff';
import type { CustomizerDoc, PageDetails } from '../state/types';
import styles from './pages.module.css';

export interface VersionHistoryProps {
  opened: boolean;
  onClose: () => void;
  /** The custom page that is open, or undefined on the home page. */
  page?: PageDetails;
  /**
   * Copy a version into the draft.
   * @param id - The version
   * @returns False when it failed, which has been reported already
   */
  onRestore: (id: string) => Promise<boolean>;
  /** Publish what was just restored. */
  onPublish: () => void;
  publishing: boolean;
  /** The shop-wide theme has unpublished changes that publishing this page would leave behind. */
  themeStays: boolean;
}

/**
 * Format a publish time in the merchant's own locale and time zone.
 * @param iso - ISO timestamp
 * @returns Such as "24 Dec 2026, 14:05"
 */
const formatTime = (iso: string): string =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );

/**
 * The version history panel.
 * @param props - {@link VersionHistoryProps}
 * @returns A side panel; its contents exist only while it is open
 */
export function VersionHistory(props: VersionHistoryProps): React.ReactElement {
  const { opened, onClose, page } = props;
  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      size="sm"
      title="Version history"
      description={
        page
          ? `The last ten times "${page.title}" was published.`
          : 'The last ten times your home page, theme and menus were published.'
      }
      overlayProps={{ className: styles.clearOverlay }}
    >
      {opened ? <VersionList {...props} /> : null}
    </Drawer>
  );
}

/**
 * The list inside the panel. Mounted per opening, so it always starts from fresh data.
 * @param props - {@link VersionHistoryProps}
 * @returns The versions, and what to do after restoring one
 */
function VersionList({
  onClose,
  page,
  onRestore,
  onPublish,
  publishing,
  themeStays,
}: VersionHistoryProps): React.ReactElement {
  const [versions, setVersions] = React.useState<PublishedVersion[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [restoring, setRestoring] = React.useState<string | null>(null);
  const [restored, setRestored] = React.useState<string | null>(null);
  const slug = page?.slug;

  React.useEffect(() => {
    let cancelled = false;
    loadVersions(slug).then(
      (result) => !cancelled && setVersions(result.versions),
      (reason: unknown) =>
        !cancelled &&
        setError(reason instanceof Error ? reason.message : 'The history could not be loaded.'),
    );
    return () => {
      cancelled = true;
    };
  }, [slug]);

  const summaries = React.useMemo(() => {
    const docs: CustomizerDoc[] = (versions ?? []).map(({ content }) => versionDocument(content, {}));
    return docs.map((doc, index) => summariseVersion(doc, docs[index + 1] ?? null));
  }, [versions]);

  const restore = async (id: string): Promise<void> => {
    setRestoring(id);
    if (await onRestore(id)) setRestored(id);
    setRestoring(null);
  };

  if (error) return <p className={styles.note}>{error}</p>;
  if (versions === null) {
    return (
      <div className={styles.loading}>
        <Spinner size="md" />
      </div>
    );
  }
  if (versions.length === 0) {
    return (
      <EmptyState
        title="Nothing published yet"
        description="Each time you publish, a copy is kept here so you can go back to it."
      />
    );
  }

  return (
    <>
      <p className={styles.note}>
        Restoring puts a version in your draft, replacing what is there. Undo brings the draft back.
      </p>
      <ol className={styles.versions} aria-label="Published versions">
        {versions.map((version, index) => (
          <li
            key={version.id}
            className={`${styles.version} ${restored === version.id ? styles.versionRestored : ''}`}
          >
            <span className={styles.versionText}>
              <time className={styles.versionTime} dateTime={version.publishedAt}>
                {formatTime(version.publishedAt)}
              </time>
              <span className={styles.versionSummary}>{summaries[index]}</span>
            </span>
            {version.live ? (
              <Badge tone="mint" dot size="sm">
                Live now
              </Badge>
            ) : restored === version.id ? (
              <Badge tone="amber" dot size="sm">
                In your draft
              </Badge>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                loading={restoring === version.id}
                disabled={restoring !== null || publishing}
                aria-label={`Restore the version from ${formatTime(version.publishedAt)}`}
                onClick={() => void restore(version.id)}
              >
                Restore
              </Button>
            )}
          </li>
        ))}
      </ol>

      {restored ? (
        <div className={styles.restoredTray} role="status">
          <p>
            <strong>Restored to your draft.</strong> The preview shows it. Shoppers still see the
            live version until you publish.
            {themeStays ? ' Your unpublished theme changes will stay in the draft.' : ''}
          </p>
          <div className={styles.restoredActions}>
            <Button variant="secondary" size="sm" disabled={publishing} onClick={onClose}>
              Keep editing
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={publishing}
              leftIcon={<IconRocket size={15} aria-hidden="true" />}
              onClick={onPublish}
            >
              Publish this version
            </Button>
          </div>
        </div>
      ) : null}
    </>
  );
}
