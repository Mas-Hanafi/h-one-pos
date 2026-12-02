import { db } from '../db/dexie';
import { generateId, generateOfflineInvoiceNumber } from '../lib/format';
import { enqueueOutbox, flushOutboxQueue } from './syncEngine';
import type {
  KdsStatus,
  Order,
  OrderItem,
  Outlet,
  PaymentMethod,
  PromoVoucher,
  StockMovement,
  StockMovementType,
  UserRole,
} from '../types/pos';

export const PROMO_VOUCHERS: PromoVoucher[] = [
  { code: 'HONE10', label: 'Diskon 10% Member H One', type: 'percent', value: 10, minSubtotal: 50000 },
  { code: 'NGOPI15K', label: 'Potongan Rp15.000', type: 'fixed', value: 15000, minSubtotal: 75000 },
  { code: 'WEEKEND20', label: 'Promo Weekend 20%', type: 'percent', value: 20, minSubtotal: 100000 },
];

export async function calculateMenuItemCogs(menuItemId: string): Promise<number> {
  const recipeRows = await db.recipes.where('menuItemId').equals(menuItemId).toArray();
  if (recipeRows.length === 0) return 0;

  let total = 0;
  for (const r of recipeRows) {
    const ing = await db.ingredients.get(r.ingredientId);
    if (ing) {
      total += r.qtyPerServing * ing.costPerUnit;
    }
  }
  return Math.round(total);
}

export function computeOrderTotals(params: {
  items: OrderItem[];
  outlet: Outlet;
  discountAmount?: number;
  pointsRedeemed?: number;
}) {
  const subtotal = params.items.reduce((sum, item) => sum + item.lineTotal, 0);
  const totalCogs = params.items.reduce((sum, item) => sum + item.unitCogs * item.qty, 0);
  const discountAmount = Math.min(subtotal, Math.max(0, Math.round(params.discountAmount ?? 0)));
  const pointsRedeemed = Math.max(0, Math.floor(params.pointsRedeemed ?? 0));
  const pointsDiscountAmount = Math.min(
    Math.max(0, subtotal - discountAmount),
    pointsRedeemed * params.outlet.pointRedeemValue
  );

  const taxableBase = Math.max(0, subtotal - discountAmount - pointsDiscountAmount);
  const serviceChargeAmount = params.outlet.serviceChargeEnabled
    ? Math.round((taxableBase * params.outlet.serviceChargeRate) / 100)
    : 0;
  const taxAmount = params.outlet.taxEnabled
    ? Math.round(((taxableBase + serviceChargeAmount) * params.outlet.taxRate) / 100)
    : 0;
  const grandTotal = taxableBase + serviceChargeAmount + taxAmount;

  return {
    subtotal,
    discountAmount,
    pointsRedeemed,
    pointsDiscountAmount,
    serviceChargeAmount,
    taxAmount,
    grandTotal,
    totalCogs,
  };
}

/**
 * Deduct raw ingredients based on recipes using idempotent ledger movements.
 */
async function deductRecipeIngredientsForItems(params: {
  tenantId: string;
  outletId: string;
  orderId: string;
  items: OrderItem[];
  invoiceNumber: string;
}) {
  const nowIso = new Date().toISOString();

  for (const item of params.items) {
    const recipeRows = await db.recipes.where('menuItemId').equals(item.menuItemId).toArray();
    for (const r of recipeRows) {
      const ing = await db.ingredients.get(r.ingredientId);
      if (!ing) continue;

      const idempotencyKey = `sale:${params.orderId}:${item.id}:${ing.id}`;
      const existing = await db.stockMovements.where('idempotencyKey').equals(idempotencyKey).first();
      if (existing) continue;

      const qtyDelta = -(r.qtyPerServing * item.qty);
      const movement: StockMovement = {
        id: generateId(),
        tenantId: params.tenantId,
        outletId: params.outletId,
        ingredientId: ing.id,
        ingredientName: ing.name,
        type: 'sale_deduction',
        qtyDelta,
        unitCost: ing.costPerUnit,
        referenceId: params.orderId,
        note: `Auto-resep ${item.qty}x ${item.nameSnapshot} (${params.invoiceNumber})`,
        idempotencyKey,
        createdAt: nowIso,
      };

      await db.stockMovements.put(movement);
      await db.ingredients.update(ing.id, {
        currentStock: Math.max(0, Number((ing.currentStock + qtyDelta).toFixed(3))),
        updatedAt: nowIso,
      });

      await enqueueOutbox({
        tenantId: params.tenantId,
        outletId: params.outletId,
        entityType: 'stock_movement',
        entityId: movement.id,
        action: 'upsert',
        payload: movement as unknown as Record<string, unknown>,
        idempotencyKey,
      });
    }
  }
}

export async function saveOpenBillOrder(params: {
  outlet: Outlet;
  existingOrderId?: string | null;
  tableId?: string | null;
  tableName?: string | null;
  customerName: string;
  memberId?: string | null;
  memberName?: string | null;
  orderType: 'dine_in' | 'takeaway';
  items: OrderItem[];
  discountCode?: string;
  discountAmount?: number;
  createdByRole: UserRole;
  isEffectivelyOnline: boolean;
}): Promise<Order> {
  const nowIso = new Date().toISOString();
  const activeShift = await db.shifts
    .where({ outletId: params.outlet.id, status: 'open' })
    .first();

  let order: Order;
  let newlyAddedItems: OrderItem[] = [];

  if (params.existingOrderId) {
    const existing = await db.orders.get(params.existingOrderId);
    if (!existing) throw new Error('Open bill tidak ditemukan');

    const existingIds = new Set(existing.items.map((i) => i.id));
    newlyAddedItems = params.items.filter((i) => !existingIds.has(i.id));

    const totals = computeOrderTotals({
      items: params.items,
      outlet: params.outlet,
      discountAmount: params.discountAmount ?? existing.discountAmount,
      pointsRedeemed: existing.pointsRedeemed,
    });

    order = {
      ...existing,
      items: params.items.map((i) => ({ ...i, orderId: existing.id })),
      customerName: params.customerName || existing.customerName,
      memberId: params.memberId ?? existing.memberId,
      memberName: params.memberName ?? existing.memberName,
      discountCode: params.discountCode ?? existing.discountCode,
      ...totals,
      syncedAt: params.isEffectivelyOnline ? existing.syncedAt : null,
    };
  } else {
    const orderId = generateId();
    const stampedItems = params.items.map((i) => ({ ...i, orderId }));
    newlyAddedItems = stampedItems;
    const totals = computeOrderTotals({
      items: stampedItems,
      outlet: params.outlet,
      discountAmount: params.discountAmount ?? 0,
      pointsRedeemed: 0,
    });

    order = {
      id: orderId,
      tenantId: params.outlet.tenantId,
      outletId: params.outlet.id,
      shiftId: activeShift?.id ?? null,
      tableId: params.tableId ?? null,
      tableName: params.tableName ?? null,
      memberId: params.memberId ?? null,
      memberName: params.memberName ?? null,
      invoiceNumber: generateOfflineInvoiceNumber(params.outlet.code),
      customerName: params.customerName || (params.tableName ? `Tamu ${params.tableName}` : 'Tamu'),
      orderType: params.orderType,
      status: 'open',
      items: stampedItems,
      discountCode: params.discountCode,
      pointsEarned: 0,
      ...totals,
      createdByRole: params.createdByRole,
      createdOffline: !params.isEffectivelyOnline,
      syncedAt: null,
      createdAt: nowIso,
      paidAt: null,
    };
  }

  await db.orders.put(order);

  if (order.tableId) {
    await db.diningTables.update(order.tableId, {
      status: 'occupied',
      activeOrderId: order.id,
    });
  }

  // Deduct recipe stock immediately for newly sent kitchen/bar items
  if (newlyAddedItems.length > 0) {
    await deductRecipeIngredientsForItems({
      tenantId: order.tenantId,
      outletId: order.outletId,
      orderId: order.id,
      items: newlyAddedItems,
      invoiceNumber: order.invoiceNumber,
    });
  }

  await enqueueOutbox({
    tenantId: order.tenantId,
    outletId: order.outletId,
    entityType: 'order',
    entityId: order.id,
    action: 'upsert',
    payload: order as unknown as Record<string, unknown>,
    idempotencyKey: `order:open:${order.id}:${order.items.length}:${nowIso}`,
  });

  if (params.isEffectivelyOnline) {
    void flushOutboxQueue(true);
  }

  return order;
}

export async function checkoutOrder(params: {
  outlet: Outlet;
  existingOrderId?: string | null;
  tableId?: string | null;
  tableName?: string | null;
  customerName: string;
  memberId?: string | null;
  memberName?: string | null;
  orderType: 'dine_in' | 'takeaway';
  items: OrderItem[];
  discountCode?: string;
  discountAmount?: number;
  pointsRedeemed?: number;
  paymentMethod: PaymentMethod;
  amountTendered: number;
  createdByRole: UserRole;
  isEffectivelyOnline: boolean;
}): Promise<Order> {
  const nowIso = new Date().toISOString();
  const activeShift = await db.shifts
    .where({ outletId: params.outlet.id, status: 'open' })
    .first();

  const existing = params.existingOrderId ? await db.orders.get(params.existingOrderId) : undefined;
  const orderId = existing?.id ?? generateId();
  const stampedItems = params.items.map((i) => ({ ...i, orderId }));

  const totals = computeOrderTotals({
    items: stampedItems,
    outlet: params.outlet,
    discountAmount: params.discountAmount ?? 0,
    pointsRedeemed: params.pointsRedeemed ?? 0,
  });

  const pointsEarned =
    params.memberId && params.outlet.pointEarnUnit > 0
      ? Math.floor(totals.grandTotal / params.outlet.pointEarnUnit)
      : 0;

  const amountTendered =
    params.paymentMethod === 'cash' ? Math.max(totals.grandTotal, params.amountTendered) : totals.grandTotal;
  const changeAmount =
    params.paymentMethod === 'cash' ? Math.max(0, amountTendered - totals.grandTotal) : 0;

  const order: Order = {
    id: orderId,
    tenantId: params.outlet.tenantId,
    outletId: params.outlet.id,
    shiftId: existing?.shiftId ?? activeShift?.id ?? null,
    tableId: params.tableId ?? existing?.tableId ?? null,
    tableName: params.tableName ?? existing?.tableName ?? null,
    memberId: params.memberId ?? existing?.memberId ?? null,
    memberName: params.memberName ?? existing?.memberName ?? null,
    invoiceNumber: existing?.invoiceNumber ?? generateOfflineInvoiceNumber(params.outlet.code),
    customerName: params.customerName || existing?.customerName || 'Tamu',
    orderType: params.orderType,
    status: 'paid',
    items: stampedItems,
    discountCode: params.discountCode,
    pointsEarned,
    ...totals,
    paymentMethod: params.paymentMethod,
    amountTendered,
    changeAmount,
    createdByRole: params.createdByRole,
    createdOffline: (existing?.createdOffline ?? false) || !params.isEffectivelyOnline,
    syncedAt: null,
    createdAt: existing?.createdAt ?? nowIso,
    paidAt: nowIso,
  };

  await db.orders.put(order);

  // Release table if dine-in paid
  if (order.tableId) {
    await db.diningTables.update(order.tableId, {
      status: 'available',
      activeOrderId: null,
    });
  }

  // Idempotent recipe stock deduction (skips items already deducted when open bill was saved)
  await deductRecipeIngredientsForItems({
    tenantId: order.tenantId,
    outletId: order.outletId,
    orderId: order.id,
    items: order.items,
    invoiceNumber: order.invoiceNumber,
  });

  // Update member points (redeem + earn)
  if (order.memberId) {
    const member = await db.members.get(order.memberId);
    if (member) {
      const netPointDelta = pointsEarned - totals.pointsRedeemed;
      await db.members.update(member.id, {
        points: Math.max(0, member.points + netPointDelta),
        totalSpent: member.totalSpent + order.grandTotal,
        visitCount: member.visitCount + 1,
      });

      if (totals.pointsRedeemed > 0) {
        await db.pointTransactions.put({
          id: generateId(),
          tenantId: order.tenantId,
          outletId: order.outletId,
          memberId: member.id,
          orderId: order.id,
          pointsDelta: -totals.pointsRedeemed,
          note: `Tukar poin pada ${order.invoiceNumber}`,
          createdAt: nowIso,
        });
      }
      if (pointsEarned > 0) {
        await db.pointTransactions.put({
          id: generateId(),
          tenantId: order.tenantId,
          outletId: order.outletId,
          memberId: member.id,
          orderId: order.id,
          pointsDelta: pointsEarned,
          note: `Belanja ${order.invoiceNumber}`,
          createdAt: nowIso,
        });
      }
    }
  }

  // Update expected cash in active shift
  if (activeShift && order.paymentMethod === 'cash') {
    await db.shifts.update(activeShift.id, {
      expectedCash: activeShift.expectedCash + order.grandTotal,
    });
  }

  await enqueueOutbox({
    tenantId: order.tenantId,
    outletId: order.outletId,
    entityType: 'order',
    entityId: order.id,
    action: 'upsert',
    payload: order as unknown as Record<string, unknown>,
    idempotencyKey: `order:paid:${order.id}`,
  });

  if (params.isEffectivelyOnline) {
    void flushOutboxQueue(true);
  }

  return order;
}

export async function updateKdsItemStatus(
  orderId: string,
  orderItemId: string,
  nextStatus: KdsStatus,
  isEffectivelyOnline: boolean
): Promise<void> {
  const order = await db.orders.get(orderId);
  if (!order) return;

  const updatedItems = order.items.map((item) =>
    item.id === orderItemId ? { ...item, kdsStatus: nextStatus } : item
  );
  const updatedOrder: Order = { ...order, items: updatedItems };
  await db.orders.put(updatedOrder);

  await enqueueOutbox({
    tenantId: order.tenantId,
    outletId: order.outletId,
    entityType: 'order',
    entityId: order.id,
    action: 'status_change',
    payload: updatedOrder as unknown as Record<string, unknown>,
    idempotencyKey: `kds:${order.id}:${orderItemId}:${nextStatus}:${Date.now()}`,
  });

  if (isEffectivelyOnline) {
    void flushOutboxQueue(true);
  }
}

export async function recordManualStockAdjustment(params: {
  tenantId: string;
  outletId: string;
  ingredientId: string;
  type: StockMovementType;
  qtyDelta: number;
  note: string;
  isEffectivelyOnline: boolean;
}): Promise<void> {
  const ing = await db.ingredients.get(params.ingredientId);
  if (!ing) return;

  const nowIso = new Date().toISOString();
  const idempotencyKey = `manual:${params.type}:${ing.id}:${Date.now()}`;
  const movement: StockMovement = {
    id: generateId(),
    tenantId: params.tenantId,
    outletId: params.outletId,
    ingredientId: ing.id,
    ingredientName: ing.name,
    type: params.type,
    qtyDelta: params.qtyDelta,
    unitCost: ing.costPerUnit,
    note: params.note || (params.type === 'restock' ? 'Restock bahan' : 'Penyesuaian opname'),
    idempotencyKey,
    createdAt: nowIso,
  };

  await db.stockMovements.put(movement);
  await db.ingredients.update(ing.id, {
    currentStock: Math.max(0, Number((ing.currentStock + params.qtyDelta).toFixed(3))),
    updatedAt: nowIso,
  });

  await enqueueOutbox({
    tenantId: params.tenantId,
    outletId: params.outletId,
    entityType: 'stock_movement',
    entityId: movement.id,
    action: 'upsert',
    payload: movement as unknown as Record<string, unknown>,
    idempotencyKey,
  });

  if (params.isEffectivelyOnline) {
    void flushOutboxQueue(true);
  }
}
