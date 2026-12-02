import 'dotenv/config';
import dotenv from 'dotenv';
import pg from 'pg';

// Load .env.local if present (where `neon deploy` / `neon env pull` writes variables)
dotenv.config({ path: '.env.local', override: false });

const connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!connectionString) {
  console.error('Missing DATABASE_URL_UNPOOLED / DATABASE_URL. Run `neon deploy` or `neon env pull` first.');
  process.exit(1);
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
  tax_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  grand_total NUMERIC(14, 2) NOT NULL DEFAULT 0,
  total_cogs NUMERIC(14, 2) NOT NULL DEFAULT 0,
  payment_method TEXT,
  amount_tendered NUMERIC(14, 2),
  change_amount NUMERIC(14, 2),
  created_by_role TEXT NOT NULL DEFAULT 'cashier',
  created_offline BOOLEAN NOT NULL DEFAULT FALSE,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at TIMESTAMPTZ
);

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
`;

async function run() {
  await client.connect();
  try {
    await client.query(MIGRATION_SQL);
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
