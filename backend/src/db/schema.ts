import type { Generated, GeneratedAlways, JSONColumnType, Selectable } from 'kysely';

export type Role = 'customer' | 'admin';

interface UsersTable {
  id: Generated<string>;
  email: string;
  password_hash: string;
  full_name: string;
  phone: string | null;
  role: Generated<Role>;
  disabled_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

interface PendingRegistrationsTable {
  id: Generated<string>;
  email: string;
  password_hash: string;
  full_name: string;
  phone: string | null;
  token_hash: Buffer;
  expires_at: Date;
  created_at: Generated<Date>;
}

interface SessionsTable {
  id: Generated<string>;
  user_id: string;
  token_hash: Buffer;
  expires_at: Date;
  last_seen_at: Generated<Date>;
  created_at: Generated<Date>;
}

interface PasswordResetTokensTable {
  id: Generated<string>;
  user_id: string;
  token_hash: Buffer;
  expires_at: Date;
  used_at: Date | null;
  created_at: Generated<Date>;
}

interface RateLimitsTable {
  key: Buffer;
  count: number;
  expires_at: Date;
}

export type ProductStatus = 'draft' | 'active' | 'archived';
export type MovementKind =
  | 'initial' | 'addition' | 'reduction' | 'correction' // By an administrator.
  | 'order_reserved' | 'order_released' | 'sale'; // By an order.
export type OrderStatus = 'pending' | 'confirmed' | 'processing' | 'shipped' | 'delivered' | 'cancelled';
export type PaymentStatus = 'unpaid' | 'pending' | 'failed' | 'paid' | 'refund_due' | 'refund_pending' | 'refunded';
export type CancelReason = 'customer' | 'administrator' | 'expired' | 'provider_refund';
export type ReservationStatus = 'held' | 'committed' | 'fulfilled' | 'released';

/** An option a product offers, in display order. */
export interface ProductOption {
  name: string;
  values: string[];
}

export interface Spec {
  label: string;
  value: string;
}

interface CategoriesTable {
  id: Generated<string>;
  name: string;
  slug: string;
  description: Generated<string>;
  image_url: string | null;
  sort_order: Generated<number>;
  is_active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

interface ProductsTable {
  id: Generated<string>;
  category_id: string;
  name: string;
  slug: string;
  short_description: Generated<string>;
  description: Generated<string>;
  status: Generated<ProductStatus>;
  is_featured: Generated<boolean>;
  is_new: Generated<boolean>;
  image_fit: Generated<'cover' | 'contain'>;
  options: JSONColumnType<ProductOption[], string, string>;
  specs: JSONColumnType<Spec[], string, string>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

interface ProductImagesTable {
  id: Generated<string>;
  product_id: string;
  url: string | null;
  storage_key: string | null;
  alt: string;
  sort_order: number;
}

interface ProductVariantsTable {
  id: Generated<string>;
  product_id: string;
  sku: string;
  options: JSONColumnType<Record<string, string>, string, string>;
  options_key: GeneratedAlways<string>;
  price_kobo: number;
  compare_at_price_kobo: number | null;
  /** Physical units. This and reserved_qty change only through inventory.service.ts, which records the movement. */
  on_hand_qty: Generated<number>;
  /** Units on hand that are promised to orders not yet dispatched. */
  reserved_qty: Generated<number>;
  /** on_hand_qty - reserved_qty: what can still be sold. */
  available_qty: GeneratedAlways<number>;
  low_stock_threshold: Generated<number>;
  image_id: string | null;
  is_active: Generated<boolean>;
  sort_order: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

interface InventoryMovementsTable {
  id: Generated<string>;
  variant_id: string;
  kind: MovementKind;
  /** On hand. */
  delta: number;
  qty_before: number;
  qty_after: number;
  reserved_delta: number;
  reserved_before: number;
  reserved_after: number;
  reservation_id: string | null;
  reason: string;
  /** Null when no administrator was involved, such as an order that expired. */
  actor_user_id: string | null;
  created_at: Generated<Date>;
}

interface CartsTable {
  id: Generated<string>;
  user_id: string | null;
  guest_token_hash: Buffer | null;
  expires_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

interface CartItemsTable {
  cart_id: string;
  variant_id: string;
  quantity: number;
  /** For the "price changed" notice only. */
  price_when_added_kobo: number;
  created_at: Generated<Date>;
}

interface CartAddRequestsTable {
  cart_id: string;
  key: string;
  variant_id: string;
  quantity: number;
  created_at: Generated<Date>;
}

interface OrdersTable {
  id: Generated<string>;
  status: Generated<OrderStatus>;
  payment_status: PaymentStatus;
  pay_on_delivery: Generated<boolean>;
  cancel_reason: CancelReason | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

interface OrderItemsTable {
  id: Generated<string>;
  order_id: string;
  variant_id: string;
  quantity: number;
}

interface StockReservationsTable {
  id: Generated<string>;
  order_item_id: string;
  variant_id: string;
  quantity: number;
  status: ReservationStatus;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface Schema {
  users: UsersTable;
  pending_registrations: PendingRegistrationsTable;
  sessions: SessionsTable;
  password_reset_tokens: PasswordResetTokensTable;
  rate_limits: RateLimitsTable;
  categories: CategoriesTable;
  products: ProductsTable;
  product_images: ProductImagesTable;
  product_variants: ProductVariantsTable;
  inventory_movements: InventoryMovementsTable;
  carts: CartsTable;
  cart_items: CartItemsTable;
  cart_add_requests: CartAddRequestsTable;
  orders: OrdersTable;
  order_items: OrderItemsTable;
  stock_reservations: StockReservationsTable;
}

export type UserRow = Selectable<UsersTable>;
export type CategoryRow = Selectable<CategoriesTable>;
export type ProductRow = Selectable<ProductsTable>;
export type ProductImageRow = Selectable<ProductImagesTable>;
export type VariantRow = Selectable<ProductVariantsTable>;
