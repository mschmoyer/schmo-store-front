'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Alert,
  Anchor,
  Button,
  Group,
  List,
  NumberInput,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { IconAlertTriangle, IconInfoCircle } from '@tabler/icons-react';

import { useUnsavedChangesWarning } from '@/components/admin/variants/useUnsavedChangesWarning';
import type { FactSource, PageField, PagePreview } from '@/lib/catalog/page-import/types';

import { copyImages, RequestError, saveDraft } from './api';
import styles from './fromPage.module.css';
import { PageImages } from './PageImages';
import { PagePriceQuestion } from './PagePriceQuestion';
import { PageVariants } from './PageVariants';
import { applyPagePrice, pricedPerVariant, reviewProblem, startReview, toDraft, type Review } from './review';

/** How far to trust a value, by where it came from. */
const SOURCE_NOTE: Record<FactSource, string> = {
  data: 'From the page’s product data.',
  tags: 'From the page’s preview text. Check it.',
  text: 'Guessed from the page’s heading or title. Check it.',
};

/** Props for {@link ReviewForm}. */
export interface ReviewFormProps {
  preview: PagePreview;
  categories: { value: string; label: string }[];
  /** Go back and read another page. */
  onStartOver: () => void;
  onSaved: (product: { id: string; name: string }) => void;
}

/**
 * The page's details, for the merchant to correct before anything is saved.
 *
 * @param props - {@link ReviewFormProps}
 * @returns The form.
 */
export function ReviewForm({
  preview,
  categories,
  onStartOver,
  onSaved,
}: ReviewFormProps): React.ReactElement {
  const { page, storeCurrency, existing } = preview;
  const [untouched] = useState<Review>(() => startReview(preview));
  const [review, setReview] = useState<Review>(untouched);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Copies already made, so that saving again after a problem repeats nothing. */
  const copied = useRef(new Map<string, string>());
  const heading = useRef<HTMLHeadingElement>(null);
  const alert = useRef<HTMLDivElement>(null);

  // The form replaced the link box, which had the focus.
  useEffect(() => heading.current?.focus(), []);
  useEffect(() => {
    if (error) alert.current?.focus();
  }, [error]);
  const dirty = review !== untouched;
  useUnsavedChangesWarning(dirty, 'Leave without saving this product?');

  const change = useCallback((next: (review: Review) => Review) => {
    setReview(next);
    setError(null);
  }, []);
  const set = (fields: Partial<Review>): void => change((before) => ({ ...before, ...fields }));
  const note = (field: PageField): string | undefined => {
    const source = page.sources[field];
    return source && SOURCE_NOTE[source];
  };

  const save = async (): Promise<void> => {
    const problem = reviewProblem(review);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setSaving('Saving');
    try {
      const total = review.imageUrls.length;
      if (total > 0) {
        const { failed, refused } = await copyImages(review.imageUrls, copied.current, (done) =>
          setSaving(`Copying images, ${done} of ${total}`)
        );
        if (failed.length > 0) {
          setReview((before) => ({
            ...before,
            imageUrls: before.imageUrls.filter((url) => !failed.includes(url)),
          }));
          setError(copyProblem(failed.length, refused));
          return;
        }
      }
      setSaving('Saving');
      onSaved(await saveDraft(toDraft(review, page.options, copied.current)));
    } catch (caught) {
      // A copy can be deleted from the library while the form is open. Copy them all afresh next time.
      if (caught instanceof RequestError && caught.status === 422) copied.current.clear();
      setError(caught instanceof RequestError ? caught.message : 'We could not reach the server. Try again.');
    } finally {
      setSaving(null);
    }
  };

  const perVariant = pricedPerVariant(review);
  const amountNote = (box: 'price' | 'cost', otherwise: string): string =>
    perVariant && review.priceUse === box ? 'Each variant keeps the page’s own. This fills any gaps.' : otherwise;

  return (
    <Stack gap="lg">
      <Alert icon={<IconInfoCircle size={16} />} color="gray">
        <Text size="sm">
          Read from{' '}
          <Anchor
            href={page.url}
            target="_blank"
            rel="noopener noreferrer"
            size="sm"
            underline="always"
            className={styles.link}
          >
            {page.url}
          </Anchor>
          . Nothing is saved yet. This becomes a draft that shoppers cannot see until you publish it.
        </Text>
      </Alert>

      {existing && (
        <Alert color="yellow" icon={<IconAlertTriangle size={16} />} title="You may already have this product">
          <Text size="sm">
            <Anchor component={Link} href={`/admin/products/${existing.id}`} size="sm" underline="always">
              {existing.name}
            </Anchor>{' '}
            has the same SKU or barcode. Two products cannot share a SKU.
          </Text>
        </Alert>
      )}

      {page.warnings.length > 0 && (
        <Alert color="yellow" icon={<IconAlertTriangle size={16} />} title="Check these">
          <List size="sm" listStyleType="disc" className={styles.warnings}>
            {page.warnings.map((warning) => (
              <List.Item key={warning}>{warning}</List.Item>
            ))}
          </List>
        </Alert>
      )}

      <Paper withBorder radius="md" p="lg">
        <Stack gap="md">
          <Title order={2} size="h4" ref={heading} tabIndex={-1}>
            Check the details
          </Title>
          <TextInput
            label="Product name"
            description={note('name')}
            required
            maxLength={300}
            value={review.name}
            onChange={(event) => set({ name: event.currentTarget.value })}
          />
          <Textarea
            label="Description"
            description={note('description') ?? 'The page had none we could use.'}
            // Not `autosize`, which throws during render here. See the "Add product" page.
            rows={8}
            maxLength={20_000}
            value={review.description}
            onChange={(event) => set({ description: event.currentTarget.value })}
          />
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <TextInput
              label="Brand"
              description={note('vendor')}
              maxLength={200}
              value={review.vendor}
              onChange={(event) => set({ vendor: event.currentTarget.value })}
            />
            <TextInput
              label="Product type"
              description={note('productType')}
              maxLength={200}
              value={review.productType}
              onChange={(event) => set({ productType: event.currentTarget.value })}
            />
          </SimpleGrid>
          <Select
            label="Category"
            placeholder="Uncategorized"
            data={categories}
            value={review.categoryId}
            onChange={(categoryId) => set({ categoryId })}
            searchable
            clearable
            nothingFoundMessage="No categories yet"
          />
          {!review.useOptions && (
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <TextInput
                label="SKU"
                description={note('sku') ?? 'Left blank, one is made from the name.'}
                maxLength={100}
                value={review.sku}
                onChange={(event) => set({ sku: event.currentTarget.value })}
              />
              <TextInput
                label="Barcode"
                description={note('barcode')}
                maxLength={100}
                value={review.barcode}
                onChange={(event) => set({ barcode: event.currentTarget.value })}
              />
            </SimpleGrid>
          )}
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <NumberInput
              label="Weight"
              description={note('weight')}
              min={0}
              max={99_999}
              value={review.weight}
              onChange={(weight) => set({ weight })}
            />
            <Select
              label="Weight unit"
              description={note('weight')}
              data={['lb', 'oz', 'kg', 'g']}
              allowDeselect={false}
              value={review.weightUnit}
              onChange={(unit) => unit && set({ weightUnit: unit as Review['weightUnit'] })}
            />
          </SimpleGrid>
        </Stack>
      </Paper>

      <Paper withBorder radius="md" p="lg">
        <Stack gap="md">
          <Title order={2} size="h4">
            Price
          </Title>
          <PagePriceQuestion
            price={page.price}
            storeCurrency={storeCurrency}
            value={review.priceUse}
            onChange={(use) => page.price && change((before) => applyPagePrice(before, use, page.price!))}
          />
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <NumberInput
              label="Price"
              description={amountNote('price', 'What a shopper pays. Needed before you can publish.')}
              prefix="$"
              decimalScale={2}
              min={0}
              max={1_000_000}
              value={review.price}
              onChange={(price) => set({ price })}
            />
            <NumberInput
              label="Cost"
              description={amountNote('cost', 'What you pay for it. Shoppers never see this.')}
              prefix="$"
              decimalScale={2}
              min={0}
              max={1_000_000}
              value={review.cost}
              onChange={(cost) => set({ cost })}
            />
          </SimpleGrid>
        </Stack>
      </Paper>

      {page.images.length > 0 && (
        <Paper withBorder radius="md" p="lg">
          <Stack gap="md">
            <div>
              <Title order={2} size="h4">
                Images
              </Title>
              <Text size="sm" c="dimmed">
                Picked images are copied into your library. Only pick ones you are allowed to use, such as
                photos your supplier provides for its sellers.
              </Text>
            </div>
            <PageImages
              images={page.images}
              picked={review.imageUrls}
              onChange={(imageUrls) => set({ imageUrls })}
            />
          </Stack>
        </Paper>
      )}

      {page.options.length > 0 && (
        <Paper withBorder radius="md" p="lg">
          <Stack gap="md">
            <Title order={2} size="h4">
              Options
            </Title>
            <PageVariants review={review} options={page.options} storeCurrency={storeCurrency} onChange={change} />
          </Stack>
        </Paper>
      )}

      {error && (
        <Alert
          ref={alert}
          tabIndex={-1}
          color="red"
          icon={<IconAlertTriangle size={16} />}
          title="Not saved yet"
        >
          {error}
        </Alert>
      )}

      <Text size="xs" c="dimmed">
        Stock starts at 0. Add it, along with dimensions and search details
        {page.options.length === 0 ? ', and any sizes or colors,' : ''} on the product page after saving.
      </Text>
      <Group justify="flex-end">
        <Text size="sm" role="status">
          {saving ?? ''}
        </Text>
        <Button
          variant="default"
          disabled={saving !== null}
          onClick={() => {
            if (!dirty || window.confirm('Discard this product and read another page?')) onStartOver();
          }}
        >
          Read a different page
        </Button>
        <Button loading={saving !== null} onClick={() => void save()}>
          Save draft
        </Button>
      </Group>
    </Stack>
  );
}

/**
 * Say which images are missing and what to do now.
 *
 * @param count - How many were not copied.
 * @param refused - Whether the site turned us away.
 * @returns The message.
 */
function copyProblem(count: number, refused: boolean): string {
  const what = count === 1 ? '1 image' : `${count} images`;
  const why = refused ? `That site does not let us copy its images, so ${what}` : `${what} could not be copied, so`;
  return refused
    ? `${why} ${count === 1 ? 'was' : 'were'} unpicked. Save again without, and upload your own on the product page.`
    : `${why} we unpicked ${count === 1 ? 'it' : 'them'}. Save again without, or pick others.`;
}
