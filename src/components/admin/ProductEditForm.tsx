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
  Switch,
  Tabs,
  TagsInput,
  Text,
  TextInput,
  Textarea,
  VisuallyHidden
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconDeviceFloppy,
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
import { FIELD_TAB, TABS, fieldId, focusField, type ProductTab } from './productTabs';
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
  product: Product & { has_options?: boolean };
  categories: Array<{ id: string; name: string }>;
  /** The store's suppliers. Inactive ones are offered only where already chosen. */
  suppliers?: Array<{ id: string; name: string; is_active: boolean }>;
  onSave: (updatedProduct: Partial<Product>) => Promise<void>;
  onCancel: () => void;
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
}

/** Points at the tab holding the fields a product with options does not have here. */
function VariantNote({ what, onOpen }: { what: string; onOpen: () => void }): React.ReactElement {
  return (
    <Alert icon={<IconInfoCircle size={16} />} variant="light">
      This product has options. {what} are set per variant on the{' '}
      <Anchor component="button" type="button" size="sm" underline="always" onClick={onOpen}>
        Variants tab
      </Anchor>
      .
    </Alert>
  );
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
  onCancel,
  loading = false,
  errors = NO_ERRORS,
  tab,
  onTabChange,
  variants,
  variantsUnsaved = false,
  analytics
}: ProductEditFormProps) {
  // Form state - User-entered values automatically override integration data
  const [formData, setFormData] = useState({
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
  });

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

  /*
   * Warn before the tab is closed or reloaded with unsaved work.
   *
   * The form already tracked `hasChanges` and rendered "You have unsaved changes. Don't forget to
   * save your work!" — and then let the merchant navigate away without a word, losing the lot.
   * Telling someone they have unsaved changes and then discarding them silently is worse than not
   * mentioning it.
   *
   * `beforeunload` covers closing the tab, reloading, and following an external link. It does not
   * cover the client-side sidebar links; Next's App Router has no supported navigation guard, so
   * those are handled by the link interception below rather than left unhandled.
   */
  useEffect(() => {
    if (!hasChanges) return;

    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      /* Browsers ignore custom text now and show their own wording; assigning is what triggers the
       * prompt at all. */
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasChanges]);

  /*
   * The in-app equivalent: intercept a click on any admin link while there is unsaved work.
   *
   * Capture phase, so it runs before the router's own handler and can stop the navigation.
   */
  useEffect(() => {
    if (!hasChanges) return;

    const intercept = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      const anchor = (event.target as HTMLElement | null)?.closest?.('a[href]');
      if (!anchor) return;

      const href = anchor.getAttribute('href') ?? '';
      /* Only in-app navigations. An external link or a download already goes through
       * `beforeunload`. */
      if (!href.startsWith('/') || href === window.location.pathname) return;

      if (!window.confirm('You have unsaved changes to this product. Leave without saving?')) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    document.addEventListener('click', intercept, true);
    return () => document.removeEventListener('click', intercept, true);
  }, [hasChanges]);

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
    /* On a phone the list scrolls sideways, and the open tab may be off the edge of it. */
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

  const openVariants = () => onTabChange('variants');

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

    // Validate sale price against base price or override price
    const referencePrice = formData.override_price || formData.base_price;
    if (!hasOptions && formData.sale_price && formData.sale_price >= referencePrice) {
      newErrors.sale_price = 'Sale price must be less than the reference price (override or base price)';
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
    <Tabs className={styles.root} value={tab} onChange={(value) => value && onTabChange(value as ProductTab)}>
      <Tabs.List
        ref={listRef}
        className={styles.list}
        aria-label="Product sections"
        data-more-start={more.start || undefined}
        data-more-end={more.end || undefined}
      >
        {TABS.map(({ value, label }) => {
          const count = Object.keys(validationErrors).filter((field) => FIELD_TAB[field] === value).length;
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

      <Box mt="md" className={styles.errors}>
        {/* Form Errors */}
        {Object.keys(errors).length > 0 && (
          <Alert icon={<IconAlertTriangle size={16} />} color="red" variant="light">
            <Stack gap="xs">
              {Object.entries(errors).map(([field, error]) => (
                <Text key={field} size="sm">• {error}</Text>
              ))}
            </Stack>
          </Alert>
        )}
      </Box>

        <Tabs.Panel value="details" pt="md">
          <Stack gap="md">
            {hasOptions && <VariantNote what="SKU and barcode" onOpen={openVariants} />}
            {/* Basic Information */}
            <Card withBorder p="md">
              <Stack gap="md">
                <Text size="md" fw={600}>Basic Information</Text>
            
                <SimpleGrid cols={{ base: 1, sm: hasOptions ? 1 : 2 }}>
                  <TextInput
                    label="Product Name"
                    placeholder="Enter product name"
                    value={formData.name || product.name || ''}
                    onChange={(e) => handleFieldChange('name', e.target.value)}
                    id={fieldId('name')}
                    error={validationErrors.name}
                    description={product.name && !formData.name ? `Using integration value: ${product.name}` : undefined}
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
                </SimpleGrid>

                <Group>
                  <TextInput
                    label="URL Slug"
                    placeholder="product-url-slug"
                    value={formData.slug}
                    onChange={(e) => handleFieldChange('slug', e.target.value)}
                    id={fieldId('slug')}
                    error={validationErrors.slug}
                    required
                    style={{ flex: 1 }}
                  />
                  <Button
                    variant="light"
                    onClick={generateSlug}
                    disabled={!formData.name}
                    mt={24}
                  >
                    Generate
                  </Button>
                </Group>

                <Textarea
                  label="Short Description"
                  placeholder="Brief description for product listings"
                  value={formData.short_description}
                  onChange={(e) => handleFieldChange('short_description', e.target.value)}
                  rows={3}
                />

                <RichTextEditor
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
            <Card withBorder p="md">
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
            <Card withBorder p="md">
              <Stack gap="md">
                <Text size="md" fw={600}>Product Settings</Text>
            
                <Stack gap="sm">
                  <Group justify="space-between">
                    <Box>
                      <Text size="sm" fw={500}>Product Visibility</Text>
                      <Text size="xs" c="dimmed">
                        Make product visible in store
                      </Text>
                    </Box>
                    <Switch
                      checked={formData.is_active}
                      onChange={(e) => handleFieldChange('is_active', e.currentTarget.checked)}
                      color="green"
                      thumbIcon={
                        formData.is_active ? (
                          <IconEye size={12} color="var(--success-text)" />
                        ) : (
                          <IconEyeOff size={12} color="var(--text-secondary)" />
                        )
                      }
                    />
                  </Group>

                  <Group justify="space-between">
                    <Box>
                      <Text size="sm" fw={500}>Featured Product</Text>
                      <Text size="xs" c="dimmed">
                        Show in featured products section
                      </Text>
                    </Box>
                    <Switch
                      checked={formData.is_featured}
                      onChange={(e) => handleFieldChange('is_featured', e.currentTarget.checked)}
                      color="yellow"
                    />
                  </Group>

                  <Group justify="space-between">
                    <Box>
                      <Text size="sm" fw={500}>Digital Product</Text>
                      <Text size="xs" c="dimmed">
                        No physical shipping required
                      </Text>
                    </Box>
                    <Switch
                      checked={formData.is_digital}
                      onChange={(e) => handleFieldChange('is_digital', e.currentTarget.checked)}
                      color="ink"
                    />
                  </Group>
                </Stack>
              </Stack>
            </Card>
          </Stack>
        </Tabs.Panel>

        <Tabs.Panel value="images" pt="md">
          <Stack gap="md">
            {/* Images */}
            <Card withBorder p="md">
              <Stack gap="md">
                <Text size="md" fw={600}>Product Images</Text>
            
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

        <Tabs.Panel value="pricing" pt="md">
          <Stack gap="md">
            {/* Pricing */}
            {hasOptions ? (
              <VariantNote what="Price and cost" onOpen={openVariants} />
            ) : (
              <Card withBorder p="md">
                <Stack gap="md">
                  <Text size="md" fw={600}>Pricing</Text>
            
                  <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }}>
                    <NumberInput
                      label="Price"
                      placeholder="0.00"
                      value={formData.base_price}
                      onChange={(value) => handleFieldChange('base_price', value)}
                      id={fieldId('base_price')}
                      error={validationErrors.base_price}
                      description="Editing this claims it from ShipStation — the sync will not overwrite it"
                      min={0}
                      step={0.01}
                      decimalScale={2}
                      leftSection="$"
                    />
                    <NumberInput
                      label="Override Price"
                      placeholder="Leave empty to use base price"
                      value={formData.override_price || undefined}
                      onChange={(value) => handleFieldChange('override_price', value)}
                      id={fieldId('override_price')}
                      error={validationErrors.override_price}
                      description="Set custom price that overrides integration price"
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
                      description="Temporary promotional price"
                      min={0}
                      step={0.01}
                      decimalScale={2}
                      leftSection="$"
                    />
                    <NumberInput
                      label="Cost Price"
                      placeholder="0.00 (optional)"
                      value={formData.cost_price || undefined}
                      onChange={(value) => handleFieldChange('cost_price', value)}
                      min={0}
                      step={0.01}
                      decimalScale={2}
                      leftSection="$"
                    />
                  </SimpleGrid>

                  {/* Display Price Indicator */}
                  <Alert icon={<IconInfoCircle size={16} />} color="ink" variant="light">
                    <Text size="sm" fw={500}>Customer Display Price: ${Number(formData.override_price || formData.sale_price || formData.base_price || 0).toFixed(2)}</Text>
                    <Text size="xs" c="dimmed">
                      Priority: Override Price → Sale Price → Base Price
                      {formData.override_price && " (Using Override Price)"}
                      {!formData.override_price && formData.sale_price && " (Using Sale Price)"}
                      {!formData.override_price && !formData.sale_price && " (Using Base Price)"}
                    </Text>
                  </Alert>

                  {formData.sale_price && formData.sale_price < (formData.override_price || formData.base_price) && (
                    <Alert icon={<IconInfoCircle size={16} />} color="green" variant="light">
                      Sale discount: {Math.round((((formData.override_price || formData.base_price) - formData.sale_price) / (formData.override_price || formData.base_price)) * 100)}%
                    </Alert>
                  )}
                </Stack>
              </Card>
            )}
          </Stack>
        </Tabs.Panel>

        <Tabs.Panel value="stock" pt="md">
          <Stack gap="md">
            {hasOptions && (
              <VariantNote what="Weight, stock and backorders" onOpen={openVariants} />
            )}
            <Card withBorder p="md">
              <Stack gap="md">
                <Text size="md" fw={600}>Inventory</Text>

                {!hasOptions && (
                  <Group justify="space-between">
                    <Box>
                      <Text size="sm" fw={500}>Track inventory</Text>
                      <Text size="xs" c="dimmed">
                        Count stock for this product and stop it selling when there is none
                      </Text>
                    </Box>
                    <Switch
                      checked={formData.track_inventory}
                      onChange={(e) => handleFieldChange('track_inventory', e.currentTarget.checked)}
                    />
                  </Group>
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
                      <>
                        <Group justify="space-between">
                          <Box>
                            <Text size="sm" fw={500}>Allow backorders</Text>
                            <Text size="xs" c="dimmed">
                              Let customers buy this when it is out of stock
                            </Text>
                          </Box>
                          <Switch
                            checked={formData.allow_backorder}
                            onChange={(e) => handleFieldChange('allow_backorder', e.currentTarget.checked)}
                          />
                        </Group>

                        {/* Stock itself is not editable here. It moves through the inventory page, where a
                            reason is recorded — a quantity typed into a product form cannot say what
                            happened to the units. */}
                        <Alert icon={<IconInfoCircle size={16} />} variant="light">
                          <Text size="sm">
                            Stock levels are changed on the{' '}
                            <Anchor component={Link} href="/admin/inventory" size="sm">
                              inventory page
                            </Anchor>
                            , where each movement records why it happened.
                          </Text>
                        </Alert>
                      </>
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
            <Card withBorder p="md">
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
                  Dimensions are in {formData.dimension_unit || 'in'} and are what carriers quote
                  shipping rates against. A product with none is quoted on a guess.
                </Text>
              </Stack>
            </Card>
          </Stack>
        </Tabs.Panel>

        <Tabs.Panel value="variants" pt="md">
          {variants}
        </Tabs.Panel>

        <Tabs.Panel value="sourcing" pt="md">
          <Stack gap="md">
            <Card withBorder p="md">
              <Stack gap="md">
                <Box>
                  <Text size="md" fw={600}>Sourcing</Text>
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
                      ? 'The supplier page for this product. A variant can have its own link on the Variants tab.'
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

        <Tabs.Panel value="seo" pt="md">
          <Stack gap="md">
            {/* SEO Settings */}
            <Card withBorder p="md">
              <Stack gap="md">
                <Group gap="xs">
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

        <Tabs.Panel value="analytics" pt="md">
          {analytics}
        </Tabs.Panel>

      {/* Variants save on their own and analytics saves nothing, so there the bar shows only when
          product changes are waiting on another tab. */}
      {((tab !== 'variants' && tab !== 'analytics') || hasChanges) && (
        <Group justify="space-between" className={styles.bar} data-unsaved={hasChanges || undefined}>
          <Text size="sm" role="status" c={hasChanges ? undefined : 'dimmed'}>
            {hasChanges
              ? tab === 'variants'
                ? 'Unsaved product changes. Variants save separately, above.'
                : 'You have unsaved changes.'
              : 'All changes saved'}
          </Text>
          <Group gap="sm">
            <Button variant="light" onClick={onCancel} disabled={loading}>
              Cancel
            </Button>
            <Button
              leftSection={<IconDeviceFloppy size={16} />}
              onClick={handleSave}
              loading={loading}
              disabled={!hasChanges}
            >
              Save Changes
            </Button>
          </Group>
        </Group>
      )}
    </Tabs>
  );
}
