'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Alert, Button, Group, Paper, Stack, Text, TextInput } from '@mantine/core';
import { IconAlertTriangle } from '@tabler/icons-react';

/** Props for {@link LinkForm}. */
export interface LinkFormProps {
  /** Whether a page is being read. */
  reading: boolean;
  /** Why the last page could not be read. */
  error: string | null;
  onRead: (url: string) => void;
}

/**
 * Asks for the page to read.
 *
 * A page that cannot be read leads to the ordinary "Add product" form. There is no second way in: a
 * site that turned us away has given its answer.
 *
 * @param props - {@link LinkFormProps}
 * @returns The form.
 */
export function LinkForm({ reading, error, onRead }: LinkFormProps): React.ReactElement {
  const [url, setUrl] = useState('');

  return (
    <Paper withBorder radius="md" p="lg">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (url.trim()) onRead(url.trim());
        }}
      >
        <Stack gap="md">
          <TextInput
            label="Link to the product page"
            description="A page that shows one product and opens without signing in."
            placeholder="https://supplier.com/products/trail-cap"
            inputMode="url"
            autoComplete="off"
            maxLength={2048}
            required
            value={url}
            onChange={(event) => setUrl(event.currentTarget.value)}
            data-autofocus
          />

          {error && (
            <Alert color="yellow" icon={<IconAlertTriangle size={16} />} title="We could not read that page">
              <Stack gap="sm" align="flex-start">
                <Text size="sm">{error}</Text>
                <Text size="sm">You can still add the product by typing its details in.</Text>
                <Button component={Link} href="/admin/products/new" variant="default" size="xs">
                  Add it by hand
                </Button>
              </Stack>
            </Alert>
          )}

          <Group justify="space-between">
            <Text size="xs" c="dimmed">
              Nothing is saved until you have checked it.
            </Text>
            <Button type="submit" loading={reading} disabled={!url.trim()}>
              Read page
            </Button>
          </Group>
        </Stack>
      </form>
    </Paper>
  );
}
