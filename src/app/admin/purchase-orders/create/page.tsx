'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  Box,
  Title,
  Table,
  Button,
  TextInput,
  Select,
  Group,
  Text,
  Stack,
  Flex,
  Alert,
  Card,
  SimpleGrid,
  NumberInput,
  Textarea,
  Modal,
  ActionIcon,
  Badge,
  Avatar,
  Container,
  Divider,
  Combobox,
  useCombobox,
  Input,
  InputBase
} from '@mantine/core';
import { DateInput } from '@mantine/dates';
import { useDisclosure } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import {
  IconArrowLeft,
  IconPlus,
  IconTrash,
  IconSearch,
  IconCheck,
  IconX,
  IconPackage,
  IconAlertTriangle
} from '@tabler/icons-react';
import { useAdmin } from '@/contexts/AdminContext';
import { useRouter } from 'next/navigation';
import { EmptyState } from '@/components/ui';
import { variantName, type VariantChoice } from '@/lib/inventory/variantLabel';
import table from '@/components/admin/adminTable.module.css';

// Types
/** A row of the inventory endpoint: one variant. */
interface InventoryVariant {
  product_id: string;
  variant_id: string;
  name: string;
  options: VariantChoice[];
  sku: string | null;
  unit_cost: number | null;
  on_hand: number;
  featured_image_url: string | null;
}

/** Something that can be ordered: one variant, identified by `id`. */
interface Product {
  id: string;
  product_id: string;
  name: string;
  sku: string;
  /* What the product costs *us*. A purchase order is priced in this, not in retail. */
  cost_price: number | null;
  stock_quantity: number;
  featured_image_url: string;
}

/** A supplier, as the suppliers endpoint returns it. */
interface Supplier {
  id: string;
  name: string;
  payment_terms?: string | null;
}

interface PurchaseOrderItem {
  id: string;
  product_id: string;
  variant_id: string;
  product_name: string;
  product_sku: string;
  quantity: number;
  unit_cost: number;
  total_cost: number;
}

interface CreatePurchaseOrderForm {
  /*
   * The supplier's id, not their name.
   *
   * This was a free-text field posting `supplier: "<whatever was typed>"` while the route requires
   * `supplier_id`, so **Create Purchase Order could never create a purchase order** — every attempt
   * ended in a 400. It also meant the PO was disconnected from the Suppliers list, so the supplier's
   * payment terms and lead time were unreachable from the order that needed them.
   */
  supplier_id: string;
  // Mantine v8 date inputs work with 'yyyy-MM-dd' strings rather than Date objects.
  order_date: string | null;
  expected_delivery: string | null;
  notes: string;
  items: PurchaseOrderItem[];
}

/**
 * Purchase Order Creation Page Component
 * 
 * Allows users to create new purchase orders by:
 * - Selecting supplier and dates
 * - Adding products with quantities and unit costs
 * - Calculating totals automatically
 * - Submitting the purchase order
 * 
 * @returns JSX.Element
 */
export default function CreatePurchaseOrderPage() {
  const router = useRouter();
  const { isAuthenticated } = useAdmin();
  
  // State management
  const [products, setProducts] = useState<Product[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  
  // Form state
  const [form, setForm] = useState<CreatePurchaseOrderForm>({
    supplier_id: '',
    order_date: new Date().toISOString().split('T')[0],
    expected_delivery: null,
    notes: '',
    items: []
  });
  
  // Product search
  const [productSearch, setProductSearch] = useState('');
  
  // Modals
  const [productModalOpened, { open: openProductModal, close: closeProductModal }] = useDisclosure(false);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [itemQuantity, setItemQuantity] = useState(1);
  const [itemUnitCost, setItemUnitCost] = useState(0);
  
  // Combobox for product selection
  const combobox = useCombobox({
    onDropdownClose: () => combobox.resetSelectedOption(),
  });
  
  /**
   * Fetch products for selection
   */
  /**
   * The store's suppliers, for the picker.
   *
   * A purchase order is an order placed with someone, and the route requires that someone to exist
   * — this page used to collect a name as free text, which is why it could never submit.
   */
  const fetchSuppliers = useCallback(async () => {
    try {
      const response = await fetch('/api/admin/suppliers?active_only=true', {
      });
      const payload = await response.json();
      const rows = payload?.data?.suppliers ?? payload?.suppliers ?? payload?.data ?? [];
      setSuppliers(Array.isArray(rows) ? rows : []);
    } catch {
      setSuppliers([]);
    }
  }, []);

  /* One choice per variant, searched on the server so a large catalogue is all reachable. */
  const fetchProducts = useCallback(async (search: string) => {
    setLoading(true);
    setError(null);
    
    try {
      const query = new URLSearchParams({ limit: '100', sort_by: 'name' });
      if (search.trim()) query.set('search', search.trim());

      const response = await fetch(`/api/admin/inventory?${query.toString()}`);
      
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      
      const result = await response.json();
      
      if (!result.success) {
        throw new Error(result.error || 'Failed to fetch products');
      }
      
      const rows: InventoryVariant[] = result.data.items || [];
      setProducts(
        rows.map((row) => ({
          id: row.variant_id,
          product_id: row.product_id,
          name: variantName(row.name, row.options),
          sku: row.sku ?? '',
          cost_price: row.unit_cost,
          stock_quantity: row.on_hand,
          featured_image_url: row.featured_image_url ?? ''
        }))
      );
      
    } catch (err) {
      console.error('Error fetching products:', err);
      setError(err instanceof Error ? err.message : 'Failed to fetch products');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isAuthenticated) return;
    const timer = setTimeout(() => void fetchProducts(productSearch), productSearch ? 250 : 0);
    return () => clearTimeout(timer);
  }, [isAuthenticated, productSearch, fetchProducts]);
  
  /* A link from the stock grid ("Order more") names the SKU: open the picker already narrowed. */
  useEffect(() => {
    const sku = new URLSearchParams(window.location.search).get('sku');
    if (sku) {
      setProductSearch(sku);
      openProductModal();
    }
  }, [openProductModal]);
  
  /**
   * Add item to purchase order
   */
  const addItemToPurchaseOrder = (product: Product, quantity: number, unitCost: number) => {
    const existingItemIndex = form.items.findIndex(item => item.variant_id === product.id);
    
    if (existingItemIndex >= 0) {
      // Update existing item
      const updatedItems = [...form.items];
      updatedItems[existingItemIndex] = {
        ...updatedItems[existingItemIndex],
        quantity: updatedItems[existingItemIndex].quantity + quantity,
        unit_cost: unitCost,
        total_cost: (updatedItems[existingItemIndex].quantity + quantity) * unitCost
      };
      setForm(prev => ({ ...prev, items: updatedItems }));
    } else {
      // Add new item
      const newItem: PurchaseOrderItem = {
        id: `temp-${Date.now()}`,
        product_id: product.product_id,
        variant_id: product.id,
        product_name: product.name,
        product_sku: product.sku,
        quantity,
        unit_cost: unitCost,
        total_cost: quantity * unitCost
      };
      setForm(prev => ({ ...prev, items: [...prev.items, newItem] }));
    }
    
    // Reset modal state
    setSelectedProduct(null);
    setItemQuantity(1);
    setItemUnitCost(0);
    closeProductModal();
  };
  
  /**
   * Remove item from purchase order
   */
  const removeItem = (itemId: string) => {
    setForm(prev => ({
      ...prev,
      items: prev.items.filter(item => item.id !== itemId)
    }));
  };
  
  /**
   * Update item quantity or unit cost
   */
  const updateItem = (itemId: string, field: 'quantity' | 'unit_cost', value: number) => {
    setForm(prev => ({
      ...prev,
      items: prev.items.map(item => {
        if (item.id === itemId) {
          const updatedItem = { ...item, [field]: value };
          updatedItem.total_cost = updatedItem.quantity * updatedItem.unit_cost;
          return updatedItem;
        }
        return item;
      })
    }));
  };
  
  /**
   * Calculate totals
   */
  const calculateTotals = () => {
    const subtotal = form.items.reduce((sum, item) => sum + item.total_cost, 0);
    const taxAmount = 0; // TODO: Calculate tax if needed
    const shippingAmount = 0; // TODO: Calculate shipping if needed
    const total = subtotal + taxAmount + shippingAmount;
    
    return { subtotal, taxAmount, shippingAmount, total };
  };
  
  /**
   * Submit purchase order
   */
  const submitPurchaseOrder = async () => {
    // Validation
    if (!form.supplier_id) {
      notifications.show({
        title: 'Validation Error',
        message: 'Supplier is required',
        color: 'red'
      });
      return;
    }
    
    if (!form.order_date) {
      notifications.show({
        title: 'Validation Error',
        message: 'Order date is required',
        color: 'red'
      });
      return;
    }
    
    if (form.items.length === 0) {
      notifications.show({
        title: 'Validation Error',
        message: 'At least one item is required',
        color: 'red'
      });
      return;
    }
    
    setSubmitting(true);
    
    try {

      /* The shape the route actually accepts. It was posting `supplier` where `supplier_id` is
       * required, and lines with no SKU where a SKU is required — two independent contract
       * mismatches, each of which alone made this button impossible to succeed with. */
      const requestBody = {
        supplier_id: form.supplier_id,
        order_date: form.order_date,
        expected_delivery: form.expected_delivery ?? undefined,
        notes: form.notes,
        items: form.items.map(item => ({
          product_id: item.product_id,
          variant_id: item.variant_id,
          product_sku: item.product_sku,
          product_name: item.product_name,
          quantity: item.quantity,
          unit_cost: item.unit_cost
        }))
      };

      const response = await fetch('/api/admin/purchase-orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(requestBody)
      });
      
      /* Read the body before deciding. Throwing on `!response.ok` discarded the server's own
       * sentence — "Choose a supplier for this purchase order" — and showed the merchant
       * "HTTP error! status: 400", which tells them nothing they can act on. */
      const result = await response.json().catch(() => ({}));

      if (!response.ok || !result.success) {
        throw new Error(
          result.error || `Could not create the purchase order (${response.status})`
        );
      }
      
      notifications.show({
        title: 'Success',
        message: 'Purchase order created successfully',
        color: 'green'
      });
      
      // Redirect to purchase order detail page
      router.push(`/admin/purchase-orders/${result.data.purchase_order.id}`);
      
    } catch (err) {
      console.error('Error creating purchase order:', err);
      notifications.show({
        title: 'Error',
        message: err instanceof Error ? err.message : 'Failed to create purchase order',
        color: 'red'
      });
    } finally {
      setSubmitting(false);
    }
  };
  
  /**
   * Format currency values
   */
  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD'
    }).format(amount);
  };
  
  // Fetch products on component mount
  useEffect(() => {
    if (isAuthenticated) {
      fetchSuppliers();
    }
  }, [isAuthenticated, fetchSuppliers]);
  
  const totals = calculateTotals();
  
  return (
    <Container size="lg">
      {/* Header */}
      <Flex justify="space-between" align="center" mb="xl">
        <Group>
          <ActionIcon
            variant="light"
            size="lg"
            onClick={() => router.push('/admin/purchase-orders')}
          >
            <IconArrowLeft size={20} />
          </ActionIcon>
          <Box>
            <Title order={1} mb="xs">
              Create Purchase Order
            </Title>
            <Text c="dimmed" size="sm">
              Create a new purchase order to track inventory restocking
            </Text>
          </Box>
        </Group>
        
        <Group>
          <Button
            variant="light"
            leftSection={<IconX size={16} />}
            onClick={() => router.push('/admin/purchase-orders')}
          >
            Cancel
          </Button>
          <Button
            leftSection={<IconCheck size={16} />}
            onClick={submitPurchaseOrder}
            loading={submitting}
            disabled={form.items.length === 0 || !form.supplier_id || !form.order_date}
          >
            Create Purchase Order
          </Button>
        </Group>
      </Flex>
      
      {error && (
        <Alert 
          icon={<IconAlertTriangle size={16} />} 
          title="Error" 
          color="red" 
          variant="light"
          mb="md"
        >
          {error}
        </Alert>
      )}
      
      {/* Form */}
      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="lg" mb="xl">
        <Card withBorder p="lg">
          <Stack>
            <Title order={3} mb="md">Purchase Order Details</Title>
            
            <Select
              label="Supplier"
              placeholder={suppliers.length ? 'Choose a supplier' : 'No suppliers yet'}
              description={
                suppliers.length
                  ? 'Their terms and lead time come with the order.'
                  : 'Add a supplier first — a purchase order is an order placed with someone.'
              }
              data={suppliers.map((supplier) => ({ value: supplier.id, label: supplier.name }))}
              value={form.supplier_id || null}
              onChange={(value) => setForm(prev => ({ ...prev, supplier_id: value ?? '' }))}
              searchable
              required
              nothingFoundMessage="No supplier by that name"
            />
            
            <DateInput
              label="Order Date"
              placeholder="Select order date"
              value={form.order_date}
              onChange={(date) => setForm(prev => ({ ...prev, order_date: date }))}
              required
            />
            
            <DateInput
              label="Expected Delivery"
              placeholder="Select expected delivery date"
              value={form.expected_delivery}
              onChange={(date) => setForm(prev => ({ ...prev, expected_delivery: date }))}
            />
            
            <Textarea
              label="Notes"
              placeholder="Add any notes about this purchase order..."
              value={form.notes}
              onChange={(e) => setForm(prev => ({ ...prev, notes: e.target.value }))}
              minRows={3}
            />
          </Stack>
        </Card>
        
        <Card withBorder p="lg">
          <Stack>
            <Title order={3} mb="md">Order Summary</Title>
            
            <Group justify="space-between">
              <Text fw={500}>Subtotal:</Text>
              <Text>{formatCurrency(totals.subtotal)}</Text>
            </Group>
            
            <Group justify="space-between">
              <Text fw={500}>Tax:</Text>
              <Text>{formatCurrency(totals.taxAmount)}</Text>
            </Group>
            
            <Group justify="space-between">
              <Text fw={500}>Shipping:</Text>
              <Text>{formatCurrency(totals.shippingAmount)}</Text>
            </Group>
            
            <Divider />
            
            <Group justify="space-between">
              <Text fw={700} size="lg">Total:</Text>
              <Text fw={700} size="lg">{formatCurrency(totals.total)}</Text>
            </Group>
            
            <Divider />
            
            <Group justify="space-between">
              <Text fw={500}>Items:</Text>
              <Text>{form.items.length} items</Text>
            </Group>
          </Stack>
        </Card>
      </SimpleGrid>
      
      {/* Items Section */}
      <Card withBorder p="lg" mb="xl">
        <Group justify="space-between" mb="md">
          <Title order={3}>Items</Title>
          <Button
            leftSection={<IconPlus size={16} />}
            onClick={openProductModal}
            disabled={loading}
          >
            Add Product
          </Button>
        </Group>
        
        {form.items.length > 0 ? (
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Product</Table.Th>
                <Table.Th className={table.numeric}>Quantity</Table.Th>
                <Table.Th className={table.numeric}>Unit cost</Table.Th>
                <Table.Th className={table.numeric}>Total</Table.Th>
                <Table.Th>Actions</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {form.items.map((item) => (
                <Table.Tr key={item.id}>
                  <Table.Td>
                    <Stack gap="xs">
                      <Text fw={500}>{item.product_name}</Text>
                      <Text component="span" className={table.code}>{item.product_sku}</Text>
                    </Stack>
                  </Table.Td>
                  
                  <Table.Td>
                    <NumberInput
                      value={item.quantity}
                      onChange={(value) => updateItem(item.id, 'quantity', Number(value) || 0)}
                      min={1}
                      size="sm"
                      w={80}
                      aria-label={`Quantity of ${item.product_name}`}
                    />
                  </Table.Td>
                  
                  <Table.Td>
                    <NumberInput
                      value={item.unit_cost}
                      onChange={(value) => updateItem(item.id, 'unit_cost', Number(value) || 0)}
                      min={0}
                      step={0.01}
                      decimalScale={2}
                      fixedDecimalScale
                      prefix="$"
                      size="sm"
                      w={120}
                      aria-label={`Unit cost of ${item.product_name}`}
                    />
                  </Table.Td>
                  
                  <Table.Td className={table.numeric}>
                    <Text fw={500}>{formatCurrency(item.total_cost)}</Text>
                  </Table.Td>
                  
                  <Table.Td>
                    <ActionIcon
                      variant="light"
                      color="red"
                      aria-label={`Remove ${item.product_name}`}
                      onClick={() => removeItem(item.id)}
                    >
                      <IconTrash size={16} />
                    </ActionIcon>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        ) : (
          <EmptyState
            compact
            titleAs="p"
            title="No line items yet"
            description="Add the products you want to restock and their quantities. Totals update as you go."
          />
        )}
      </Card>
      
      {/* Product Selection Modal */}
      <Modal 
        opened={productModalOpened} 
        onClose={closeProductModal} 
        title="Add Product to Purchase Order"
        size="lg"
      >
        <Stack>
          <Text size="sm" c="dimmed">
            Search and select a product to add to your purchase order
          </Text>
          
          <Combobox
            store={combobox}
            onOptionSubmit={(val) => {
              const product = products.find(p => p.id === val);
              if (product) {
                setSelectedProduct(product);
                /*
                 * The recorded cost, not the retail price.
                 *
                 * This defaulted to `base_price`, so adding a keyboard that costs $85.86 and sells
                 * for $159.00 produced a line at $159.00 and a purchase order valued at retail —
                 * which then poisons the receipt's moving-average cost and every margin figure
                 * downstream. Zero when there is no cost on file, because a merchant typing the
                 * real number is better than one silently accepting a wrong one.
                 */
                setItemUnitCost(Number(product.cost_price) || 0);
                combobox.closeDropdown();
              }
            }}
          >
            <Combobox.Target>
              <InputBase
                component="button"
                type="button"
                pointer
                rightSection={<IconSearch size={16} />}
                onClick={() => combobox.toggleDropdown()}
                rightSectionPointerEvents="none"
                multiline
              >
                {selectedProduct ? (
                  <Group gap="sm">
                    <Avatar src={selectedProduct.featured_image_url} size="sm" radius="sm">
                      <IconPackage size={16} />
                    </Avatar>
                    <Stack gap={0}>
                      <Text fw={500} size="sm">{selectedProduct.name}</Text>
                      <Text size="xs" c="dimmed">SKU: {selectedProduct.sku}</Text>
                    </Stack>
                  </Group>
                ) : (
                  <Input.Placeholder>Search products...</Input.Placeholder>
                )}
              </InputBase>
            </Combobox.Target>
            
            <Combobox.Dropdown>
              <Combobox.Search
                value={productSearch}
                onChange={(event) => setProductSearch(event.currentTarget.value)}
                placeholder="Search products..."
              />
              <Combobox.Options>
                {products.length > 0 ? (
                  products.map((product) => (
                    <Combobox.Option value={product.id} key={product.id}>
                      <Group gap="sm">
                        <Avatar src={product.featured_image_url} size="sm" radius="sm">
                          <IconPackage size={16} />
                        </Avatar>
                        <Stack gap={0}>
                          <Text fw={500} size="sm">{product.name}</Text>
                          <Text size="xs" c="dimmed">
                            SKU: {product.sku} • Stock: {product.stock_quantity} • cost{' '}
                            {product.cost_price ? `$${product.cost_price}` : 'not recorded'}
                          </Text>
                        </Stack>
                      </Group>
                    </Combobox.Option>
                  ))
                ) : (
                  <Combobox.Empty>No products found</Combobox.Empty>
                )}
              </Combobox.Options>
            </Combobox.Dropdown>
          </Combobox>
          
          {selectedProduct && (
            <Stack gap="sm">
              <Divider />
              <Group justify="space-between">
                <Text fw={500}>Selected Product:</Text>
                <Badge variant="light">{selectedProduct.name}</Badge>
              </Group>
              
              <SimpleGrid cols={2}>
                <NumberInput
                  label="Quantity"
                  value={itemQuantity}
                  onChange={(value) => setItemQuantity(Number(value) || 1)}
                  min={1}
                />
                
                <NumberInput
                  label="Unit Cost"
                  value={itemUnitCost}
                  onChange={(value) => setItemUnitCost(Number(value) || 0)}
                  min={0}
                  step={0.01}
                  decimalScale={2}
                  fixedDecimalScale
                  prefix="$"
                />
              </SimpleGrid>
              
              <Group justify="space-between">
                <Text fw={500}>Total Cost:</Text>
                <Text fw={700} size="lg">{formatCurrency(itemQuantity * itemUnitCost)}</Text>
              </Group>
            </Stack>
          )}
          
          <Group justify="flex-end" mt="md">
            <Button variant="light" onClick={closeProductModal}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (selectedProduct) {
                  addItemToPurchaseOrder(selectedProduct, itemQuantity, itemUnitCost);
                }
              }}
              disabled={!selectedProduct || itemQuantity <= 0 || itemUnitCost <= 0}
            >
              Add to Purchase Order
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Container>
  );
}