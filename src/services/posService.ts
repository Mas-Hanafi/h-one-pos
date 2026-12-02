import { db } from '../db/dexie';
import { generateId, generateOfflineInvoiceNumber } from '../lib/format';
import { enqueueOutbox, flushOutboxQueue, scheduleCloudWorkspaceSync } from './syncEngine';
import type {
  AuditLogRecord,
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

/**
 * Standar Perhitungan HORECA Indonesia (UU HKPD No. 1/2022):
 * 1. Net Sales = max(0, Subtotal - Diskon - Tukar Poin)
 * 2. Service Charge = Net Sales * serviceChargeRate% (dihitung SEBELUM PBJT)
 * 3. DPP (Dasar Pengenaan Pajak) = Net Sales + Service Charge
 * 4. PBJT (Pajak Barang & Jasa Tertentu Makanan/Minuman, maks 10%) = DPP * taxRate%
 * 5. Grand Total = DPP + PBJT
 */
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

  const netSales = Math.max(0, subtotal - discountAmount - pointsDiscountAmount);
  const serviceChargeAmount = params.outlet.serviceChargeEnabled
    ? Math.round((netSales * params.outlet.serviceChargeRate) / 100)
    : 0;
  const dppAmount = netSales + serviceChargeAmount;
  const taxAmount = params.outlet.taxEnabled
    ? Math.round((dppAmount * params.outlet.taxRate) / 100)
    : 0;
  const grandTotal = dppAmount + taxAmount;

  return {
    subtotal,
    netSales,
    discountAmount,
    pointsRedeemed,
    pointsDiscountAmount,
    serviceChargeAmount,
    dppAmount,
    taxAmount,
    grandTotal,
    totalCogs,
  };
}

export function getOrderNetSales(order: Order): number {
  return Math.max(0, order.subtotal - order.discountAmount - order.pointsDiscountAmount);
}

export function getOrderTotalItemQty(order: Order): number {
  return order.items.reduce((sum, item) => sum + item.qty, 0);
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

export async function recordAuditLog(params: {
  tenantId: string;
  outletId: string;
  actorRole: UserRole;
  actorName: string;
  action: AuditLogRecord['action'];
  entityType: AuditLogRecord['entityType'];
  entityId: string;
  reason: string;
  meta?: Record<string, unknown>;
  isEffectivelyOnline: boolean;
}): Promise<AuditLogRecord> {
  const entry: AuditLogRecord = {
    id: generateId(),
    tenantId: params.tenantId,
    outletId: params.outletId,
    actorRole: params.actorRole,
    actorName: params.actorName,
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId,
    reason: params.reason,
    meta: params.meta ?? {},
    createdAt: new Date().toISOString(),
  };

  await db.auditLogs.put(entry);
  await enqueueOutbox({
    tenantId: entry.tenantId,
    outletId: entry.outletId,
    entityType: 'audit_log',
    entityId: entry.id,
    action: 'upsert',
    payload: entry as unknown as Record<string, unknown>,
    idempotencyKey: `audit:${entry.id}`,
  });

  if (params.isEffectivelyOnline) {
    void flushOutboxQueue(true);
  }
  scheduleCloudWorkspaceSync();
  return entry;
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
      subtotal: totals.subtotal,
      discountAmount: totals.discountAmount,
      pointsRedeemed: totals.pointsRedeemed,
      pointsDiscountAmount: totals.pointsDiscountAmount,
      serviceChargeAmount: totals.serviceChargeAmount,
      dppAmount: totals.dppAmount,
      taxAmount: totals.taxAmount,
      grandTotal: totals.grandTotal,
      totalCogs: totals.totalCogs,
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
      subtotal: totals.subtotal,
      discountAmount: totals.discountAmount,
      pointsRedeemed: totals.pointsRedeemed,
      pointsDiscountAmount: totals.pointsDiscountAmount,
      serviceChargeAmount: totals.serviceChargeAmount,
      dppAmount: totals.dppAmount,
      taxAmount: totals.taxAmount,
      grandTotal: totals.grandTotal,
      totalCogs: totals.totalCogs,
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
  scheduleCloudWorkspaceSync();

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
  skipStockDeduction?: boolean;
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
      ? Math.floor(totals.netSales / params.outlet.pointEarnUnit)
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
    subtotal: totals.subtotal,
    discountAmount: totals.discountAmount,
    pointsRedeemed: totals.pointsRedeemed,
    pointsDiscountAmount: totals.pointsDiscountAmount,
    serviceChargeAmount: totals.serviceChargeAmount,
    dppAmount: totals.dppAmount,
    taxAmount: totals.taxAmount,
    grandTotal: totals.grandTotal,
    totalCogs: totals.totalCogs,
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

  if (order.tableId) {
    await db.diningTables.update(order.tableId, {
      status: 'available',
      activeOrderId: null,
    });
  }

  if (!params.skipStockDeduction) {
    await deductRecipeIngredientsForItems({
      tenantId: order.tenantId,
      outletId: order.outletId,
      orderId: order.id,
      items: order.items,
      invoiceNumber: order.invoiceNumber,
    });
  }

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
  scheduleCloudWorkspaceSync();

  return order;
}

/**
 * Split Bill untuk Open Bill Resto:
 * Memisahkan item terpilih menjadi transaksi pembayaran terpisah tanpa memotong stok dua kali.
 */
export async function splitOpenBillOrder(params: {
  outlet: Outlet;
  parentOrderId: string;
  selectedItemIds: string[];
  paymentMethod: PaymentMethod;
  amountTendered: number;
  createdByRole: UserRole;
  actorName: string;
  isEffectivelyOnline: boolean;
}): Promise<{ splitPaidOrder: Order; remainingOrder: Order | null }> {
  const parent = await db.orders.get(params.parentOrderId);
  if (!parent || parent.status !== 'open') {
    throw new Error('Open bill aktif tidak ditemukan.');
  }

  const pickedSet = new Set(params.selectedItemIds);
  const splitItems = parent.items.filter((i) => pickedSet.has(i.id));
  const remainingItems = parent.items.filter((i) => !pickedSet.has(i.id));

  if (splitItems.length === 0) {
    throw new Error('Pilih minimal 1 item untuk dipisah.');
  }

  // If all items selected, just checkout the parent order cleanly
  if (remainingItems.length === 0) {
    const fullPaid = await checkoutOrder({
      outlet: params.outlet,
      existingOrderId: parent.id,
      tableId: parent.tableId,
      tableName: parent.tableName,
      customerName: parent.customerName,
      memberId: parent.memberId,
      memberName: parent.memberName,
      orderType: parent.orderType,
      items: parent.items,
      paymentMethod: params.paymentMethod,
      amountTendered: params.amountTendered,
      createdByRole: params.createdByRole,
      isEffectivelyOnline: params.isEffectivelyOnline,
    });
    return { splitPaidOrder: fullPaid, remainingOrder: null };
  }

  // 1. Update parent Open Bill with remaining items
  const remainingTotals = computeOrderTotals({
    items: remainingItems,
    outlet: params.outlet,
    discountAmount: 0,
    pointsRedeemed: 0,
  });

  const updatedParent: Order = {
    ...parent,
    items: remainingItems,
    subtotal: remainingTotals.subtotal,
    discountAmount: remainingTotals.discountAmount,
    pointsRedeemed: 0,
    pointsDiscountAmount: 0,
    serviceChargeAmount: remainingTotals.serviceChargeAmount,
    dppAmount: remainingTotals.dppAmount,
    taxAmount: remainingTotals.taxAmount,
    grandTotal: remainingTotals.grandTotal,
    totalCogs: remainingTotals.totalCogs,
    syncedAt: null,
  };
  await db.orders.put(updatedParent);

  // 2. Create paid child order for split items (stock already deducted on parent open bill)
  const splitPaidOrder = await checkoutOrder({
    outlet: params.outlet,
    existingOrderId: null,
    tableId: null,
    tableName: parent.tableName ? `${parent.tableName} (Split)` : 'Split Bill',
    customerName: `${parent.customerName} (Split)`,
    memberId: null,
    memberName: null,
    orderType: parent.orderType,
    items: splitItems.map((i) => ({ ...i, id: generateId(), orderId: '' })),
    paymentMethod: params.paymentMethod,
    amountTendered: params.amountTendered,
    createdByRole: params.createdByRole,
    isEffectivelyOnline: params.isEffectivelyOnline,
    skipStockDeduction: true,
  });

  await enqueueOutbox({
    tenantId: updatedParent.tenantId,
    outletId: updatedParent.outletId,
    entityType: 'order',
    entityId: updatedParent.id,
    action: 'upsert',
    payload: updatedParent as unknown as Record<string, unknown>,
    idempotencyKey: `order:split:${updatedParent.id}:${Date.now()}`,
  });

  await recordAuditLog({
    tenantId: params.outlet.tenantId,
    outletId: params.outlet.id,
    actorRole: params.createdByRole,
    actorName: params.actorName,
    action: 'split_bill',
    entityType: 'order',
    entityId: parent.id,
    reason: `Split bill ${splitItems.length} baris ke ${splitPaidOrder.invoiceNumber}`,
    meta: {
      parentInvoice: parent.invoiceNumber,
      splitInvoice: splitPaidOrder.invoiceNumber,
      splitTotal: splitPaidOrder.grandTotal,
      remainingTotal: updatedParent.grandTotal,
    },
    isEffectivelyOnline: params.isEffectivelyOnline,
  });

  return { splitPaidOrder, remainingOrder: updatedParent };
}

/**
 * Standar HORECA Void / Pembatalan Transaksi:
 * - Wajib disetujui PIN Owner/Manager + alasan tertulis
 * - Membalik stok resep otomatis (`void_reversal`) secara idempotent
 * - Mengembalikan poin member & menyesuaikan kas laci shift bila transaksi tunai
 * - Mencatat penuh ke `auditLogs`
 */
export async function voidOrderWithAudit(params: {
  orderId: string;
  reason: string;
  approvedByName: string;
  approvedByRole: UserRole;
  isEffectivelyOnline: boolean;
}): Promise<Order> {
  const order = await db.orders.get(params.orderId);
  if (!order) throw new Error('Transaksi tidak ditemukan.');
  if (order.status === 'void') throw new Error('Transaksi ini sudah dibatalkan (VOID).');

  const nowIso = new Date().toISOString();
  const wasPaid = order.status === 'paid';

  const voided: Order = {
    ...order,
    status: 'void',
    voidReason: params.reason.trim(),
    voidedBy: `${params.approvedByName} (${params.approvedByRole})`,
    voidedAt: nowIso,
    syncedAt: null,
  };
  await db.orders.put(voided);

  // Release table if this was an active open bill
  if (order.tableId) {
    const tbl = await db.diningTables.get(order.tableId);
    if (tbl && tbl.activeOrderId === order.id) {
      await db.diningTables.update(order.tableId, {
        status: 'available',
        activeOrderId: null,
      });
    }
  }

  // Reverse BOM recipe stock movements idempotently
  for (const item of order.items) {
    const recipeRows = await db.recipes.where('menuItemId').equals(item.menuItemId).toArray();
    for (const r of recipeRows) {
      const ing = await db.ingredients.get(r.ingredientId);
      if (!ing) continue;

      const idempotencyKey = `void:${order.id}:${item.id}:${ing.id}`;
      const existingRev = await db.stockMovements.where('idempotencyKey').equals(idempotencyKey).first();
      if (existingRev) continue;

      const qtyDelta = r.qtyPerServing * item.qty;
      const movement: StockMovement = {
        id: generateId(),
        tenantId: order.tenantId,
        outletId: order.outletId,
        ingredientId: ing.id,
        ingredientName: ing.name,
        type: 'void_reversal',
        qtyDelta,
        unitCost: ing.costPerUnit,
        referenceId: order.id,
        note: `Reversal VOID ${order.invoiceNumber}: ${params.reason.trim()}`,
        idempotencyKey,
        createdAt: nowIso,
      };
      await db.stockMovements.put(movement);
      await db.ingredients.update(ing.id, {
        currentStock: Number((ing.currentStock + qtyDelta).toFixed(3)),
        updatedAt: nowIso,
      });

      await enqueueOutbox({
        tenantId: order.tenantId,
        outletId: order.outletId,
        entityType: 'stock_movement',
        entityId: movement.id,
        action: 'upsert',
        payload: movement as unknown as Record<string, unknown>,
        idempotencyKey,
      });
    }
  }

  // Reverse member points & spent if order was paid
  if (wasPaid && order.memberId) {
    const member = await db.members.get(order.memberId);
    if (member) {
      const reverseDelta = order.pointsRedeemed - order.pointsEarned;
      await db.members.update(member.id, {
        points: Math.max(0, member.points + reverseDelta),
        totalSpent: Math.max(0, member.totalSpent - order.grandTotal),
        visitCount: Math.max(0, member.visitCount - 1),
      });
      if (reverseDelta !== 0) {
        await db.pointTransactions.put({
          id: generateId(),
          tenantId: order.tenantId,
          outletId: order.outletId,
          memberId: member.id,
          orderId: order.id,
          pointsDelta: reverseDelta,
          note: `Reversal VOID ${order.invoiceNumber}`,
          createdAt: nowIso,
        });
      }
    }
  }

  // Reverse cash drawer expectation if order was paid in cash in an open shift
  if (wasPaid && order.paymentMethod === 'cash' && order.shiftId) {
    const shift = await db.shifts.get(order.shiftId);
    if (shift && shift.status === 'open') {
      await db.shifts.update(shift.id, {
        expectedCash: Math.max(0, shift.expectedCash - order.grandTotal),
      });
    }
  }

  await enqueueOutbox({
    tenantId: voided.tenantId,
    outletId: voided.outletId,
    entityType: 'order',
    entityId: voided.id,
    action: 'upsert',
    payload: voided as unknown as Record<string, unknown>,
    idempotencyKey: `order:void:${voided.id}`,
  });

  await recordAuditLog({
    tenantId: voided.tenantId,
    outletId: voided.outletId,
    actorRole: params.approvedByRole,
    actorName: params.approvedByName,
    action: 'void_order',
    entityType: 'order',
    entityId: voided.id,
    reason: params.reason.trim(),
    meta: {
      invoiceNumber: voided.invoiceNumber,
      grandTotal: voided.grandTotal,
      previousStatus: order.status,
    },
    isEffectivelyOnline: params.isEffectivelyOnline,
  });

  return voided;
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
  scheduleCloudWorkspaceSync();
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
  scheduleCloudWorkspaceSync();
}
