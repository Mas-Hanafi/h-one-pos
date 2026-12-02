import 'dotenv/config';
import dotenv from 'dotenv';
import crypto from 'node:crypto';
import pg from 'pg';

dotenv.config({ path: '.env.local', override: false });

const connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!connectionString) {
  console.error('Missing DATABASE_URL_UNPOOLED / DATABASE_URL. Run `neon deploy` or `neon env pull` first.');
  process.exit(1);
}

function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, 32).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

const client = new pg.Client({ connectionString });

const MIGRATION_SQL = `
CREATE TABLE IF NOT EXISTS pos_orders (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  shift_id TEXT,
  table_id TEXT,
  table_name TEXT,
  member_id TEXT,
  member_name TEXT,
  invoice_number TEXT NOT NULL UNIQUE,
  customer_name TEXT NOT NULL DEFAULT 'Tamu',
  order_type TEXT NOT NULL DEFAULT 'dine_in',
  status TEXT NOT NULL DEFAULT 'open',
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  subtotal NUMERIC(14, 2) NOT NULL DEFAULT 0,
  discount_code TEXT,
  discount_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  points_redeemed INT NOT NULL DEFAULT 0,
  points_discount_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  points_earned INT NOT NULL DEFAULT 0,
  service_charge_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  dpp_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  tax_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  grand_total NUMERIC(14, 2) NOT NULL DEFAULT 0,
  total_cogs NUMERIC(14, 2) NOT NULL DEFAULT 0,
  payment_method TEXT,
  amount_tendered NUMERIC(14, 2),
  change_amount NUMERIC(14, 2),
  created_by_role TEXT NOT NULL DEFAULT 'cashier',
  created_offline BOOLEAN NOT NULL DEFAULT FALSE,
  void_reason TEXT,
  voided_by TEXT,
  voided_at TIMESTAMPTZ,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at TIMESTAMPTZ
);

ALTER TABLE pos_orders ADD COLUMN IF NOT EXISTS dpp_amount NUMERIC(14, 2) NOT NULL DEFAULT 0;
ALTER TABLE pos_orders ADD COLUMN IF NOT EXISTS void_reason TEXT;
ALTER TABLE pos_orders ADD COLUMN IF NOT EXISTS voided_by TEXT;
ALTER TABLE pos_orders ADD COLUMN IF NOT EXISTS voided_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_pos_orders_outlet_created ON pos_orders (outlet_id, created_at DESC);

CREATE TABLE IF NOT EXISTS pos_stock_movements (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  ingredient_id TEXT NOT NULL,
  ingredient_name TEXT NOT NULL,
  type TEXT NOT NULL,
  qty_delta NUMERIC(14, 3) NOT NULL,
  unit_cost NUMERIC(12, 4) NOT NULL DEFAULT 0,
  reference_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pos_stock_outlet ON pos_stock_movements (outlet_id, created_at DESC);

CREATE TABLE IF NOT EXISTS pos_shifts (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  cashier_name TEXT NOT NULL,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ,
  opening_cash NUMERIC(14, 2) NOT NULL DEFAULT 0,
  expected_cash NUMERIC(14, 2) NOT NULL DEFAULT 0,
  actual_cash NUMERIC(14, 2),
  cash_difference NUMERIC(14, 2),
  status TEXT NOT NULL DEFAULT 'open',
  notes TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS pos_assets (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'qris',
  bucket TEXT NOT NULL DEFAULT 'uploads',
  object_key TEXT NOT NULL UNIQUE,
  content_type TEXT NOT NULL,
  size_bytes INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pos_user_accounts (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'tenant-h-one-01',
  outlet_id TEXT,
  role TEXT NOT NULL CHECK (role IN ('owner', 'manager', 'cashier', 'kitchen')),
  display_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  pin_hash TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pos_workspace_snapshots (
  tenant_id TEXT PRIMARY KEY,
  snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by TEXT NOT NULL DEFAULT 'system',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pos_audit_logs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  reason TEXT DEFAULT '',
  meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pos_audit_outlet_created ON pos_audit_logs (outlet_id, created_at DESC);
`;

const DEFAULT_ACCOUNTS = [
  {
    id: 'acc-pos-owner',
    tenantId: 'tenant-h-one-01',
    outletId: null,
    role: 'owner',
    displayName: 'Bramantyo Kusuma',
    email: 'owner@hone-demo.id',
    pin: '1111',
  },
  {
    id: 'acc-pos-manager',
    tenantId: 'tenant-h-one-01',
    outletId: 'outlet-kmg-01',
    role: 'manager',
    displayName: 'Larasati Wibowo',
    email: 'manager@hone-demo.id',
    pin: '2222',
  },
  {
    id: 'acc-pos-cashier',
    tenantId: 'tenant-h-one-01',
    outletId: 'outlet-kmg-01',
    role: 'cashier',
    displayName: 'Kania Prameswari',
    email: 'kasir@hone-demo.id',
    pin: '3333',
  },
  {
    id: 'acc-pos-kitchen',
    tenantId: 'tenant-h-one-01',
    outletId: 'outlet-kmg-01',
    role: 'kitchen',
    displayName: 'Bagas Darmawan',
    email: 'dapur@hone-demo.id',
    pin: '4444',
  },
];

async function run() {
  await client.connect();
  try {
    await client.query(MIGRATION_SQL);

    for (const acc of DEFAULT_ACCOUNTS) {
      await client.query(
        `INSERT INTO pos_user_accounts (id, tenant_id, outlet_id, role, display_name, email, pin_hash, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE)
         ON CONFLICT (email) DO UPDATE SET
           display_name = EXCLUDED.display_name,
           role = EXCLUDED.role,
           is_active = TRUE,
           updated_at = NOW()`,
        [acc.id, acc.tenantId, acc.outletId, acc.role, acc.displayName, acc.email, hashPin(acc.pin)]
      );
    }

    const { rows } = await client.query(`
      SELECT tablename FROM pg_tables
      WHERE schemaname = 'public' AND tablename LIKE 'pos_%'
      ORDER BY tablename
    `);
    console.log('Neon Lakebase Postgres migration complete. Tables:', rows.map((r) => r.tablename).join(', '));
  } finally {
    await client.end();
  }
}

run().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
