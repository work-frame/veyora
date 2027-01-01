import type { ColumnType, Generated, GeneratedAlways, Insertable, JSONColumnType, Selectable } from 'kysely';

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

interface AdminSignInCodesTable {
  user_id: string;
  encrypted_key: Buffer;
  last_step: number;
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
  | 'order_reserved' | 'order_released' | 'sale' | 'order_returned'; // By an order.
export type OrderStatus = 'pending' | 'confirmed' | 'processing' | 'shipped' | 'delivered' | 'cancelled' | 'returned';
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
  /** Raised by trigger with every change. */
  version: GeneratedAlways<number>;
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
  /** Raised by trigger with every change, also of its images and variants. */
  version: GeneratedAlways<number>;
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

interface AddressesTable {
  id: Generated<string>;
  user_id: string;
  label: string;
  recipient_name: string;
  phone: string;
  street: string;
  landmark: Generated<string>;
  city: string;
  state: string;
  is_default: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type DeliveryEntity = 'state' | 'area' | 'method' | 'rate';
export type DeliveryChangeType = 'created' | 'material' | 'wording' | 'settings';

/** In the four delivery tables, triggers set `version` and write the history. */
interface DeliveryStatesTable {
  state: string;
  is_active: Generated<boolean>;
  version: GeneratedAlways<number>;
  updated_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

interface DeliveryAreasTable {
  id: Generated<string>;
  state: string;
  /** Null for a statewide area. */
  name: string | null;
  covers: Generated<string>;
  is_statewide: Generated<boolean>;
  terms_version: Generated<number>;
  change_note: string | null;
  is_active: Generated<boolean>;
  version: GeneratedAlways<number>;
  updated_by: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

interface DeliveryMethodsTable {
  id: Generated<string>;
  name: string;
  description: Generated<string>;
  sort_order: Generated<number>;
  terms_version: Generated<number>;
  change_note: string | null;
  is_active: Generated<boolean>;
  version: GeneratedAlways<number>;
  updated_by: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

interface DeliveryRatesTable {
  area_id: string;
  method_id: string;
  fee_kobo: number;
  min_days: number;
  max_days: number;
  /** Raised by trigger when the fee or days change. */
  terms_version: GeneratedAlways<number>;
  coverage_note: string | null;
  is_active: Generated<boolean>;
  version: GeneratedAlways<number>;
  updated_by: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Written only by triggers. */
interface DeliveryChangesTable {
  id: GeneratedAlways<string>;
  entity: GeneratedAlways<DeliveryEntity>;
  state: GeneratedAlways<string | null>;
  area_id: GeneratedAlways<string | null>;
  method_id: GeneratedAlways<string | null>;
  version: GeneratedAlways<number>;
  change_type: GeneratedAlways<DeliveryChangeType>;
  change_note: GeneratedAlways<string | null>;
  old_value: GeneratedAlways<Record<string, string | number | boolean | null> | null>;
  new_value: GeneratedAlways<Record<string, string | number | boolean | null>>;
  actor_user_id: GeneratedAlways<string>;
  created_at: GeneratedAlways<Date>;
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
  /** From here to total_kobo, nothing changes once the order is placed, except recorded corrections of the email, phone and address. */
  order_number: string;
  /** Exactly one of these two. */
  user_id: string | null;
  guest_token_hash: Buffer | null;
  request_key: string;
  request_hash: Buffer;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  shipping_street: string;
  shipping_landmark: string;
  shipping_city: string;
  customer_note: string;
  /** Also the state of the address. */
  delivery_state: string;
  delivery_area_id: string;
  delivery_area_name: string;
  delivery_area_covers: string;
  delivery_area_terms: number;
  delivery_method_id: string;
  delivery_method_name: string;
  delivery_method_description: string;
  delivery_method_terms: number;
  delivery_rate_terms: number;
  delivery_min_days: number;
  delivery_max_days: number;
  payment_method: string;
  payment_method_name: string;
  expires_at: Date | null;
  subtotal_kobo: number;
  delivery_fee_kobo: number;
  total_kobo: number;
  carrier_name: Generated<string | null>;
  tracking_number: Generated<string | null>;
  /** Raised by trigger with every change. */
  version: GeneratedAlways<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

interface OrderItemsTable {
  id: Generated<string>;
  order_id: string;
  variant_id: string;
  quantity: number;
  product_name: string;
  sku: string;
  options: JSONColumnType<Record<string, string>>;
  image_url: string | null;
  image_storage_key: string | null;
  unit_price_kobo: number;
  line_total_kobo: GeneratedAlways<number>;
}

export type OrderEventKind =
  | 'placed' | 'status' | 'payment' | 'cancel_requested'
  // Only by administrators:
  | 'dispatch_details' | 'address_corrected' | 'email_corrected' | 'arrangement' | 'note' | 'access_ended' | 'email_resent' | 'restocked';
export type OrderActorKind = 'customer' | 'guest' | 'administrator' | 'system';

/** Append-only. */
interface OrderEventsTable {
  id: Generated<string>;
  order_id: string;
  kind: OrderEventKind;
  from_value: string | null;
  to_value: string | null;
  note: Generated<string>;
  details: ColumnType<Record<string, unknown> | null, string | null | undefined, never>;
  actor_kind: OrderActorKind;
  actor_user_id: string | null;
  created_at: Generated<Date>;
}

export type OrderAccessKind = 'view_link' | 'view_cookie' | 'cancel_link';

/** Guests only. Holds hashes, never tokens. */
interface OrderAccessTable {
  id: GeneratedAlways<number>;
  order_id: string;
  kind: OrderAccessKind;
  token_hash: Buffer;
  created_at: Generated<Date>;
  expires_at: Date;
  first_used_at: Generated<Date | null>;
}

interface OrderEmailsTable {
  id: Generated<string>;
  order_id: string;
  kind: 'order_received' | 'order_cancelled' | 'cancel_link' | 'order_link' | 'order_shipped' | 'delivery_changed' | 'order_returned' | 'shop_new_order';
  /** Null only for 'order_link'. */
  event_id: string | null;
  status: Generated<'due' | 'sent' | 'failed' | 'skipped'>;
  attempts: Generated<number>;
  /** Those made before it was last sent again. */
  attempts_before: Generated<number>;
  next_attempt_at: Generated<Date>;
  last_error: Generated<string | null>;
  created_at: Generated<Date>;
  finished_at: Generated<Date | null>;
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
  admin_sign_in_codes: AdminSignInCodesTable;
  rate_limits: RateLimitsTable;
  categories: CategoriesTable;
  products: ProductsTable;
  product_images: ProductImagesTable;
  product_variants: ProductVariantsTable;
  inventory_movements: InventoryMovementsTable;
  addresses: AddressesTable;
  delivery_states: DeliveryStatesTable;
  delivery_areas: DeliveryAreasTable;
  delivery_methods: DeliveryMethodsTable;
  delivery_rates: DeliveryRatesTable;
  delivery_changes: DeliveryChangesTable;
  carts: CartsTable;
  cart_items: CartItemsTable;
  cart_add_requests: CartAddRequestsTable;
  orders: OrdersTable;
  order_items: OrderItemsTable;
  order_events: OrderEventsTable;
  order_access: OrderAccessTable;
  order_emails: OrderEmailsTable;
  stock_reservations: StockReservationsTable;
}

export type UserRow = Selectable<UsersTable>;
export type CategoryRow = Selectable<CategoriesTable>;
export type ProductRow = Selectable<ProductsTable>;
export type ProductImageRow = Selectable<ProductImagesTable>;
export type AddressRow = Selectable<AddressesTable>;
export type DeliveryStateRow = Selectable<DeliveryStatesTable>;
export type DeliveryAreaRow = Selectable<DeliveryAreasTable>;
export type DeliveryMethodRow = Selectable<DeliveryMethodsTable>;
export type DeliveryRateRow = Selectable<DeliveryRatesTable>;
export type OrderRow = Selectable<OrdersTable>;
export type OrderEmailRow = Selectable<OrderEmailsTable>;
export type OrderItemRow = Selectable<OrderItemsTable>;
export type NewOrderRow = Insertable<OrdersTable>;
export type NewOrderItemRow = Insertable<OrderItemsTable>;
export type VariantRow = Selectable<ProductVariantsTable>;
