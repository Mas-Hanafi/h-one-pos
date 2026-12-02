import { db } from '../db/dexie';
import { generateId } from '../lib/format';
import {
  fetchCloudWorkspaceSnapshot,
  isNeonApiConfigured,
  loadStoredSession,
  pushAuditLogToNeon,
  pushCloudWorkspaceSnapshot,
  pushOrderToNeon,
  pushShiftToNeon,
  pushStockMovementToNeon,
} from '../lib/neonClient';
import type {
  AuditLogRecord,
  Category,
  DiningTable,
  Ingredient,
  Member,
  MenuItem,
  Order,
  OutboxRecord,
  Outlet,
  PointTransaction,
  RecipeItem,
  Shift,
  StockMovement,
  Tenant,
} from '../types/pos';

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
  mode: 'neon' | 'local-offline';
}

export async function flushOutboxQueue(isEffectivelyOnline: boolean): Promise<SyncRunResult> {
  const hasSession = Boolean(loadStoredSession()?.token);
  const mode: SyncRunResult['mode'] = isNeonApiConfigured && hasSession ? 'neon' : 'local-offline';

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
      if (mode === 'neon') {
        await pushItemToNeon(item);
      } else {
        await new Promise((res) => setTimeout(res, 100));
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

  if (mode === 'neon' && syncedCount > 0) {
    scheduleCloudWorkspaceSync();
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
    return;
  }
  if (item.entityType === 'audit_log') {
    await pushAuditLogToNeon(item.payload);
  }
}

interface WorkspaceSnapshotPayload {
  schemaVersion: number;
  tenants: Tenant[];
  outlets: Outlet[];
  diningTables: DiningTable[];
  categories: Category[];
  menuItems: MenuItem[];
  ingredients: Ingredient[];
  recipes: RecipeItem[];
  stockMovements: StockMovement[];
  members: Member[];
  pointTransactions: PointTransaction[];
  shifts: Shift[];
  orders: Order[];
  auditLogs: AuditLogRecord[];
}

export async function exportLocalWorkspaceSnapshot(): Promise<WorkspaceSnapshotPayload> {
  const [
    tenants,
    outlets,
    diningTables,
    categories,
    menuItems,
    ingredients,
    recipes,
    stockMovements,
    members,
    pointTransactions,
    shifts,
    orders,
    auditLogs,
  ] = await Promise.all([
    db.tenants.toArray(),
    db.outlets.toArray(),
    db.diningTables.toArray(),
    db.categories.toArray(),
    db.menuItems.toArray(),
    db.ingredients.toArray(),
    db.recipes.toArray(),
    db.stockMovements.toArray(),
    db.members.toArray(),
    db.pointTransactions.toArray(),
    db.shifts.toArray(),
    db.orders.toArray(),
    db.auditLogs.toArray(),
  ]);

  return {
    schemaVersion: 2,
    tenants,
    outlets,
    diningTables,
    categories,
    menuItems,
    ingredients,
    recipes,
    stockMovements,
    members,
    pointTransactions,
    shifts,
    orders,
    auditLogs,
  };
}

let syncTimer: ReturnType<typeof setTimeout> | null = null;

export function scheduleCloudWorkspaceSync(): void {
  if (!isNeonApiConfigured || !loadStoredSession()?.token) return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(async () => {
    try {
      const snapshot = await exportLocalWorkspaceSnapshot();
      await pushCloudWorkspaceSnapshot(snapshot as unknown as Record<string, unknown>);
    } catch {
      // Silently ignore when offline; outbox and next mutation will retry
    }
  }, 900);
}

export async function pullCloudWorkspaceIntoDexie(): Promise<boolean> {
  if (!isNeonApiConfigured || !loadStoredSession()?.token) return false;
  try {
    const res = await fetchCloudWorkspaceSnapshot();
    const snap = res.snapshot as Partial<WorkspaceSnapshotPayload> | null;
    if (!res.exists || !snap || snap.schemaVersion !== 2 || !Array.isArray(snap.outlets) || snap.outlets.length === 0) {
      // Seed cloud from local on first login if cloud snapshot doesn't exist yet
      scheduleCloudWorkspaceSync();
      return false;
    }

    await db.transaction(
      'rw',
      [
        db.tenants,
        db.outlets,
        db.diningTables,
        db.categories,
        db.menuItems,
        db.ingredients,
        db.recipes,
        db.stockMovements,
        db.members,
        db.pointTransactions,
        db.shifts,
        db.orders,
        db.auditLogs,
      ],
      async () => {
        if (snap.tenants?.length) await db.tenants.bulkPut(snap.tenants);
        if (snap.outlets?.length) await db.outlets.bulkPut(snap.outlets);
        if (snap.diningTables?.length) await db.diningTables.bulkPut(snap.diningTables);
        if (snap.categories?.length) await db.categories.bulkPut(snap.categories);
        if (snap.menuItems?.length) await db.menuItems.bulkPut(snap.menuItems);
        if (snap.ingredients?.length) await db.ingredients.bulkPut(snap.ingredients);
        if (snap.recipes?.length) await db.recipes.bulkPut(snap.recipes);
        if (snap.stockMovements?.length) await db.stockMovements.bulkPut(snap.stockMovements);
        if (snap.members?.length) await db.members.bulkPut(snap.members);
        if (snap.pointTransactions?.length) await db.pointTransactions.bulkPut(snap.pointTransactions);
        if (snap.shifts?.length) await db.shifts.bulkPut(snap.shifts);
        if (snap.orders?.length) await db.orders.bulkPut(snap.orders);
        if (snap.auditLogs?.length) await db.auditLogs.bulkPut(snap.auditLogs);
      }
    );
    return true;
  } catch {
    return false;
  }
}
