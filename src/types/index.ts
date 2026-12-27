import type { PriceTrace } from '@/server/domains/pricing/domain/types';
import type { InventoryKind } from '@/lib/inventory-kind';

export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string;
  imageUrl?: string;
  isActive: boolean;
  displayOrder: number;
  /** The category this sits under, or null for a top-level one. */
  parentId?: string | null;
  /** Customs (HS) code, digits only. Items filed here use it unless they have their own. */
  hsCode?: string | null;
  /** "Shoes › Running": the names from the top down. Filled in when categories are listed. */
  path?: string;
  /** 0 for a top-level category, 1 for its sub-categories, and so on. */
  depth?: number;
  productCount?: number;
  createdAt: string;
  updatedAt: string;
}

/** User-defined item classification (raw material, finished good, etc.). */
export interface ItemType {
  id: string;
  /** Integer code from the tax authority (tax compliance / e-invoicing); null when not given. */
  code: number | null;
  name: string;
  isSellable: boolean;
  /** How a new product of this classification is stocked; the product keeps its own copy. */
  defaultInventoryKind: InventoryKind;
  isDefault: boolean;
  isActive: boolean;
  productCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProductSpecification {
  key: string;
  value: string;
}

/** One unit of an item offered on the web shop, with what one of it costs the shopper at the count asked about (one, unless the cart says more). */
export interface ShopUnit {
  id: string;
  code: string;
  name: string;
  /** How many of the product's base unit one holds. */
  qtyPerBase: number;
  /** The price of one, tax in the item's own basis, as the shop shows base prices. Null when the engine gave none. */
  price: number | null;
  /** What buying the same pieces loose would cost, when that is more than `price`; otherwise null. */
  looseTotal: number | null;
  /** Shipping weight of one, in kg, when the unit has one written. */
  weightKg: number | null;
}

export interface Product {
  id: string;
  sku: string;
  /** Internal stock-control identifier; distinct from the customer-facing SKU. */
  stockCode: string;
  name: string;
  slug: string;
  description: string;
  category: string;
  brand?: string;
  /** Customs (HS) code, digits only. Empty follows the category. */
  hsCode?: string | null;
  itemTypeId: string;
  itemTypeName: string;
  itemTypeCode: number | null;
  /** Inventory behavior contract; separate from the seller-defined item classification above. */
  inventoryKind?: InventoryKind;
  /** Sold to customers at all (web shop, quotes, orders, invoices). Follows the business classification; set by the database, not by hand. */
  isSellable: boolean;
  /** Of the products that are sold: whether the web shop shows it. Quotes and staff orders are not affected. */
  showOnWebShop: boolean;
  /** Required when item type is sellable; omit/null when not sellable */
  price?: number;
  /** The price the pricing engine starts from; empty means the selling price (see `effectiveStandardPrice`). */
  standardPrice?: number | null;
  /** The least and most that may be bought at once, in the base unit. Empty = no limit. */
  minOrderQty?: number | null;
  maxOrderQty?: number | null;
  compareAtPrice?: number;
  /** Required unit cost of goods (form defaults empty until set) */
  costPrice: number;
  taxCategoryId?: string;
  taxCategoryName?: string;
  taxRate?: number;
  isTaxInclusive?: boolean;
  /** Shipping weight of one base unit, in kg. */
  weight?: number;
  /** The other units shoppers can buy this in (a carton), priced as the shop will charge. Set by the shop's price step; absent when the item is sold in its base unit only. */
  shopUnits?: ShopUnit[];
  /** The space one base unit takes in a vehicle, in litres (1,000 litres is a cubic metre). */
  volumeLitres?: number;
  /** The unit stock is counted in (kg for fish, pieces for a phone). */
  baseUnitId: string;
  baseUnitCode: string;
  baseUnitName: string;
  /** Digits after the point a quantity of this product may have. */
  baseUnitDecimals: number;
  /** Whether the product is followed by batch, and whether its batches expire. Absent on a product made before batches. */
  tracking?: 'none' | 'lot' | 'lot_expiry';
  specifications?: ProductSpecification[];
  stockQuantity: number;
  reservedQuantity: number;
  lowStockThreshold: number;
  isActive: boolean;
  /** Hidden from catalogue, but may be offered as an inventory-backed checkout add-on. */
  isCheckoutPackaging?: boolean;
  /** Sold only inside packages: real stock, but never listed and never sold on its own. Such a product is never shown in the web shop. */
  soldOnlyInPackages?: boolean;
  /** The selling documents this is offered in; everywhere when left out. */
  offeredIn?: string[];
  /** A configurable package: the shopper builds it from choices, so it is never added to the cart as it stands. */
  isPackage?: boolean;
  /** Per-product capacity rules, loaded for packaging administration only. */
  packagingFits?: { productId: string; capacity: number }[];
  imageUrl: string;
  additionalImages?: string[];
  rating: number;
  reviewCount: number;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  /** Ordered gallery (first is primary). Loaded on single-product staff reads only. */
  media?: ProductMediaItem[];
}

/** A media-library asset as the UI sees it. Private assets expose the authorised route, never a provider URL. */
export interface MediaAssetView {
  id: string;
  provider: 's3' | 'local' | 'cloudinary' | 'external';
  visibility: 'public' | 'private';
  purpose: string;
  url: string;
  thumbUrl: string;
  mime: string;
  bytes: number | null;
  width: number | null;
  height: number | null;
  altText: string;
  originalName: string;
  status: 'pending' | 'ready';
  createdAt: string;
}

/** What the product form sends for each gallery slot; the first slot is the primary image. */
export interface ProductMediaInput {
  assetId: string;
  /** Per-product alt text. Empty/absent falls back to the asset's own. */
  altText?: string;
}

/** A gallery slot as read back: the input plus what is needed to render it. */
export interface ProductMediaItem extends ProductMediaInput {
  url: string;
  thumbUrl: string;
  /** The text screen readers get: this product's override, else the asset's. */
  altText: string;
  originalName: string;
  provider: 's3' | 'local' | 'cloudinary' | 'external';
  width: number | null;
  height: number | null;
  isPrimary: boolean;
  /** Client-only: uploaded or linked in this form and not saved yet, so it can be discarded safely. */
  pending?: boolean;
}

/** A product as accepted by create: the gallery is given as asset references. */
export type ProductWrite = Omit<
  Product,
  'id' | 'createdAt' | 'updatedAt' | 'reservedQuantity' | 'media' | 'baseUnitId' | 'baseUnitCode' | 'baseUnitName' | 'baseUnitDecimals' | 'showOnWebShop'
> & {
  /** Left out: shown in the web shop. */
  showOnWebShop?: boolean;
  media?: ProductMediaInput[];
  /** Left out: the default unit of measure. */
  baseUnitId?: string;
  /** Defaults to inventory to preserve existing product and integration behavior. */
  inventoryKind?: InventoryKind;
  /** The other units the product is kept, bought or sold in. */
  packagings?: ProductPackagingInput[];
  /** Fit rules to packaging products (ordinary item) or compatible goods (packaging item). */
  packagingFits?: { productId: string; capacity: number }[];
};

/** One alternate unit of a product as the form sends it. */
export interface ProductPackagingInput {
  unitId: string;
  qtyPerBase: string;
  weightKg: string;
  isSalesDefault: boolean;
  isPurchaseDefault: boolean;
}

/** A partial product as accepted by update. Omit `media` to leave the gallery untouched. */
export type ProductPatch = Partial<Omit<Product, 'media' | 'baseUnitCode' | 'baseUnitName' | 'baseUnitDecimals'>> & {
  media?: ProductMediaInput[];
  /** Omit to leave the alternate units alone; send the full list to replace them. */
  packagings?: ProductPackagingInput[];
  packagingFits?: { productId: string; capacity: number }[];
};

/**
 * What the public storefront may see. Unit cost (margin) is staff-only, so it is
 * removed on the server and absent from the type, not merely unused by the UI.
 */
export type PublicProduct = Omit<Product, 'costPrice'>;

export type TaxType =
  'vat' | 'sales_tax' | 'gst' | 'excise' | 'custom' | 'exempt' | 'digital_service';

export interface TaxCategory {
  id: string;
  name: string;
  code: string;
  rate: number; // percentage (e.g. 16 for 16%)
  timsCode: string; // KRA TIMS VAT class, '' when not mapped
  etimsCode: string; // KRA eTIMS tax type code, '' when not mapped
  type: TaxType;
  countryCode: string;
  countryName: string;
  description: string;
  isInclusive: boolean; // whether selling prices are inclusive of this tax
  isDefault: boolean;
  isActive: boolean;
  productCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface CurrencyConfig {
  code: string; // e.g. "KES", "USD", "EUR", "GBP", "UGX", "TZS", "ZAR", "AED"
  name: string;
  symbol: string;
  exchangeRate: number; // multiplier against store base currency
  isBaseCurrency: boolean;
  decimalDigits: number;
  symbolPosition: 'prefix' | 'suffix';
  isEnabled: boolean;
  flagEmoji?: string;
  /**
   * Set when the books' rate for this currency decides the one above: the books' rate (base currency per one unit of this one) and the
   * day it started. Only the admin screens read it.
   */
  financeRate?: { rate: string; since: string } | null;
  updatedAt: string;
}

export type InventoryChangeType =
  | 'purchase_order_receipt'
  | 'purchase_receipt_reversal'
  | 'purchase_return'
  | 'damage_writeoff'
  | 'loss_shrinkage'
  | 'physical_audit'
  | 'order_reservation'
  | 'order_fulfillment'
  | 'restock'
  | 'manual_adjustment'
  | 'reconciliation_correction'
  | 'order_cancellation_release'
  | 'product_deleted';

export interface InventoryLedgerEntry {
  id: string;
  productId: string;
  productName: string;
  changeAmount: number;
  previousStock: number;
  newStock: number;
  changeType: InventoryChangeType;
  referenceId: string;
  actor: string;
  note: string;
  timestamp: string;
}

export type PaymentProvider =
  'mpesa_daraja' | 'pesapal_v3' | 'jenga_hq' | 'kcb_buni' | 'card_direct' | 'on_account' | 'pay_on_delivery' | 'counter';

export interface PaymentGatewayConfig {
  id: string;
  provider: PaymentProvider;
  name: string;
  isEnabled: boolean;
  environment: 'sandbox' | 'production';
  credentials: {
    consumerKey?: string;
    consumerSecret?: string;
    passkey?: string;
    shortcode?: string;
    ipnId?: string;
    accountReference?: string;
  };
  supportedCurrencies: string[];
  icon: string;
  description: string;
}

export type OrderStatus =
  | 'pending'
  | 'processing'
  | 'shipped'
  | 'delivered'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'refunded';
export type PaymentStatus =
  'unpaid' | 'pending_verification' | 'partially_paid' | 'paid' | 'reconciled' | 'discrepancy' | 'failed';

export interface OrderItem {
  productId: string;
  productName: string;
  sku: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  imageUrl: string;
  /** Why the unit price is what it is (the pricing engine's trace). Absent on older orders. */
  priceTrace?: PriceTrace | null;
  /** A free gift added by a promotion. */
  isGift?: boolean;
  /** What one unit cost when it was sold. Absent on older orders. */
  unitCost?: number | null;
  /**
   * `quantity` is always in the product's base unit. When the line was typed in another unit of the
   * product (3 crates), these say so; the order's amounts are unchanged by it.
   */
  unitId?: string | null;
  unitCode?: string | null;
  enteredQuantity?: number | null;
  qtyPerUnit?: string | null;
  enteredUnitPrice?: number | null;
  /** The batch the line asked for; absent when the removal rules choose. */
  lotId?: string | null;
}

export interface Order {
  id: string;
  orderNumber: string;
  userId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  /** The number the payment was asked of or made from, when it differs from (or is) the contact number. */
  paymentPhone?: string | null;
  shippingAddress: {
    street: string;
    city: string;
    countyOrState: string;
    postalCode?: string;
    country: string;
  };
  items: OrderItem[];
  subtotal: number;
  tax: number;
  shippingFee: number;
  totalAmount: number;
  currency: 'KES' | 'USD';
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: PaymentProvider;
  shippingCourier?: string;
  trackingNumber?: string;
  /** Staff list only: whole days an order to be collected has been left at the counter (one or more); absent otherwise. */
  leftAtCounterDays?: number;
  /** Set when goods on this order have been returned and credited. Worked out for the list, never stored. */
  returnState?: 'partly_returned' | 'returned';
  internalNotes?: string;
  shippedAt?: string;
  deliveredAt?: string;
  transactionReference?: string;
  mpesaReceiptNumber?: string;
  pesapalTrackingId?: string;
  dimensionSetId?: string | null;
  /** Rebuildable projection: global["1"] → value code, shortcut["5"] → value code */
  dimensionCodes?: {
    global: Record<string, string>;
    shortcut: Record<string, string>;
  };
  /** The number on the customer's card, and the branch the order belongs to: read when the order is listed or opened, never saved. */
  customerNumber?: string | null;
  branchName?: string | null;
  tradeCustomerId?: string | null;
  customerAccountType?: 'cash' | 'credit' | null;
  transmitInvoicesToKra?: boolean;
  kraTransmissionStatus?: 'not_applicable' | 'pending' | 'skipped' | 'transmitted' | 'failed';
  /** Waiting for approval, rejected, or reopened for resubmission: the order cannot move on. */
  approvalStatus?: 'none' | 'pending' | 'approved' | 'rejected' | 'draft';
  /** The stage the order is in and since when (from its stage timeline). */
  currentStage?: string | null;
  currentStageSince?: string | null;
  /** Invoicing module this sale belongs to; decides which signing switch applies. */
  salesModule?: 'ecommerce' | 'sales_order' | 'credit_sale' | 'pos_cash_sale' | 'sales_invoice';
  /** When the reserved stock is issued (decided when the order was placed); absent follows the stock module's setting. */
  stockRelease?: 'on_issue' | 'on_payment' | 'on_delivery' | null;
  /** Its tax invoice is made automatically once an approval releases it. */
  invoiceWhenApproved?: boolean;
  /** The quote this order was made from. */
  sourceQuoteId?: string | null;
  shiftId?: string | null;
  idempotencyKey?: string | null;
  createdAt: string;
  updatedAt: string;
  /** The discounts applied when the order was priced (rules, coupons, amounts). */
  discounts?: Record<string, unknown> | null;
  /** The part paid with gift cards or loyalty points, not through a payment gateway. */
  tenderedAmount?: number;
}

export interface TransactionRecord {
  id: string;
  orderId: string;
  orderNumber: string;
  gatewayProvider: PaymentProvider;
  transactionReference: string;
  externalReference?: string;
  amount: number;
  currency: string;
  status: 'initiated' | 'pending' | 'successful' | 'failed' | 'flagged';
  customerPhone?: string;
  customerEmail?: string;
  requestPayload: Record<string, unknown>;
  responsePayload: Record<string, unknown>;
  ipnStatus: 'pending' | 'delivered' | 'failed';
  reconciliationStatus: 'pending' | 'reconciled' | 'discrepancy';
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReconciliationLog {
  id: string;
  transactionId: string;
  orderId: string;
  orderNumber: string;
  provider: PaymentProvider;
  reconciliationType: 'auto_realtime' | 'scheduled_batch' | 'manual_override';
  orderTotal: number;
  receivedAmount: number;
  discrepancyFound: boolean;
  discrepancyType?: 'none' | 'underpayment' | 'overpayment' | 'status_mismatch' | 'orphan_payment';
  status: 'matched' | 'corrected' | 'flagged_for_review';
  details: string;
  timestamp: string;
}

export interface UserSession {
  userId: string;
  email: string;
  name: string;
  role: 'super_admin' | 'admin' | 'manager' | 'customer';
  token: string;
  createdAt: string;
}

export interface CustomerAddress {
  id: string;
  label: string; // e.g. "Primary Home", "Nairobi Office", "Warehouse Dispatch"
  recipientName: string;
  recipientPhone: string;
  street: string;
  city: string;
  countyOrState: string;
  postalCode?: string;
  country: string;
  /** The place on the map chosen for this address, when there is one (both or neither). */
  latitude?: number | null;
  longitude?: number | null;
  isDefault: boolean;
}

export interface CustomerPaymentPreferences {
  preferredMethod?: PaymentProvider;
  defaultMpesaPhone?: string;
  defaultCardLast4?: string;
}

export interface CustomerAccount {
  id: string;
  name: string;
  email: string;
  phone: string;
  /** Postgres trade-customer card id (sell-to). */
  tradeCustomerId?: string;
  /** BC-style customer number on the trade card (e.g. C00001). */
  customerNumber?: string;
  buyerKraPin?: string | null;
  avatarUrl?: string;
  role: 'admin' | 'customer' | 'manager';
  status: 'active' | 'suspended' | 'verified';
  addresses: CustomerAddress[];
  paymentPreferences: CustomerPaymentPreferences;
  totalOrders: number;
  totalSpend: number;
  lastOrderDate?: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserProfile extends CustomerAccount {
  preferredPaymentMethod: PaymentProvider;
}

export interface DashboardAnalytics {
  totalRevenue: number;
  totalOrders: number;
  averageOrderValue: number;
  reconciliationRate: number;
  activeStockSkus: number;
  lowStockAlertsCount: number;
  todaySalesKes: number;
  salesByPaymentMethod: {
    provider: string;
    name: string;
    amount: number;
    count: number;
    percentage: number;
  }[];
}
