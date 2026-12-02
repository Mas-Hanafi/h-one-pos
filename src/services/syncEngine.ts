import { db } from '../db/dexie';
import { generateId } from '../lib/format';
import {
  isNeonApiConfigured,
  pushOrderToNeon,
  pushShiftToNeon,
  pushStockMovementToNeon,
} from '../lib/neonClient';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type { OutboxRecord } from '../types/pos';

export async function enqueueOutbox(
  record: Omit<OutboxRecord, 'id' | 'status' | 'retryCount' | 'createdAt' | 'syncedAt'>
): Promise<OutboxRecord> {
  const existing = await db.outbox.where('idempotencyKey').equals(record.idempotencyKey).first();
  if (existing) return existing;

  const entry: OutboxRecord = {
    ...record,
    id: generateId(),
    status: 'pending',
    retryCount: 0,
    createdAt: new Date().toISOString(),
    syncedAt: null,
  };
  await db.outbox.put(entry);
  return entry;
}

export interface SyncRunResult {
  syncedCount: number;
  failedCount: number;
  mode: 'neon' | 'supabase' | 'local-cloud-sim';
}

/**
 * Flush pending outbox queue FIFO.
 * 1. Neon Functions (`posapi`) -> Lakebase Postgres (preferred when Neon is configured)
 * 2. Supabase Postgres (if configured)
 * 3. Local-First portfolio simulation (when running completely offline / unlinked)
 */
export async function flushOutboxQueue(isEffectivelyOnline: boolean): Promise<SyncRunResult> {
  const mode: SyncRunResult['mode'] = isNeonApiConfigured
    ? 'neon'
    : isSupabaseConfigured
    ? 'supabase'
    : 'local-cloud-sim';

  if (!isEffectivelyOnline) {
    return { syncedCount: 0, failedCount: 0, mode };
  }

  const pendingItems = await db.outbox
    .where('status')
    .anyOf(['pending', 'failed'])
    .sortBy('createdAt');

  if (pendingItems.length === 0) {
    return { syncedCount: 0, failedCount: 0, mode };
  }

  let syncedCount = 0;
  let failedCount = 0;
  const nowIso = new Date().toISOString();

  for (const item of pendingItems) {
    await db.outbox.update(item.id, { status: 'syncing' });
    try {
      if (isNeonApiConfigured) {
        await pushItemToNeon(item);
      } else if (isSupabaseConfigured && supabase) {
        await pushItemToSupabase(item);
      } else {
        await new Promise((res) => setTimeout(res, 120));
      }

      await db.outbox.update(item.id, {
        status: 'synced',
        syncedAt: nowIso,
        lastError: undefined,
      });

      if (item.entityType === 'order') {
        await db.orders.update(item.entityId, { syncedAt: nowIso });
      }
      syncedCount++;
    } catch (err) {
      failedCount++;
      const message = err instanceof Error ? err.message : 'Sync failed';
      await db.outbox.update(item.id, {
        status: 'failed',
        retryCount: item.retryCount + 1,
        lastError: message,
      });
    }
  }

  return { syncedCount, failedCount, mode };
}

async function pushItemToNeon(item: OutboxRecord): Promise<void> {
  if (item.entityType === 'order') {
    await pushOrderToNeon(item.payload);
    return;
  }
  if (item.entityType === 'stock_movement') {
    await pushStockMovementToNeon(item.payload);
    return;
  }
  if (item.entityType === 'shift') {
    await pushShiftToNeon(item.payload);
  }
}

async function pushItemToSupabase(item: OutboxRecord): Promise<void> {
  if (!supabase) return;

  if (item.entityType === 'order') {
    const p = item.payload;
    const { error } = await supabase.from('orders').upsert(
      {
        id: p.id,
        tenant_id: p.tenantId,
        outlet_id: p.outletId,
        shift_id: p.shiftId ?? null,
        table_id: p.tableId ?? null,
        table_name: p.tableName ?? null,
        member_id: p.memberId ?? null,
        invoice_number: p.invoiceNumber,
        customer_name: p.customerName,
        order_type: p.orderType,
        status: p.status,
        items: p.items,
        subtotal: p.subtotal,
        discount_code: p.discountCode ?? null,
        discount_amount: p.discountAmount,
        points_redeemed: p.pointsRedeemed,
        points_discount_amount: p.pointsDiscountAmount,
        points_earned: p.pointsEarned,
        service_charge_amount: p.serviceChargeAmount,
        tax_amount: p.taxAmount,
        grand_total: p.grandTotal,
        total_cogs: p.totalCogs,
        payment_method: p.paymentMethod ?? null,
        amount_tendered: p.amountTendered ?? null,
        change_amount: p.changeAmount ?? null,
        created_offline: p.createdOffline,
        synced_at: new Date().toISOString(),
        created_at: p.createdAt,
        paid_at: p.paidAt ?? null,
      },
      { onConflict: 'id' }
    );
    if (error) throw error;
    return;
  }

  if (item.entityType === 'stock_movement') {
    const p = item.payload;
    const { error } = await supabase.rpc('apply_stock_movement', {
      p_id: p.id,
      p_tenant_id: p.tenantId,
      p_outlet_id: p.outletId,
      p_ingredient_id: p.ingredientId,
      p_type: p.type,
      p_qty_delta: p.qtyDelta,
      p_unit_cost: p.unitCost,
      p_reference_id: p.referenceId ?? null,
      p_note: p.note,
      p_idempotency_key: p.idempotencyKey,
    });
    if (error) throw error;
    return;
  }

  if (item.entityType === 'shift') {
    const p = item.payload;
    const { error } = await supabase.from('shifts').upsert(
      {
        id: p.id,
        tenant_id: p.tenantId,
        outlet_id: p.outletId,
        cashier_name: p.cashierName,
        opened_at: p.openedAt,
        closed_at: p.closedAt ?? null,
        opening_cash: p.openingCash,
        expected_cash: p.expectedCash,
        actual_cash: p.actualCash ?? null,
        cash_difference: p.cashDifference ?? null,
        status: p.status,
        notes: p.notes ?? '',
      },
      { onConflict: 'id' }
    );
    if (error) throw error;
  }
}
