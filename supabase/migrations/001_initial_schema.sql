-- ============================================================================
-- H One POS — Multi-Tenant Offline-First Cloud POS Schema (PostgreSQL / Supabase)
-- Jalankan file ini di Supabase SQL Editor untuk mengaktifkan Cloud Sync & RLS.
-- ============================================================================

create extension if not exists "pgcrypto";

-- 1. Tenants & Multi-Outlet
create table if not exists public.tenants (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text unique not null,
  plan text not null default 'growth' check (plan in ('starter', 'growth', 'enterprise')),
  created_at timestamptz not null default now()
);

create table if not exists public.tenant_users (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'cashier' check (role in ('owner', 'manager', 'cashier', 'waiter', 'kitchen')),
  display_name text not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, user_id)
);

create table if not exists public.outlets (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  code text not null,
  name text not null,
  address text default '',
  phone text default '',
  operation_mode text not null default 'resto' check (operation_mode in ('cafe', 'resto')),
  tax_enabled boolean not null default true,
  tax_rate numeric(5,2) not null default 10.00,
  service_charge_enabled boolean not null default true,
  service_charge_rate numeric(5,2) not null default 5.00,
  qris_image_url text default '',
  qris_label text default '',
  receipt_paper_width int not null default 58 check (receipt_paper_width in (58, 80)),
  receipt_footer text default 'Terima kasih telah berkunjung!',
  point_earn_unit numeric(12,2) not null default 10000,
  point_redeem_value numeric(12,2) not null default 1000,
  created_at timestamptz not null default now()
);

-- 2. Tables, Categories, Menu, Variants & Modifiers
create table if not exists public.dining_tables (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  outlet_id uuid not null references public.outlets(id) on delete cascade,
  name text not null,
  zone text not null default 'Indoor',
  capacity int not null default 4,
  status text not null default 'available' check (status in ('available', 'occupied')),
  active_order_id uuid
);

create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  outlet_id uuid not null references public.outlets(id) on delete cascade,
  name text not null,
  station text not null default 'kitchen' check (station in ('kitchen', 'bar', 'none')),
  sort_order int not null default 0
);

create table if not exists public.menu_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  outlet_id uuid not null references public.outlets(id) on delete cascade,
  category_id uuid not null references public.categories(id) on delete cascade,
  name text not null,
  sku text not null,
  description text default '',
  price numeric(12,2) not null default 0,
  is_available boolean not null default true,
  variants jsonb not null default '[]'::jsonb,
  modifier_groups jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

-- 3. Inventory Ingredients, Recipes, and Idempotent Ledger Movements
create table if not exists public.ingredients (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  outlet_id uuid not null references public.outlets(id) on delete cascade,
  name text not null,
  unit text not null check (unit in ('gr', 'ml', 'pcs')),
  current_stock numeric(14,3) not null default 0,
  min_stock_alert numeric(14,3) not null default 0,
  cost_per_unit numeric(12,4) not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.recipes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  outlet_id uuid not null references public.outlets(id) on delete cascade,
  menu_item_id uuid not null references public.menu_items(id) on delete cascade,
  ingredient_id uuid not null references public.ingredients(id) on delete cascade,
  qty_per_serving numeric(12,3) not null default 0
);

create table if not exists public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  outlet_id uuid not null references public.outlets(id) on delete cascade,
  ingredient_id uuid not null references public.ingredients(id) on delete cascade,
  type text not null check (type in ('sale_deduction', 'restock', 'opname', 'waste')),
  qty_delta numeric(14,3) not null,
  unit_cost numeric(12,4) not null default 0,
  reference_id uuid,
  note text default '',
  idempotency_key text not null unique,
  created_at timestamptz not null default now()
);

-- 4. Members, Shifts, Orders, Order Items
create table if not exists public.members (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  outlet_id uuid not null references public.outlets(id) on delete cascade,
  name text not null,
  phone text not null,
  points int not null default 0,
  total_spent numeric(14,2) not null default 0,
  visit_count int not null default 0,
  created_at timestamptz not null default now(),
  unique (tenant_id, phone)
);

create table if not exists public.shifts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  outlet_id uuid not null references public.outlets(id) on delete cascade,
  cashier_name text not null,
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  opening_cash numeric(14,2) not null default 0,
  expected_cash numeric(14,2) not null default 0,
  actual_cash numeric(14,2),
  cash_difference numeric(14,2),
  status text not null default 'open' check (status in ('open', 'closed')),
  notes text default ''
);

create table if not exists public.orders (
  id uuid primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  outlet_id uuid not null references public.outlets(id) on delete cascade,
  shift_id uuid references public.shifts(id),
  table_id uuid references public.dining_tables(id),
  table_name text,
  member_id uuid references public.members(id),
  invoice_number text not null unique,
  customer_name text default 'Tamu',
  order_type text not null default 'dine_in' check (order_type in ('dine_in', 'takeaway')),
  status text not null default 'open' check (status in ('open', 'paid', 'void')),
  items jsonb not null default '[]'::jsonb,
  subtotal numeric(14,2) not null default 0,
  discount_code text,
  discount_amount numeric(14,2) not null default 0,
  points_redeemed int not null default 0,
  points_discount_amount numeric(14,2) not null default 0,
  points_earned int not null default 0,
  service_charge_amount numeric(14,2) not null default 0,
  tax_amount numeric(14,2) not null default 0,
  grand_total numeric(14,2) not null default 0,
  total_cogs numeric(14,2) not null default 0,
  payment_method text check (payment_method in ('cash', 'qris', 'card', 'transfer')),
  amount_tendered numeric(14,2),
  change_amount numeric(14,2),
  created_offline boolean not null default false,
  synced_at timestamptz default now(),
  created_at timestamptz not null default now(),
  paid_at timestamptz
);

-- 5. Row-Level Security (RLS) Helper & Policies
create or replace function public.user_has_tenant_access(target_tenant uuid)
returns boolean
language sql
security definer
stable
as $$
  select exists (
    select 1 from public.tenant_users
    where tenant_id = target_tenant and user_id = auth.uid()
  );
$$;

alter table public.tenants enable row level security;
alter table public.outlets enable row level security;
alter table public.dining_tables enable row level security;
alter table public.categories enable row level security;
alter table public.menu_items enable row level security;
alter table public.ingredients enable row level security;
alter table public.recipes enable row level security;
alter table public.stock_movements enable row level security;
alter table public.members enable row level security;
alter table public.shifts enable row level security;
alter table public.orders enable row level security;

create policy "tenant_isolation_outlets" on public.outlets
  for all using (public.user_has_tenant_access(tenant_id));
create policy "tenant_isolation_tables" on public.dining_tables
  for all using (public.user_has_tenant_access(tenant_id));
create policy "tenant_isolation_categories" on public.categories
  for all using (public.user_has_tenant_access(tenant_id));
create policy "tenant_isolation_menu_items" on public.menu_items
  for all using (public.user_has_tenant_access(tenant_id));
create policy "tenant_isolation_ingredients" on public.ingredients
  for all using (public.user_has_tenant_access(tenant_id));
create policy "tenant_isolation_recipes" on public.recipes
  for all using (public.user_has_tenant_access(tenant_id));
create policy "tenant_isolation_stock_movements" on public.stock_movements
  for all using (public.user_has_tenant_access(tenant_id));
create policy "tenant_isolation_members" on public.members
  for all using (public.user_has_tenant_access(tenant_id));
create policy "tenant_isolation_shifts" on public.shifts
  for all using (public.user_has_tenant_access(tenant_id));
create policy "tenant_isolation_orders" on public.orders
  for all using (public.user_has_tenant_access(tenant_id));

-- 6. Idempotent Offline Sync RPC for Stock Movements
create or replace function public.apply_stock_movement(
  p_id uuid,
  p_tenant_id uuid,
  p_outlet_id uuid,
  p_ingredient_id uuid,
  p_type text,
  p_qty_delta numeric,
  p_unit_cost numeric,
  p_reference_id uuid,
  p_note text,
  p_idempotency_key text
) returns void
language plpgsql
security definer
as $$
begin
  insert into public.stock_movements (
    id, tenant_id, outlet_id, ingredient_id, type, qty_delta, unit_cost, reference_id, note, idempotency_key
  ) values (
    p_id, p_tenant_id, p_outlet_id, p_ingredient_id, p_type, p_qty_delta, p_unit_cost, p_reference_id, p_note, p_idempotency_key
  )
  on conflict (idempotency_key) do nothing;

  if found then
    update public.ingredients
    set current_stock = greatest(0, current_stock + p_qty_delta),
        updated_at = now()
    where id = p_ingredient_id and tenant_id = p_tenant_id;
  end if;
end;
$$;

-- Enable Supabase Realtime for Kitchen & Bar Display System (KDS)
alter publication supabase_realtime add table public.orders;
alter publication supabase_realtime add table public.dining_tables;
