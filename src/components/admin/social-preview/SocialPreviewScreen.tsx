'use client';

import * as React from 'react';
import Link from 'next/link';
import { IconEyeOff } from '@tabler/icons-react';

import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { PanelSkeleton } from '@/components/admin/AdminSkeletons';
import { Button } from '@/components/ui';

import { SocialPreviewEditor } from './SocialPreviewEditor';
import { useSocialPreviewData } from './useSocialPreviewData';
import styles from './SocialPreview.module.css';

/**
 * The link preview page: loading, failure, then the editor.
 *
 * @returns The page body.
 */
export function SocialPreviewScreen(): React.ReactElement {
  const { data, failed, reload } = useSocialPreviewData();

  return (
    <>
      <AdminPageHeader
        title="Link preview"
        description="What people see when your store's link is shared in a message, a team chat or a social feed."
      />
      {failed ? (
        <div className={styles.loadError} role="alert">
          <p>Your link preview did not load.</p>
          <Button variant="secondary" size="sm" onClick={reload}>
            Try again
          </Button>
        </div>
      ) : null}
      {data ? (
        <>
          {data.store.isPublic ? null : (
            <p className={styles.notice}>
              <IconEyeOff size={18} aria-hidden="true" />
              <span>
                Your store is not published yet. Its link preview starts working once it is. You can
                make the store public from your <Link href="/admin">Dashboard</Link>.
              </span>
            </p>
          )}
          <SocialPreviewEditor data={data} />
        </>
      ) : failed ? null : (
        <div className={styles.columns}>
          <PanelSkeleton height={460} label="Loading your link preview" />
          <PanelSkeleton height={460} label="Loading the settings" />
        </div>
      )}
    </>
  );
}
