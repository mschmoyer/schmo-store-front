'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Alert,
  Anchor,
  Box,
  Button,
  Card,
  Group,
  NumberInput,
  Select,
  Stack,
  SimpleGrid,
  Tabs,
  TagsInput,
  Text,
  TextInput,
  Textarea,
  VisuallyHidden
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconAlertTriangle,
  IconEye,
  IconEyeOff,
  IconTag,
  IconSeo,
  IconInfoCircle
} from '@tabler/icons-react';
import RichTextEditor from './RichTextEditor';
import ImageGalleryManager from './ImageGalleryManager';
import { parseSourcingUrl } from '@/lib/catalog/sourcing';
import { Product } from '@/types/database';
import { FIELD_TAB, SECTION_START_ID, TABS, fieldId, focusField, type ProductTab } from './productTabs';
import type { SectionStatus } from './productSummary';
import { SaveBar } from './SaveBar';
import { SectionPicker } from './SectionPicker';
import { SettingSwitch } from './SettingSwitch';
import { StockSummary } from './StockSummary';
import { useUnsavedChangesWarning } from './variants/useUnsavedChangesWarning';
import { useScrollEdges } from './useScrollEdges';
import styles from './ProductEditForm.module.css';

interface ImageItem {
  id: string;
  url: string;
  alt?: string;
  title?: string;
  isFeatured?: boolean;
}

const NO_ERRORS: Record<string, string> = {};

/** The product columns the database writes from the variants once a product has options. */
const VARIANT_SUMMARY_FIELDS = [
  'sku',
  'base_price',
  'override_price',
  'sale_price',
  'cost_price',
  'weight',
  'weight_unit',
  'track_inventory',
  'allow_backorder'
] as const;

/** Props for {@link ProductEditForm}. */
export interface ProductEditFormProps {
  product: Product & { has_options?: boolean; available?: number; committed?: number; on_hand?: number };
  categories: Array<{ id: string; name: string }>;
  /** The store's suppliers. Inactive ones are offered only where already chosen. */
  suppliers?: Array<{ id: string; name: string; is_active: boolean }>;
  onSave: (updatedProduct: Partial<Product>) => Promise<void>;
  /** The merchant threw their edits away, so what the server refused no longer applies. */
  onDiscard?: () => void;
  loading?: boolean;
  /** What the server refused, by field. */
  errors?: Record<string, string>;
  /** The open tab. The page holds it, so that an address can name one. */
  tab: ProductTab;
  onTabChange: (tab: ProductTab) => void;
  /** The variant editor, which loads and saves by itself. */
  variants?: React.ReactNode;
  /** Whether the variant editor holds unsaved changes, which its tab then shows. */
  variantsUnsaved?: boolean;
  analytics?: React.ReactNode;
  /** What each section says in the phone's section picker. */
  statuses?: Partial<Record<ProductTab, SectionStatus>>;
}

/** Points at the tab holding the fields a product with options does not have here. */
function VariantNote({ what, onOpen }: { what: string; onOpen: () => void }): React.ReactElement {
  return (
    <Alert icon={<IconInfoCircle size={16} />} variant="light" className={styles.note}>
      This product has options. {what} are set per variant, under{' '}
      <Anchor component="button" type="button" size="sm" underline="always" onClick={onOpen}>
        Variants
      </Anchor>
      .
    </Alert>
  );
}

/** The form's fields as the stored product has them. */
function toFormData(product: ProductEditFormProps['product']) {
  return {
    // Basic Information - These will become override values when user enters data
    name: product.name || '',
    sku: product.sku || '',
    slug: product.slug || '',
    short_description: product.short_description || '',
    long_description: product.long_description || '',
    description_html: product.description_html || product.long_description || '',

    // Pricing
    base_price: product.base_price || 0,
    override_price: product.override_price || null,
    sale_price: product.sale_price || null,
    cost_price: product.cost_price || null,

    // Images
    featured_image_url: product.featured_image_url || '',
    gallery_images: product.gallery_images || [],
    // SEO
    meta_title: product.meta_title || '',
    meta_description: product.meta_description || '',

    // Categories and Tags
    category_id: product.category_id || '',
    tags: product.tags || [],

    // Sourcing
    supplier_id: product.supplier_id || '',
    sourcing_url: product.sourcing_url || '',

    // Shipping — the fields carriers quote rates against, which used to live in a tab that
    // discarded them.
    weight: product.weight ?? null,
    weight_unit: product.weight_unit || 'lb',
    length: product.length ?? null,
    width: product.width ?? null,
    height: product.height ?? null,
    dimension_unit: product.dimension_unit || 'in',

    // Inventory policy. Stock itself is not here: it moves through the ledger with a reason.
    track_inventory: product.track_inventory ?? true,
    low_stock_threshold: product.low_stock_threshold ?? null,
    reorder_point: (product as { reorder_point?: number | null }).reorder_point ?? null,
    lead_time_days: (product as { lead_time_days?: number | null }).lead_time_days ?? null,
    allow_backorder: product.allow_backorder ?? false,

    // Settings
    is_active: product.is_active || false,
    is_featured: product.is_featured || false,
    is_digital: product.is_digital || false
  };
}

/**
 * The product editor's tabs and the form spread across them.
 *
 * It is one form with one save, however many tabs its fields are on. Every panel stays mounted, so
 * switching tabs loses nothing, and a save that fails opens the tab with the first problem and puts
 * the cursor in the field: an error on a tab nobody is looking at is a button that does nothing.
 *
 * @param props - {@link ProductEditFormProps}
 * @returns The tab list, its panels and the save bar.
 */
export default function ProductEditForm({
  product,
  categories,
  suppliers = [],
  onSave,
  onDiscard,
  loading = false,
  errors = NO_ERRORS,
  tab,
  onTabChange,
  variants,
  variantsUnsaved = false,
  analytics,
  statuses = {}
}: ProductEditFormProps) {
  const [formData, setFormData] = useState(() => toFormData(product));
  /* The rich text editor reads its content once, so discarding has to remount it. */
  const [discards, setDiscards] = useState(0);
  const [hasChanges, setHasChanges] = useState(false);
  const hasOptions = product.has_options ?? false;

  /*
   * When options are added or removed, the columns this form edits have been rewritten underneath
   * it. Take the stored values, or the next save would put the old price back.
   */
  const [seenOptions, setSeenOptions] = useState(hasOptions);
  if (seenOptions !== hasOptions) {
    setSeenOptions(hasOptions);
    setFormData(prev => ({
      ...prev,
      sku: product.sku || '',
      base_price: product.base_price || 0,
      override_price: product.override_price || null,
      sale_price: product.sale_price || null,
      cost_price: product.cost_price || null,
      weight: product.weight ?? null,
      weight_unit: product.weight_unit || 'lb',
      track_inventory: product.track_inventory ?? true,
      allow_backorder: product.allow_backorder ?? false,
      sourcing_url: product.sourcing_url || ''
    }));
  }

  useUnsavedChangesWarning(hasChanges, 'You have unsaved changes to this product. Leave without saving?');

  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({});

  /* What the server refused is shown on its field too, until that field is edited. */
  const [seenErrors, setSeenErrors] = useState(errors);
  if (seenErrors !== errors) {
    setSeenErrors(errors);
    setValidationErrors(errors);
  }

  const listRef = useRef<HTMLDivElement>(null);
  const more = useScrollEdges(listRef);
  /** A field to put the cursor in once its tab is showing; a hidden field cannot take focus. */
  const focusNext = useRef<string | null>(null);

  const openFirstProblem = useCallback(
    (problems: Record<string, string>) => {
      const field = Object.keys(FIELD_TAB).find((name) => problems[name]);
      if (!field) return;
      focusNext.current = field;
      onTabChange(FIELD_TAB[field]);
      if (FIELD_TAB[field] === tab) focusField(field);
    },
    [onTabChange, tab]
  );

  useEffect(() => {
    /* In a narrow window the list scrolls sideways, and the open tab may be off the edge of it. */
    const list = listRef.current;
    const open = list?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (list && open) {
      const middle = open.getBoundingClientRect().left - list.getBoundingClientRect().left + open.offsetWidth / 2;
      list.scrollLeft += middle - list.clientWidth / 2;
    }
    if (focusNext.current && FIELD_TAB[focusNext.current] === tab) {
      focusField(focusNext.current);
      focusNext.current = null;
    }
  }, [tab]);

  useEffect(() => {
    openFirstProblem(errors);
    // Only when the server answers, not each time the tab changes afterwards.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [errors]);

  const rootRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);

  /* The variant editor pins its own bar above this one, so it needs to know how tall this is. */
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const publish = () =>
      root.style.setProperty('--product-bar-height', `${(hasChanges && barRef.current?.offsetHeight) || 0}px`);
    publish();
    if (!hasChanges || !barRef.current || typeof ResizeObserver === 'undefined') return;
    const sizes = new ResizeObserver(publish);
    sizes.observe(barRef.current);
    return () => sizes.disconnect();
  }, [hasChanges, tab]);

  const handleDiscard = () => {
    if (!window.confirm('Discard your unsaved changes to this product?')) return;
    setFormData(toFormData(product));
    setValidationErrors({});
    setHasChanges(false);
    setDiscards((count) => count + 1);
    onDiscard?.();
  };

  const errorCounts: Partial<Record<ProductTab, number>> = {};
  for (const field of Object.keys(validationErrors)) {
    const section = FIELD_TAB[field];
    if (section) errorCounts[section] = (errorCounts[section] ?? 0) + 1;
  }
  /* Errors that no field can show. */
  const loose = Object.entries(errors).filter(([field]) => !FIELD_TAB[field]);

  const openVariants = () => onTabChange('variants');
  /** Props every section's panel takes, so a jump can find and focus it. */
  const panel = (value: ProductTab) => ({
    value,
    pt: { base: 4, sm: 'md' },
    className: styles.panel,
    tabIndex: -1,
    'data-section': value
  });

  const handleFieldChange = useCallback((field: string, value: string | number | boolean | null | string[]) => {
    setFormData(prev => ({
      ...prev,
      [field]: value
    }));
    setHasChanges(true);
    
    // Clear validation error for this field
    if (validationErrors[field]) {
      setValidationErrors(prev => {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { [field]: _, ...rest } = prev;
        return rest;
      });
    }
  }, [validationErrors]);

  const handleImageChange = useCallback((images: ImageItem[], featuredImageUrl?: string) => {
    setFormData(prev => ({
      ...prev,
      gallery_images: images.map(img => img.url),
      featured_image_url: featuredImageUrl || images[0]?.url || ''
    }));
    setHasChanges(true);
  }, []);

  const validateForm = () => {
    const newErrors: Record<string, string> = {};

    // Check for product name (either user-entered or from integration)
    const effectiveName = formData.name.trim() || product.name;
    if (!effectiveName) {
      newErrors.name = 'Product name is required';
    }

    if (!hasOptions && !formData.sku.trim()) {
      newErrors.sku = 'SKU is required';
    }

    if (!formData.slug.trim()) {
      newErrors.slug = 'URL slug is required';
    }

    // Check for effective display price
    const effectivePrice = formData.override_price || formData.sale_price || formData.base_price;
    if (!hasOptions && (effectivePrice === null || effectivePrice === undefined || effectivePrice < 0)) {
      newErrors.base_price = 'A valid price must be set (base price, override price, or sale price)';
    }

    // Validate override price if set
    if (!hasOptions && formData.override_price !== null && formData.override_price < 0) {
      newErrors.override_price = 'Override price must be 0 or greater';
    }

    // Against the price alone, as the database checks it. With an override the sale price is unused.
    if (!hasOptions && formData.sale_price && formData.sale_price >= formData.base_price) {
      newErrors.sale_price = 'The sale price must be below the price';
    }

    if (formData.meta_title && formData.meta_title.length > 60) {
      newErrors.meta_title = 'Meta title should be 60 characters or less';
    }

    if (formData.meta_description && formData.meta_description.length > 160) {
      newErrors.meta_description = 'Meta description should be 160 characters or less';
    }

    const sourcing = parseSourcingUrl(formData.sourcing_url);
    if (sourcing.error !== undefined) newErrors.sourcing_url = sourcing.error;

    setValidationErrors(newErrors);
    openFirstProblem(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSave = async () => {
    if (!validateForm()) {
      notifications.show({
        title: 'Validation Error',
        message: 'Please fix the form errors before saving',
        color: 'red'
      });
      return;
    }

    try {
      /*
       * WHAT GETS SENT, AND WHY IT NO LONGER PINS AN OVERRIDE.
       *
       * This used to set `override_name: formData.name` and
       * `override_description: formData.long_description` on *every* save. So changing a price
       * also silently overrode the product's name — and since the route ignored `override_name`
       * entirely and wrote plain `name` instead, the edit was then reverted by the next
       * ShipStation sync. The merchant saw their change, then saw it disappear an hour later.
       *
       * Ownership is per-field now: the API locks whichever fields a save actually touches, and the
       * sync skips locked fields. So the form sends the fields as themselves and nothing is pinned
       * that the merchant did not deliberately edit.
       */
      const saveData: Record<string, unknown> = {
        ...formData,
        sale_price: formData.sale_price || null,
        cost_price: formData.cost_price || null,
        override_price: formData.override_price || null
      };
      if (hasOptions) {
        for (const field of VARIANT_SUMMARY_FIELDS) delete saveData[field];
      }

      await onSave(saveData as Parameters<typeof onSave>[0]);
      setHasChanges(false);
    } catch (error) {
      console.error('Error saving product:', error);
    }
  };

  const generateSlug = () => {
    const slug = formData.name
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '');
    
    handleFieldChange('slug', slug);
  };

  const imageItems: ImageItem[] = formData.gallery_images.map((url, index) => ({
    id: `image-${index}`,
    url,
    alt: `${formData.name} image ${index + 1}`,
    title: `Product image ${index + 1}`,
    isFeatured: url === formData.featured_image_url
  }));

  return (
    <Tabs ref={rootRef} className={styles.root} value={tab} onChange={(value) => value && onTabChange(value as ProductTab)}>
      <Tabs.List
        ref={listRef}
        className={styles.list}
        aria-label="Product sections"
        data-more-start={more.start || undefined}
        data-more-end={more.end || undefined}
      >
        {TABS.map(({ value, label }) => {
          const count = errorCounts[value] ?? 0;
          return (
            <Tabs.Tab key={value} value={value} className={styles.tab}>
              {label}
              {count > 0 && (
                <span className={styles.problem}>
                  {count}
                  <VisuallyHidden> to fix</VisuallyHidden>
                </span>
              )}
              {value === 'variants' && variantsUnsaved && (
                <span className={styles.unsaved}>
                  <VisuallyHidden> (unsaved changes)</VisuallyHidden>
                </span>
              )}
            </Tabs.Tab>
          );
        })}
      </Tabs.List>

      <SectionPicker
        tab={tab}
        onTabChange={onTabChange}
        statuses={statuses}
        errorCounts={errorCounts}
        variantsUnsaved={variantsUnsaved}
      />
      <div id={SECTION_START_ID} className={styles.sectionStart} />

      <Box className={styles.errors}>
        {loose.length > 0 && (
          <Alert icon={<IconAlertTriangle size={16} />} color="red" variant="light" mt="md">
            <Stack gap="xs">
              {loose.map(([field, error]) => (
                <Text key={field} size="sm">{error}</Text>
              ))}
            </Stack>
          </Alert>
        )}
      </Box>

        <Tabs.Panel {...panel('details')}>
          <Stack gap="md">
            {hasOptions && <VariantNote what="SKU and barcode" onOpen={openVariants} />}
            {/* Basic Information */}
            <Card withBorder padding="md" className={styles.card}>
              <Stack gap="md">
                <Text size="md" fw={600} className={styles.wideOnly}>Basic Information</Text>
            
                <TextInput
                  label="Product Name"
                  placeholder="Enter product name"
                  value={formData.name || product.name || ''}
                  onChange={(e) => handleFieldChange('name', e.target.value)}
                  id={fieldId('name')}
                  error={validationErrors.name}
                  description={product.name && !formData.name ? `Using integration value: ${product.name}` : undefined}
                />

                <SettingSwitch
                  label="Visible in store"
                  help="Shoppers can find and buy it"
                  checked={formData.is_active}
                  onChange={(checked) => handleFieldChange('is_active', checked)}
                  color="green"
                  thumbIcon={
                    formData.is_active ? (
                      <IconEye size={12} color="var(--success-text)" />
                    ) : (
                      <IconEyeOff size={12} color="var(--text-secondary)" />
                    )
                  }
                />

                {!hasOptions && (
                  <TextInput
                    label="SKU"
                    placeholder="Enter SKU"
                    value={formData.sku}
                    onChange={(e) => handleFieldChange('sku', e.target.value)}
                    id={fieldId('sku')}
                    error={validationErrors.sku}
                    required
                  />
                )}

                <div className={styles.slugRow}>
                  <TextInput
                    label="URL Slug"
                    placeholder="product-url-slug"
                    value={formData.slug}
                    onChange={(e) => handleFieldChange('slug', e.target.value)}
                    id={fieldId('slug')}
                    error={validationErrors.slug}
                    required
                    className={styles.slugField}
                  />
                  <Button
                    variant="light"
                    onClick={generateSlug}
                    disabled={!formData.name}
                    className={styles.slugButton}
                  >
                    Generate
                  </Button>
                </div>

                <Textarea
                  label="Short Description"
                  placeholder="Brief description for product listings"
                  value={formData.short_description}
                  onChange={(e) => handleFieldChange('short_description', e.target.value)}
                  rows={3}
                />

                <RichTextEditor
                  key={discards}
                  compactOnPhones
                  label="Long Description"
                  description={product.long_description ? 
                    `Custom product description. Integration: ${product.long_description?.substring(0, 100)}${product.long_description?.length > 100 ? '...' : ''}` : 
                    "Detailed product description with rich formatting"
                  }
                  initialContent={formData.description_html}
                  onChange={(content) => {
                    handleFieldChange('description_html', content);
                    handleFieldChange('long_description', content.replace(/<[^>]*>/g, ''));
                  }}
                  height={300}
                  showStats
                />
              </Stack>
            </Card>

            {/* Categories and Tags */}
            <Card withBorder padding="md" className={styles.card}>
              <Stack gap="md">
                <Group gap="xs">
                  <IconTag size={20} />
                  <Text size="md" fw={600}>Categories & Tags</Text>
                </Group>
            
                <Select
                  label="Category"
                  placeholder="Select a category"
                  data={categories.map(cat => ({ value: cat.id, label: cat.name }))}
                  value={formData.category_id}
                  onChange={(value) => handleFieldChange('category_id', value)}
                  clearable
                />
            
                <TagsInput
                  label="Tags"
                  placeholder="Add tags (press Enter to add)"
                  value={formData.tags}
                  onChange={(value) => handleFieldChange('tags', value)}
                  description="Tags help customers find your product"
                />
              </Stack>
            </Card>

            {/* Product Settings */}
            <Card withBorder padding="md" className={styles.card}>
              <Stack gap="md">
                <Text size="md" fw={600}>Product Settings</Text>
            
                <SettingSwitch
                  label="Featured Product"
                  help="Show in featured products section"
                  checked={formData.is_featured}
                  onChange={(checked) => handleFieldChange('is_featured', checked)}
                  color="yellow"
                />
                <SettingSwitch
                  label="Digital Product"
                  help="No physical shipping required"
                  checked={formData.is_digital}
                  onChange={(checked) => handleFieldChange('is_digital', checked)}
                  color="ink"
                />
              </Stack>
            </Card>
          </Stack>
        </Tabs.Panel>

        <Tabs.Panel {...panel('images')}>
          <Stack gap="md">
            {/* Images */}
            <Card withBorder padding="md" className={styles.card}>
              <Stack gap="md">
                <Text size="md" fw={600} className={styles.wideOnly}>Product Images</Text>
            
                <ImageGalleryManager
                  images={imageItems}
                  featuredImageUrl={formData.featured_image_url}
                  onChange={handleImageChange}
                  maxImages={10}
                  label=""
                  description="Upload product images. The first image will be the main product image."
                />
              </Stack>
            </Card>
          </Stack>
        </Tabs.Panel>

        <Tabs.Panel {...panel('pricing')}>
          <Stack gap="md">
            {/* Pricing */}
            {hasOptions ? (
              <VariantNote what="Price and cost" onOpen={openVariants} />
            ) : (
              <Card withBorder padding="md" className={styles.card}>
                <Stack gap="md">
                  <Text size="md" fw={600} className={styles.wideOnly}>Pricing</Text>
            
                  <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }}>
                    <NumberInput
                      label="Price"
                      placeholder="0.00"
                      value={formData.base_price}
                      onChange={(value) => handleFieldChange('base_price', value)}
                      id={fieldId('base_price')}
                      error={validationErrors.base_price}
                      description="Your edit wins over ShipStation."
                      min={0}
                      step={0.01}
                      decimalScale={2}
                      leftSection="$"
                    />
                    <NumberInput
                      label="Override Price"
                      placeholder="0.00 (optional)"
                      value={formData.override_price || undefined}
                      onChange={(value) => handleFieldChange('override_price', value)}
                      id={fieldId('override_price')}
                      error={validationErrors.override_price}
                      description="If set, shoppers pay this."
                      min={0}
                      step={0.01}
                      decimalScale={2}
                      leftSection="$"
                    />
                    <NumberInput
                      label="Sale Price"
                      placeholder="0.00 (optional)"
                      value={formData.sale_price || undefined}
                      onChange={(value) => handleFieldChange('sale_price', value)}
                      id={fieldId('sale_price')}
                      error={validationErrors.sale_price}
                      description="Charged instead of Price."
                      min={0}
                      step={0.01}
                      decimalScale={2}
                      leftSection="$"
                    />
                    <NumberInput
                      label="Cost Price"
                      description="What you pay. Used for margin."
                      placeholder="0.00 (optional)"
                      value={formData.cost_price || undefined}
                      onChange={(value) => handleFieldChange('cost_price', value)}
                      min={0}
                      step={0.01}
                      decimalScale={2}
                      leftSection="$"
                    />
                  </SimpleGrid>

                  <Alert icon={<IconInfoCircle size={16} />} color="ink" variant="light">
                    <Text size="sm" fw={500}>
                      Shoppers pay ${Number(formData.override_price || formData.sale_price || formData.base_price || 0).toFixed(2)}
                    </Text>
                    {Boolean(formData.override_price && formData.sale_price) && (
                      <Text size="sm">The override price wins. The sale price is not used.</Text>
                    )}
                  </Alert>

                  {!formData.override_price && formData.sale_price && formData.sale_price < formData.base_price && (
                    <Alert icon={<IconInfoCircle size={16} />} color="green" variant="light">
                      Sale discount: {Math.round(((formData.base_price - formData.sale_price) / formData.base_price) * 100)}%
                    </Alert>
                  )}
                </Stack>
              </Card>
            )}
          </Stack>
        </Tabs.Panel>

        <Tabs.Panel {...panel('stock')}>
          <Stack gap="md">
            {hasOptions && (
              <VariantNote what="Weight, stock and backorders" onOpen={openVariants} />
            )}
            <Card withBorder padding="md" className={styles.card}>
              <Stack gap="md">
                <Text size="md" fw={600}>Inventory</Text>

                <StockSummary
                  available={product.available ?? 0}
                  committed={product.committed ?? 0}
                  onHand={product.on_hand ?? 0}
                  tracked={product.track_inventory ?? true}
                  sku={product.sku}
                  draft={!product.is_active}
                  onOpenVariants={hasOptions ? openVariants : undefined}
                />

                {!hasOptions && (
                  <SettingSwitch
                    label="Track inventory"
                    help="Count stock for this product and stop it selling when there is none"
                    checked={formData.track_inventory}
                    onChange={(checked) => handleFieldChange('track_inventory', checked)}
                  />
                )}

                {(hasOptions || formData.track_inventory) && (
                  <>
                    <SimpleGrid cols={{ base: 1, sm: 3 }}>
                      <NumberInput
                        label="Low stock threshold"
                        description="Flag this product when available stock reaches it"
                        value={formData.low_stock_threshold ?? undefined}
                        onChange={(value) => handleFieldChange('low_stock_threshold', value)}
                        min={0}
                      />
                      <NumberInput
                        label="Reorder point"
                        description="Raise a purchase order at this level"
                        value={formData.reorder_point ?? undefined}
                        onChange={(value) => handleFieldChange('reorder_point', value)}
                        min={0}
                      />
                      <NumberInput
                        label="Lead time (days)"
                        description="How long the supplier takes"
                        value={formData.lead_time_days ?? undefined}
                        onChange={(value) => handleFieldChange('lead_time_days', value)}
                        min={0}
                      />
                    </SimpleGrid>

                    {!hasOptions && (
                      <SettingSwitch
                        label="Allow backorders"
                        help="Let customers buy this when it is out of stock"
                        checked={formData.allow_backorder}
                        onChange={(checked) => handleFieldChange('allow_backorder', checked)}
                      />
                    )}
                  </>
                )}
              </Stack>
            </Card>

            {/*
              * SHIPPING AND INVENTORY.
              *
              * These fields lived in an "Advanced Settings" tab whose four change handlers were all
              * `console.log`, and whose form had no save button at all — so a merchant could set
              * dimensions, a shipping class, a low-stock threshold and a backorder policy, navigate
              * away, and lose every one of them with no warning. Dimensions in particular are not
              * decoration: they are what ShipStation quotes rates against.
              *
              * They are here because this is the form that saves.
              */}
            <Card withBorder padding="md" className={styles.card}>
              <Stack gap="md">
                <Text size="md" fw={600}>Shipping</Text>

                <SimpleGrid cols={{ base: 2, sm: hasOptions ? 3 : 4 }}>
                  {!hasOptions && (
                    <NumberInput
                      label="Weight"
                      value={formData.weight ?? undefined}
                      onChange={(value) => handleFieldChange('weight', value)}
                      min={0}
                      step={0.01}
                      decimalScale={2}
                      rightSection={
                        <Text size="xs" c="dimmed" pr="xs">
                          {formData.weight_unit || 'lb'}
                        </Text>
                      }
                    />
                  )}
                  <NumberInput
                    label="Length"
                    value={formData.length ?? undefined}
                    onChange={(value) => handleFieldChange('length', value)}
                    min={0}
                    step={0.1}
                    decimalScale={2}
                  />
                  <NumberInput
                    label="Width"
                    value={formData.width ?? undefined}
                    onChange={(value) => handleFieldChange('width', value)}
                    min={0}
                    step={0.1}
                    decimalScale={2}
                  />
                  <NumberInput
                    label="Height"
                    value={formData.height ?? undefined}
                    onChange={(value) => handleFieldChange('height', value)}
                    min={0}
                    step={0.1}
                    decimalScale={2}
                  />
                </SimpleGrid>

                <Text size="xs" c="dimmed">
                  Dimensions are in {formData.dimension_unit === 'cm' ? 'centimetres' : 'inches'} and are what
                  carriers quote shipping rates against. A product with none is quoted on a guess.
                </Text>
              </Stack>
            </Card>
          </Stack>
        </Tabs.Panel>

        <Tabs.Panel {...panel('variants')}>
          {variants}
        </Tabs.Panel>

        <Tabs.Panel {...panel('sourcing')}>
          <Stack gap="md">
            <Card withBorder padding="md" className={styles.card}>
              <Stack gap="md">
                <Box>
                  <Text size="md" fw={600} className={styles.wideOnly}>Sourcing</Text>
                  <Text size="xs" c="dimmed">
                    Where you order or make this product. Only you see this; shoppers never do.
                  </Text>
                </Box>
                <TextInput
                  id={fieldId('sourcing_url')}
                  type="url"
                  label="Sourcing link"
                  placeholder="https://printify.com/app/products/..."
                  description={
                    hasOptions
                      ? 'The supplier page for this product. A variant can have its own link under Variants.'
                      : 'The supplier page for this product. Purchase more, at the top of this page, opens it.'
                  }
                  value={formData.sourcing_url}
                  onChange={(e) => handleFieldChange('sourcing_url', e.target.value)}
                  error={validationErrors.sourcing_url}
                />
                <Select
                  label="Supplier"
                  placeholder="No supplier"
                  data={suppliers
                    .filter((supplier) => supplier.is_active || supplier.id === formData.supplier_id)
                    .map((supplier) => ({
                      value: supplier.id,
                      label: supplier.is_active ? supplier.name : `${supplier.name} (inactive)`
                    }))}
                  value={formData.supplier_id || null}
                  onChange={(value) => handleFieldChange('supplier_id', value || '')}
                  clearable
                  searchable
                  nothingFoundMessage="No suppliers yet"
                  description={
                    <>
                      Add one on the{' '}
                      <Anchor component={Link} href="/admin/suppliers" size="xs">
                        suppliers page
                      </Anchor>
                    </>
                  }
                />
              </Stack>
            </Card>
          </Stack>
        </Tabs.Panel>

        <Tabs.Panel {...panel('seo')}>
          <Stack gap="md">
            {/* SEO Settings */}
            <Card withBorder padding="md" className={styles.card}>
              <Stack gap="md">
                <Group gap="xs" className={styles.wideOnly}>
                  <IconSeo size={20} />
                  <Text size="md" fw={600}>SEO Settings</Text>
                </Group>
            
                <TextInput
                  label="Meta Title"
                  placeholder="SEO title for search engines"
                  value={formData.meta_title}
                  onChange={(e) => handleFieldChange('meta_title', e.target.value)}
                  id={fieldId('meta_title')}
                  error={validationErrors.meta_title}
                  description={`${formData.meta_title.length}/60 characters`}
                />
            
                <Textarea
                  label="Meta Description"
                  placeholder="SEO description for search engines"
                  value={formData.meta_description}
                  onChange={(e) => handleFieldChange('meta_description', e.target.value)}
                  id={fieldId('meta_description')}
                  error={validationErrors.meta_description}
                  description={`${formData.meta_description.length}/160 characters`}
                  rows={3}
                />
              </Stack>
            </Card>
          </Stack>
        </Tabs.Panel>

        <Tabs.Panel {...panel('analytics')}>
          {analytics}
        </Tabs.Panel>

      {/* Variants save on their own and analytics saves nothing, so there the bar shows only when
          product changes are waiting on another tab. */}
      {((tab !== 'variants' && tab !== 'analytics') || hasChanges) && (
        <SaveBar
          ref={barRef}
          hasChanges={hasChanges}
          saving={loading}
          onVariants={tab === 'variants'}
          onSave={handleSave}
          onDiscard={handleDiscard}
        />
      )}
    </Tabs>
  );
}
