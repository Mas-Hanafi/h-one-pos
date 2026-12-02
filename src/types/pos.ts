export type OperationMode = 'cafe' | 'resto';
export type StationType = 'kitchen' | 'bar' | 'none';
export type OrderStatus = 'open' | 'paid' | 'void';
export type KdsStatus = 'queued' | 'preparing' | 'ready' | 'served';
export type PaymentMethod = 'cash' | 'qris' | 'card' | 'transfer';
export type IngredientUnit = 'gr' | 'ml' | 'pcs';
export type StockMovementType = 'sale_deduction' | 'restock' | 'opname' | 'waste' | 'void_reversal';
export type OutboxStatus = 'pending' | 'syncing' | 'synced' | 'failed';
export type UserRole = 'owner' | 'manager' | 'cashier' | 'kitchen';

export interface PosAuthUser {
  id: string;
  tenantId: string;
  outletId: string | null;
  role: UserRole;
  displayName: string;
  email: string;
}

export interface Tenant {
  id: string;
  name: string;
  slug: string;
  plan: 'starter' | 'growth' | 'enterprise';
  createdAt: string;
}

export interface Outlet {
  id: string;
  tenantId: string;
  code: string;
  name: string;
  npwpd: string; // Nomor Pokok Wajib Pajak Daerah (UU HKPD PBJT)
  address: string;
  phone: string;
  operationMode: OperationMode;
  taxEnabled: boolean;
  taxRate: number; // PBJT % (maks 10% UU HKPD No. 1/2022)
  serviceChargeEnabled: boolean;
  serviceChargeRate: number; // % e.g., 5
  qrisImageUrl: string;
  qrisLabel: string;
  receiptPaperWidth: 58 | 80;
  receiptFooter: string;
  pointEarnUnit: number;
  pointRedeemValue: number;
  createdAt: string;
}

export interface DiningTable {
  id: string;
  tenantId: string;
  outletId: string;
  name: string;
  zone: string;
  capacity: number;
  status: 'available' | 'occupied';
  activeOrderId?: string | null;
}

export interface Category {
  id: string;
  tenantId: string;
  outletId: string;
  name: string;
  station: StationType;
  sortOrder: number;
}

export interface MenuVariant {
  id: string;
  name: string;
  priceDelta: number;
}

export interface MenuModifierOption {
  id: string;
  name: string;
  priceDelta: number;
}

export interface MenuModifierGroup {
  id: string;
  name: string;
  required: boolean;
  multiSelect: boolean;
  options: MenuModifierOption[];
}

export interface MenuItem {
  id: string;
  tenantId: string;
  outletId: string;
  categoryId: string;
  name: string;
  sku: string;
  description: string;
  price: number;
  isAvailable: boolean;
  variants: MenuVariant[];
  modifierGroups: MenuModifierGroup[];
  createdAt: string;
}

export interface Ingredient {
  id: string;
  tenantId: string;
  outletId: string;
  name: string;
  unit: IngredientUnit;
  currentStock: number;
  minStockAlert: number;
  costPerUnit: number;
  updatedAt: string;
}

export interface RecipeItem {
  id: string;
  tenantId: string;
  outletId: string;
  menuItemId: string;
  ingredientId: string;
  qtyPerServing: number;
}

export interface StockMovement {
  id: string;
  tenantId: string;
  outletId: string;
  ingredientId: string;
  ingredientName: string;
  type: StockMovementType;
  qtyDelta: number;
  unitCost: number;
  referenceId?: string;
  note: string;
  idempotencyKey: string;
  createdAt: string;
}

export interface Member {
  id: string;
  tenantId: string;
  outletId: string;
  name: string;
  phone: string;
  points: number;
  totalSpent: number;
  visitCount: number;
  createdAt: string;
}

export interface PointTransaction {
  id: string;
  tenantId: string;
  outletId: string;
  memberId: string;
  orderId?: string;
  pointsDelta: number;
  note: string;
  createdAt: string;
}

export interface Shift {
  id: string;
  tenantId: string;
  outletId: string;
  cashierName: string;
  openedAt: string;
  closedAt?: string | null;
  openingCash: number;
  expectedCash: number;
  actualCash?: number | null;
  cashDifference?: number | null;
  status: 'open' | 'closed';
  notes?: string;
}

export interface SelectedModifier {
  groupName: string;
  optionName: string;
  priceDelta: number;
}

export interface OrderItem {
  id: string;
  orderId: string;
  menuItemId: string;
  nameSnapshot: string;
  variantName?: string;
  modifiers: SelectedModifier[];
  qty: number;
  unitPrice: number;
  unitCogs: number;
  lineTotal: number;
  station: StationType;
  kdsStatus: KdsStatus;
  notes?: string;
  createdAt: string;
}

export interface Order {
  id: string;
  tenantId: string;
  outletId: string;
  shiftId?: string | null;
  tableId?: string | null;
  tableName?: string | null;
  memberId?: string | null;
  memberName?: string | null;
  invoiceNumber: string;
  customerName: string;
  orderType: 'dine_in' | 'takeaway';
  status: OrderStatus;
  items: OrderItem[];
  subtotal: number;
  discountCode?: string;
  discountAmount: number;
  pointsRedeemed: number;
  pointsDiscountAmount: number;
  pointsEarned: number;
  serviceChargeAmount: number;
  dppAmount: number; // Dasar Pengenaan Pajak = (Subtotal - Diskon - Poin) + Service Charge
  taxAmount: number; // PBJT (maks 10% UU HKPD No. 1/2022)
  grandTotal: number;
  totalCogs: number;
  paymentMethod?: PaymentMethod;
  amountTendered?: number;
  changeAmount?: number;
  createdByRole: UserRole;
  createdOffline: boolean;
  voidReason?: string;
  voidedBy?: string;
  voidedAt?: string | null;
  syncedAt?: string | null;
  createdAt: string;
  paidAt?: string | null;
}

export interface AuditLogRecord {
  id: string;
  tenantId: string;
  outletId: string;
  actorRole: UserRole;
  actorName: string;
  action: 'void_order' | 'split_bill' | 'shift_close' | 'settings_update';
  entityType: 'order' | 'shift' | 'outlet';
  entityId: string;
  reason: string;
  meta: Record<string, unknown>;
  createdAt: string;
}

export interface OutboxRecord {
  id: string;
  tenantId: string;
  outletId: string;
  entityType: 'order' | 'stock_movement' | 'shift' | 'member' | 'kds_update' | 'audit_log';
  entityId: string;
  action: 'upsert' | 'status_change';
  payload: Record<string, unknown>;
  idempotencyKey: string;
  status: OutboxStatus;
  retryCount: number;
  lastError?: string;
  createdAt: string;
  syncedAt?: string | null;
}

export interface PromoVoucher {
  code: string;
  label: string;
  type: 'percent' | 'fixed';
  value: number;
  minSubtotal: number;
}
