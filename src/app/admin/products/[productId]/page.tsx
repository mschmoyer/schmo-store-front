'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  Container,
  Text,
  Breadcrumbs,
  Anchor,
  Group,
  Button,
  Skeleton,
  Alert,
  Modal,
  Stack,
  LoadingOverlay
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconInfoCircle } from '@tabler/icons-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import ProductEditForm from '@/components/admin/ProductEditForm';
import {
  attentionTab,
  focusField,
  parseProductTab,
  revealSection,
  type ProductTab
} from '@/components/admin/productTabs';
import { sectionStatuses } from '@/components/admin/productSummary';
import { ProductHeader } from '@/components/admin/ProductHeader';
import { AttentionList } from '@/components/admin/AttentionList';
import { VariantEditor, uploadedImages } from '@/components/admin/variants';
import ProductAnalytics from '@/components/admin/ProductAnalytics';
import styles from './page.module.css';
import { Product } from '@/types/database';

interface EnhancedProduct extends Product {
  stock_status: 'in_stock' | 'low_stock' | 'out_of_stock' | 'not_tracked';
  needs_attention: string[];
  store_slug: string;
  variant_count: number;
  /** The dearest variant's price; above `effective_price` when the variants differ. */
  price_max: number;
  /** The price a shopper pays: the override where one is set, else the sale price. */
  effective_price: number;
  margin_percent: number | null;
  /** Stock split by the ledger, rather than one number three writers disagreed about. */
  on_hand: number;
  committed: number;
  available: number;
  /** Whether options exist, which makes SKU, price and stock per-variant. */
  has_options: boolean;
  /** Fields the merchant has claimed, which the ShipStation sync will not overwrite. */
  field_locks: string[];
  /** Variants with a supplier page of their own. */
  variant_sourcing: Array<{ id: string; title: string; sourcing_url: string }>;
  sales_data: {
    total_sales: number;
    total_revenue: number;
    total_orders: number;
    gross_profit: number;
    avg_sale_price: number;
    units_30d: number;
    units_90d: number;
    first_sale_date: string | null;
    last_sale_date: string | null;
  };
  /*
   * `analytics` and `inventory_history` are gone. The first was a stub the route returned as
   * `{ rows: [] }` — the wrong shape entirely — which rendered `NaN%` in four places and a red
   * "Needs improvement" verdict computed from `undefined`. The second is replaced by `movements`,
   * which comes from the ledger and records who moved the stock and why.
   */
  movements: Array<{
    id: string;
    reason: string;
    delta: number;
    balance_after: number;
    note: string | null;
    created_at: string;
    location_name: string;
    actor_name: string | null;
  }>;
  category_info?: {
    name: string;
    slug: string;
    description?: string;
  };
  related_products: Array<{
    id: string;
    name: string;
    slug: string;
    base_price: number;
    featured_image_url?: string;
    stock_quantity: number;
  }>;
}

interface ProductEditPageProps {
  params: Promise<{
    productId: string;
  }>;
}

/**
 * Product Edit Page Component
 * 
 * Loads the product and holds what its tabs share. The tabs themselves are in `ProductEditForm`.
 *
 * @param props - ProductEditPageProps
 * @returns The page.
 */
export default function ProductEditPage({ params }: ProductEditPageProps) {
  const router = useRouter();
  
  // State management
  const [product, setProduct] = useState<EnhancedProduct | null>(null);
  const [categories, setCategories] = useState<Array<{ id: string; name: string }>>([]);
  const [suppliers, setSuppliers] = useState<Array<{ id: string; name: string; is_active: boolean }>>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<ProductTab>(() => parseProductTab(searchParams.get('tab')));
  const [variantsUnsaved, setVariantsUnsaved] = useState(false);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [productId, setProductId] = useState<string | null>(null);
  
  // Modal states
  const [deleteModalOpened, { open: openDeleteModal, close: closeDeleteModal }] = useDisclosure(false);

  /**
   * Open a tab and name it in the address, so that a reload or a shared link comes back to it. The
   * entry is replaced: Back should leave the product, not walk through its tabs.
   */
  const openTab = useCallback((next: ProductTab) => {
    setTab(next);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', next);
    window.history.replaceState(null, '', url);
  }, []);

  /**
   * Fetch product data with analytics and related information
   */
  const fetchProduct = useCallback(async (id: string) => {
    setLoading(true);
    setError(null);
    
    try {

      const response = await fetch(`/api/admin/products/${id}`, {
      });
      
      if (!response.ok) {
        if (response.status === 404) {
          throw new Error('Product not found');
        }
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      
      const result = await response.json();
      
      if (!result.success) {
        throw new Error(result.error || 'Failed to fetch product');
      }
      
      setProduct(result.data.product);
      
    } catch (err) {
      console.error('Error fetching product:', err);
      setError(err instanceof Error ? err.message : 'Failed to fetch product');
      notifications.show({
        title: 'Error',
        message: 'Failed to load product details',
        color: 'red'
      });
    } finally {
      setLoading(false);
    }
  }, []);

  /**
   * Read the product again without unmounting the page, so neither editor loses what is typed.
   */
  const refreshProduct = useCallback(async () => {
    if (!productId) return;
    try {
      const response = await fetch(`/api/admin/products/${productId}`);
      const result = await response.json();
      if (response.ok && result.success) setProduct(result.data.product);
    } catch (err) {
      console.error('Error refreshing product:', err);
    }
  }, [productId]);

  /**
   * Fetch categories for form dropdown
   */
  const fetchCategories = useCallback(async () => {
    try {

      const response = await fetch('/api/admin/categories', {
      });
      if (response.ok) {
        const result = await response.json();
        if (result.success) {
          setCategories(result.data || []);
        }
      }
    } catch (err) {
      console.error('Error fetching categories:', err);
    }
  }, []);

  /** Fetch suppliers for the sourcing fields. Without them the rest of the form still works. */
  const fetchSuppliers = useCallback(async () => {
    try {
      const response = await fetch('/api/admin/suppliers');
      const result = await response.json();
      if (response.ok && result.success) setSuppliers(result.data ?? []);
    } catch (err) {
      console.error('Error fetching suppliers:', err);
    }
  }, []);

  /**
   * Save product changes
   */
  const handleSave = async (updatedProduct: Partial<Product>) => {
    if (!productId) return;
    
    setSaving(true);
    setFormErrors({});
    
    try {

      const response = await fetch(`/api/admin/products/${productId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(updatedProduct)
      });
      
      if (!response.ok) {
        const errorData = await response.json();
        if (response.status === 409) {
          // Handle conflict errors (SKU/slug already exists)
          setFormErrors({ [errorData.field || 'general']: errorData.error });
          throw new Error(errorData.error);
        }
        throw new Error(errorData.error || `HTTP error! status: ${response.status}`);
      }
      
      const result = await response.json();
      
      if (!result.success) {
        throw new Error(result.error || 'Failed to save product');
      }
      
      // Update local product data
      if (product) {
        setProduct({
          ...product,
          ...result.data.product
        });
      }
      
      /* The problem list and the header are worked out by the server, so read them again. */
      void refreshProduct();

      notifications.show({
        title: 'Success',
        message: 'Product updated successfully',
        color: 'green'
      });
      
    } catch (err) {
      console.error('Error saving product:', err);
      notifications.show({
        title: 'Error',
        message: err instanceof Error ? err.message : 'Failed to save product',
        color: 'red'
      });
      throw err; // Re-throw to prevent form from resetting
    } finally {
      setSaving(false);
    }
  };

  /**
   * Handle product deletion
   */
  const handleDelete = async () => {
    if (!productId) return;
    
    try {

      const response = await fetch(`/api/admin/products/${productId}`, {
        method: 'DELETE',
      });
      
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Failed to delete product');
      }
      
      notifications.show({
        title: 'Success',
        message: 'Product deleted successfully',
        color: 'green'
      });
      
      router.push('/admin/products');
      
    } catch (err) {
      console.error('Error deleting product:', err);
      notifications.show({
        title: 'Error',
        message: err instanceof Error ? err.message : 'Failed to delete product',
        color: 'red'
      });
    }
    
    closeDeleteModal();
  };

  // Load data on component mount
  useEffect(() => {
    const loadData = async () => {
      const { productId: id } = await params;
      setProductId(id);
      if (id) {
        fetchProduct(id);
        fetchCategories();
        fetchSuppliers();
      }
    };
    loadData();
  }, [params, fetchProduct, fetchCategories, fetchSuppliers]);

  // Show loading state
  if (loading) {
    return (
      <Container size="xl" py="md">
        <Stack gap="md">
          <Skeleton height={40} />
          <Skeleton height={60} />
          <Skeleton height={400} />
        </Stack>
      </Container>
    );
  }

  // Show error state
  if (error || !product) {
    return (
      <Container size="xl" py="md">
        <Alert 
          icon={<IconAlertTriangle size={16} />} 
          title="Error" 
          color="red" 
          variant="light"
        >
          {error || 'Product not found'}
          <Button 
            variant="light" 
            size="sm" 
            mt="sm" 
            onClick={() => router.push('/admin/products')}
          >
            Back to Products
          </Button>
        </Alert>
      </Container>
    );
  }

  const supplierName = suppliers.find((supplier) => supplier.id === product.supplier_id)?.name ?? null;

  return (
    <Container size="xl" py={{ base: 0, sm: 'md' }} className={styles.page}>
      <LoadingOverlay visible={saving} />

      <Breadcrumbs mb="md" className={styles.crumbs}>
        <Anchor component={Link} href="/admin/products">
          Products
        </Anchor>
        <Text>Edit Product</Text>
      </Breadcrumbs>

      <ProductHeader
        product={product}
        sourcing={{
          url: product.sourcing_url ?? null,
          variants: product.variant_sourcing ?? [],
          supplierName,
          onAdd: () => {
            openTab('sourcing');
            /* After the panel has rendered and a closing menu has given focus back. */
            setTimeout(() => focusField('sourcing_url'), 50);
          }
        }}
        onDelete={openDeleteModal}
      />

      <AttentionList
        issues={product.needs_attention}
        onSelect={(issue) => {
          const next = attentionTab(issue, product.has_options);
          openTab(next);
          requestAnimationFrame(() => revealSection(next, 'away'));
        }}
      />

      <ProductEditForm
        product={product}
        categories={categories}
        suppliers={suppliers}
        onSave={handleSave}
        onDiscard={() => setFormErrors({})}
        statuses={sectionStatuses(product, supplierName)}
        loading={saving}
        errors={formErrors}
        tab={tab}
        onTabChange={openTab}
        variantsUnsaved={variantsUnsaved}
        variants={
          <VariantEditor
            productId={product.id}
            images={uploadedImages([product.featured_image_url, ...(product.gallery_images ?? [])])}
            revision={String(product.updated_at)}
            onSaved={refreshProduct}
            onDirtyChange={setVariantsUnsaved}
          />
        }
        analytics={
          <ProductAnalytics
            salesData={product.sales_data}
            movements={product.movements ?? []}
            effectivePrice={Number(product.effective_price) || 0}
            costPrice={product.cost_price === null ? null : Number(product.cost_price)}
            available={Number(product.available) || 0}
          />
        }
      />

      {/* Delete Confirmation Modal */}
      <Modal
        opened={deleteModalOpened}
        onClose={closeDeleteModal}
        title="Delete Product"
        centered
      >
        <Stack gap="md">
          <Alert icon={<IconAlertTriangle size={16} />} color="red" variant="light">
            This action cannot be undone. The product will be permanently removed.
          </Alert>
          
          <Text size="sm">
            Are you sure you want to delete <strong>{product.name}</strong>?
          </Text>
          
          {product.sales_data.total_orders > 0 && (
            <Alert icon={<IconInfoCircle size={16} />} color="orange" variant="light">
              This product has {product.sales_data.total_orders} order(s). 
              Consider unlisting it instead of deleting.
            </Alert>
          )}
          
          <Group justify="flex-end" mt="md">
            <Button variant="light" onClick={closeDeleteModal}>
              Cancel
            </Button>
            <Button color="red" onClick={handleDelete}>
              Delete Product
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Container>
  );
}