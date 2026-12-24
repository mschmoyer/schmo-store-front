'use client';

/**
 * Starting a product from somebody else's product page.
 *
 * Two steps on one route: a link, then everything the page said, open for correction. The page's text
 * lives only in memory until "Save draft".
 */

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button, Stack } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowLeft } from '@tabler/icons-react';

import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { readPage, RequestError } from '@/components/admin/catalog/from-page/api';
import { LinkForm } from '@/components/admin/catalog/from-page/LinkForm';
import { ReviewForm } from '@/components/admin/catalog/from-page/ReviewForm';
import type { PagePreview } from '@/lib/catalog/page-import/types';

/**
 * The import-from-a-page route.
 *
 * @returns The link form, then the review.
 */
export default function ProductFromPage(): React.ReactElement {
  const router = useRouter();
  const [preview, setPreview] = useState<PagePreview | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [categories, setCategories] = useState<{ value: string; label: string }[]>([]);

  useEffect(() => {
    fetch('/api/admin/categories')
      .then((response) => response.json())
      .then((payload) => setCategories(payload.options ?? []))
      .catch(() => setCategories([]));
  }, []);

  const read = useCallback(async (url: string) => {
    setReading(true);
    setError(null);
    try {
      setPreview(await readPage(url));
    } catch (caught) {
      setError(caught instanceof RequestError ? caught.message : 'We could not reach the server. Try again.');
    } finally {
      setReading(false);
    }
  }, []);

  const saved = useCallback(
    (product: { id: string; name: string }) => {
      notifications.show({
        title: 'Draft saved',
        message: `${product.name} is not on your storefront. Publish it when it is ready.`,
        color: 'green',
      });
      router.push(`/admin/products/${product.id}`);
    },
    [router]
  );

  return (
    <Stack gap="lg" maw={860}>
      <AdminPageHeader
        title="Import from a web page"
        description="Give us a link to a product page. We fill in what it says, and you check it before it is saved."
        actions={
          <Button
            variant="subtle"
            leftSection={<IconArrowLeft size={16} />}
            component={Link}
            href="/admin/products"
          >
            Back to products
          </Button>
        }
      />
      {preview ? (
        <ReviewForm
          preview={preview}
          categories={categories}
          onStartOver={() => setPreview(null)}
          onSaved={saved}
        />
      ) : (
        <LinkForm reading={reading} error={error} onRead={(url) => void read(url)} />
      )}
    </Stack>
  );
}
