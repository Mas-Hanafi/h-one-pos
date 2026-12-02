import Dexie, { type Table } from 'dexie';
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

export class HOnePosDatabase extends Dexie {
  tenants!: Table<Tenant, string>;
  outlets!: Table<Outlet, string>;
  diningTables!: Table<DiningTable, string>;
  categories!: Table<Category, string>;
  menuItems!: Table<MenuItem, string>;
  ingredients!: Table<Ingredient, string>;
  recipes!: Table<RecipeItem, string>;
  stockMovements!: Table<StockMovement, string>;
  members!: Table<Member, string>;
  pointTransactions!: Table<PointTransaction, string>;
  shifts!: Table<Shift, string>;
  orders!: Table<Order, string>;
  auditLogs!: Table<AuditLogRecord, string>;
  outbox!: Table<OutboxRecord, string>;

  constructor() {
    super('HOnePosDB_v2');
    this.version(1).stores({
      tenants: 'id, slug',
      outlets: 'id, tenantId, code',
      diningTables: 'id, tenantId, outletId, status, activeOrderId',
      categories: 'id, tenantId, outletId, station, sortOrder',
      menuItems: 'id, tenantId, outletId, categoryId, sku, isAvailable',
      ingredients: 'id, tenantId, outletId, name',
      recipes: 'id, tenantId, outletId, menuItemId, ingredientId',
      stockMovements: 'id, tenantId, outletId, ingredientId, referenceId, idempotencyKey, createdAt',
      members: 'id, tenantId, outletId, phone, name',
      pointTransactions: 'id, tenantId, outletId, memberId, createdAt',
      shifts: 'id, tenantId, outletId, status, openedAt',
      orders: 'id, tenantId, outletId, shiftId, tableId, status, invoiceNumber, createdAt, syncedAt',
      auditLogs: 'id, tenantId, outletId, action, entityId, createdAt',
      outbox: 'id, tenantId, outletId, status, entityType, idempotencyKey, createdAt',
    });
  }
}

export const db = new HOnePosDatabase();
