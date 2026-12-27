// Admin-related TypeScript types
export interface AdminUser {
  id: string;
  storeId: string;
  email: string;
  /**
   * Platform operator. Controls whether the merchant sidebar shows the "Admin" door to
   * `/platform`; it is never the thing that authorises the data behind it — every platform route
   * re-checks `users.is_admin` server-side on each request.
   */
  isAdmin?: boolean;
  /** What an operator must still do before `/platform` answers; `null` when nothing. */
  platformMfa?: 'MFA_REQUIRED' | 'MFA_ENROLL_REQUIRED' | 'REAUTH_REQUIRED' | null;
  /** Where to connect an assistant. `null` hides every mention of it. */
  mcpAddress?: string | null;
  store: {
    id: string;
    name: string;
    slug: string;
    description?: string;
    theme_id: string;
  };
}

/** JSON body returned by `GET /api/admin/auth/verify`. */
export interface AdminVerifyResponse {
  success: boolean;
  data?: {
    user: AdminUser;
  };
  error?: string;
}

export interface AdminContext {
  user: AdminUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  logout: () => Promise<void>;
}

export interface AdminDashboardStats {
  totalProducts: number;
  visibleProducts: number;
  hiddenProducts: number;
  productsWithDiscounts: number;
  totalBlogPosts: number;
  publishedBlogPosts: number;
  draftBlogPosts: number;
  totalCategories: number;
  visibleCategories: number;
  integrations: {
    shipstation: boolean;
    stripe: boolean;
  };
}

export interface AdminNavigationItem {
  id: string;
  label: string;
  href: string;
  icon?: string;
  children?: AdminNavigationItem[];
}

export interface AdminBreadcrumb {
  label: string;
  href?: string;
}

export interface AdminPageProps {
  title: string;
  breadcrumbs?: AdminBreadcrumb[];
  children: React.ReactNode;
}

export interface AdminFormState {
  isLoading: boolean;
  error: string | null;
  success: boolean;
}

export interface AdminTableColumn<T> {
  key: keyof T;
  label: string;
  sortable?: boolean;
  render?: (value: unknown, row: T) => React.ReactNode;
}

export interface AdminTableProps<T> {
  data: T[];
  columns: AdminTableColumn<T>[];
  onRowClick?: (row: T) => void;
  loading?: boolean;
  emptyMessage?: string;
}

export interface AdminModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}

export interface AdminNotification {
  id: string;
  type: 'success' | 'error' | 'warning' | 'info';
  title: string;
  message: string;
  duration?: number;
  actions?: Array<{
    label: string;
    onClick: () => void;
  }>;
}