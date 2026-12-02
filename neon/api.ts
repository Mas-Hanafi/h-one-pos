import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { Pool } from 'pg';
import { attachDatabasePool } from '@neon/functions';
import { createRealtime, rawSql } from '@neon/realtime/server';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import crypto from 'node:crypto';

// 1. Lakebase Postgres — module-scope node-postgres Pool
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
});
attachDatabasePool(pool);

function getDbNameFromUrl(url?: string): string {
  if (!url) return 'neondb';
  try {
    const parsed = new URL(url);
    return parsed.pathname.replace(/^\//, '') || 'neondb';
  } catch {
    return 'neondb';
  }
}

// 2. Neon Object Storage — S3-compatible client (forcePathStyle required for Neon)
const BUCKET_NAME = 'uploads';
const s3 = new S3Client({
  forcePathStyle: true,
});

// 3. Neon Realtime — server-side sealed live SQL queries
let cachedRealtime: ReturnType<typeof createRealtime> | null = null;
function getRealtime() {
  if (!cachedRealtime) {
    const secret = process.env.NEON_REALTIME_SECRET || process.env.REALTIME_SIGNING_SECRET;
    if (!secret) throw new Error('Realtime signing secret not configured');
    cachedRealtime = createRealtime({
      secret,
      db: getDbNameFromUrl(process.env.DATABASE_URL),
    });
  }
  return cachedRealtime;
}

// 4. Security helpers — HMAC-SHA256 Session Token, scrypt PIN verification, Rate Limiting
type PosAuthRole = 'owner' | 'manager' | 'cashier' | 'kitchen';

interface SessionPayload {
  sub: string;
  tenantId: string;
  outletId: string | null;
  role: PosAuthRole;
  displayName: string;
  email: string;
  iat: number;
  exp: number;
}

function getSigningSecret(): string {
  const base =
    process.env.POS_SESSION_SECRET ||
    process.env.REALTIME_SIGNING_SECRET ||
    process.env.NEON_REALTIME_SECRET ||
    process.env.DATABASE_URL ||
    'h-one-pos-fallback-dev-key';
  return crypto.createHash('sha256').update(`hone-pos-v2:${base}`).digest('hex');
}

function hashPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, 32).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPin(pin: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexHash] = parts;
  const derived = crypto.scryptSync(pin, salt, 32);
  const expected = Buffer.from(hexHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function signSessionToken(payload: Omit<SessionPayload, 'iat' | 'exp'>): string {
  const now = Math.floor(Date.now() / 1000);
  const full: SessionPayload = {
    ...payload,
    iat: now,
    exp: now + 12 * 3600,
  };
  const encoded = Buffer.from(JSON.stringify(full)).toString('base64url');
  const sig = crypto.createHmac('sha256', getSigningSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySessionToken(token: string): SessionPayload | null {
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const encoded = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    if (!['owner', 'manager', 'cashier', 'kitchen'].includes(parsed.role)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function getBearerSession(c: Context): SessionPayload | null {
  const auth = c.req.header('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return null;
  return verifySessionToken(auth.slice(7).trim());
}

function requireAuth(c: Context, allowedRoles?: PosAuthRole[]): SessionPayload | Response {
  const session = getBearerSession(c);
  if (!session) {
    return c.json({ error: 'Sesi tidak valid atau telah berakhir. Silakan masuk kembali.' }, 401);
  }
  if (allowedRoles && !allowedRoles.includes(session.role)) {
    return c.json({ error: 'Akses ditolak untuk peran Anda.' }, 403);
  }
  return session;
}

// Simple sliding-window in-memory rate limiter
const rateMap = new Map<string, { count: number; resetAt: number }>();
function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const entry = rateMap.get(key);
  if (!entry || entry.resetAt <= now) {
    rateMap.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxRequests) return false;
  entry.count += 1;
  return true;
}

function getClientIp(c: Context): string {
  return (
    c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
    c.req.header('x-real-ip') ||
    'unknown'
  );
}

// Allowed CORS origins
const ALLOWED_ORIGINS = new Set([
  'https://h-one-pos.vercel.app',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

function resolveAllowedOrigin(origin: string): string {
  if (!origin) return '';
  if (ALLOWED_ORIGINS.has(origin)) return origin;
  if (/^https:\/\/h-one-pos-[a-z0-9-]+\.vercel\.app$/.test(origin)) return origin;
  return '';
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]{2,48}$/;
const ALLOWED_IMAGE_MIME = new Map<string, string>([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/jpg', 'jpg'],
  ['image/webp', 'webp'],
]);
const MAX_QRIS_BYTES = 2 * 1024 * 1024; // 2 MB

const app = new Hono();

// Strict CORS + security headers
app.use(
  '*',
  cors({
    origin: (origin) => resolveAllowedOrigin(origin),
    allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization'],
    maxAge: 600,
  })
);

app.use('*', async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('Cache-Control', 'no-store');
});

app.onError((err, c) => {
  console.error('[H One POS API Error]', err instanceof Error ? err.message : err);
  return c.json({ ok: false, error: 'Terjadi gangguan pada server API.' }, 500);
});

// ============================================================================
// Health & Public Status
// ============================================================================
app.get('/', (c) =>
  c.json({
    service: 'H One POS API',
    status: 'ok',
  })
);

app.get('/api/health', async (c) => {
  const { rows } = await pool.query('SELECT NOW() AS server_time, current_database() AS db_name');
  return c.json({
    ok: true,
    branch: process.env.NEON_BRANCH ?? 'production',
    postgres: {
      connected: true,
      database: rows[0]?.db_name,
      serverTime: rows[0]?.server_time,
    },
    services: {
      objectStorage: Boolean(process.env.AWS_ENDPOINT_URL_S3 && process.env.AWS_ACCESS_KEY_ID),
      aiGateway: Boolean(process.env.NEON_AI_GATEWAY_BASE_URL && process.env.NEON_AI_GATEWAY_TOKEN),
      realtime: Boolean(
        (process.env.NEON_REALTIME_URL || process.env.REALTIME_PUBLIC_URL) &&
          (process.env.NEON_REALTIME_SECRET || process.env.REALTIME_SIGNING_SECRET)
      ),
    },
  });
});

// ============================================================================
// Authentication & Multi-User RBAC (Lakebase Postgres `pos_user_accounts`)
// ============================================================================
app.post('/api/auth/login', async (c) => {
  const ip = getClientIp(c);
  if (!checkRateLimit(`login:${ip}`, 20, 15 * 60 * 1000)) {
    return c.json({ error: 'Terlalu banyak percobaan login. Coba lagi 15 menit lagi.' }, 429);
  }

  const body = await c.req
    .json<{ role?: string; email?: string; pin?: string }>()
    .catch(() => ({} as { role?: string; email?: string; pin?: string }));

  const pin = String(body.pin || '').trim();
  if (!/^\d{4,8}$/.test(pin)) {
    return c.json({ error: 'PIN harus berupa 4 hingga 8 digit angka.' }, 400);
  }

  let accountRow: {
    id: string;
    tenant_id: string;
    outlet_id: string | null;
    role: PosAuthRole;
    display_name: string;
    email: string;
    pin_hash: string;
    is_active: boolean;
  } | null = null;

  if (body.email && body.email.trim()) {
    const email = body.email.trim().toLowerCase();
    const { rows } = await pool.query(
      `SELECT id, tenant_id, outlet_id, role, display_name, email, pin_hash, is_active
       FROM pos_user_accounts
       WHERE LOWER(email) = $1
       LIMIT 1`,
      [email]
    );
    accountRow = rows[0] ?? null;
  } else if (body.role && ['owner', 'manager', 'cashier', 'kitchen'].includes(body.role)) {
    const { rows } = await pool.query(
      `SELECT id, tenant_id, outlet_id, role, display_name, email, pin_hash, is_active
       FROM pos_user_accounts
       WHERE role = $1 AND is_active = TRUE
       ORDER BY created_at ASC`,
      [body.role]
    );
    accountRow = rows.find((r) => verifyPin(pin, r.pin_hash)) ?? null;
  } else {
    return c.json({ error: 'Pilih peran atau masukkan email staf.' }, 400);
  }

  if (!accountRow || !accountRow.is_active || !verifyPin(pin, accountRow.pin_hash)) {
    return c.json({ error: 'Email, peran, atau PIN tidak sesuai.' }, 401);
  }

  const token = signSessionToken({
    sub: accountRow.id,
    tenantId: accountRow.tenant_id,
    outletId: accountRow.outlet_id,
    role: accountRow.role,
    displayName: accountRow.display_name,
    email: accountRow.email,
  });

  return c.json({
    ok: true,
    token,
    user: {
      id: accountRow.id,
      tenantId: accountRow.tenant_id,
      outletId: accountRow.outlet_id,
      role: accountRow.role,
      displayName: accountRow.display_name,
      email: accountRow.email,
    },
  });
});

app.get('/api/auth/me', (c) => {
  const auth = requireAuth(c);
  if (auth instanceof Response) return auth;
  return c.json({
    ok: true,
    user: {
      id: auth.sub,
      tenantId: auth.tenantId,
      outletId: auth.outletId,
      role: auth.role,
      displayName: auth.displayName,
      email: auth.email,
    },
  });
});

// Supervisor/Manager PIN verification for sensitive POS actions (Void / Refund / Discount override)
app.post('/api/auth/verify-supervisor', async (c) => {
  const auth = requireAuth(c);
  if (auth instanceof Response) return auth;

  const ip = getClientIp(c);
  if (!checkRateLimit(`supervisor:${ip}:${auth.sub}`, 15, 15 * 60 * 1000)) {
    return c.json({ error: 'Terlalu banyak percobaan PIN supervisor.' }, 429);
  }

  const body = await c.req.json<{ pin?: string }>().catch(() => ({} as { pin?: string }));
  const pin = String(body.pin || '').trim();
  if (!/^\d{4,8}$/.test(pin)) {
    return c.json({ error: 'PIN Supervisor harus 4-8 digit angka.' }, 400);
  }

  const { rows } = await pool.query(
    `SELECT id, role, display_name, email, pin_hash
     FROM pos_user_accounts
     WHERE tenant_id = $1 AND role IN ('owner', 'manager') AND is_active = TRUE`,
    [auth.tenantId]
  );

  const matched = rows.find((r) => verifyPin(pin, r.pin_hash));
  if (!matched) {
    return c.json({ ok: false, error: 'PIN Owner/Manager tidak valid.' }, 401);
  }

  return c.json({
    ok: true,
    approvedBy: {
      id: matched.id,
      role: matched.role,
      displayName: matched.display_name,
      email: matched.email,
    },
  });
});

// Multi-user staff account management (Owner / Manager only)
app.get('/api/auth/accounts', async (c) => {
  const auth = requireAuth(c, ['owner', 'manager']);
  if (auth instanceof Response) return auth;

  const { rows } = await pool.query(
    `SELECT id, tenant_id, outlet_id, role, display_name, email, is_active, created_at
     FROM pos_user_accounts
     WHERE tenant_id = $1
     ORDER BY created_at ASC`,
    [auth.tenantId]
  );
  return c.json({ ok: true, accounts: rows });
});

app.post('/api/auth/accounts', async (c) => {
  const auth = requireAuth(c, ['owner', 'manager']);
  if (auth instanceof Response) return auth;

  const body = await c.req
    .json<{ displayName?: string; email?: string; role?: string; pin?: string; outletId?: string | null }>()
    .catch(() => ({} as { displayName?: string; email?: string; role?: string; pin?: string; outletId?: string | null }));

  const displayName = String(body.displayName || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const role = String(body.role || 'cashier') as PosAuthRole;
  const pin = String(body.pin || '').trim();

  if (displayName.length < 2 || displayName.length > 80) {
    return c.json({ error: 'Nama staf harus 2-80 karakter.' }, 400);
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return c.json({ error: 'Format email staf tidak valid.' }, 400);
  }
  if (!['owner', 'manager', 'cashier', 'kitchen'].includes(role)) {
    return c.json({ error: 'Peran staf tidak valid.' }, 400);
  }
  if (role === 'owner' && auth.role !== 'owner') {
    return c.json({ error: 'Hanya Owner yang dapat membuat akun Owner.' }, 403);
  }
  if (!/^\d{4,8}$/.test(pin)) {
    return c.json({ error: 'PIN staf harus 4-8 digit angka.' }, 400);
  }

  const id = `acc-${crypto.randomUUID().slice(0, 12)}`;
  const { rows } = await pool.query(
    `INSERT INTO pos_user_accounts (id, tenant_id, outlet_id, role, display_name, email, pin_hash, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE)
     ON CONFLICT (email) DO UPDATE SET
       display_name = EXCLUDED.display_name,
       role = EXCLUDED.role,
       outlet_id = EXCLUDED.outlet_id,
       pin_hash = EXCLUDED.pin_hash,
       is_active = TRUE,
       updated_at = NOW()
     RETURNING id, tenant_id, outlet_id, role, display_name, email, is_active, created_at`,
    [id, auth.tenantId, body.outletId ?? null, role, displayName, email, hashPin(pin)]
  );

  return c.json({ ok: true, account: rows[0] }, 201);
});

// ============================================================================
// Cross-Device Workspace Snapshot Sync (Lakebase Postgres JSONB)
// ============================================================================
app.get('/api/workspace/sync', async (c) => {
  const auth = requireAuth(c);
  if (auth instanceof Response) return auth;

  const { rows } = await pool.query(
    `SELECT tenant_id, snapshot, updated_by, updated_at
     FROM pos_workspace_snapshots
     WHERE tenant_id = $1`,
    [auth.tenantId]
  );

  if (rows.length === 0) {
    return c.json({ ok: true, exists: false, snapshot: null, updatedAt: null });
  }
  return c.json({
    ok: true,
    exists: true,
    snapshot: rows[0].snapshot,
    updatedBy: rows[0].updated_by,
    updatedAt: rows[0].updated_at,
  });
});

app.post('/api/workspace/sync', async (c) => {
  const auth = requireAuth(c);
  if (auth instanceof Response) return auth;

  const body = await c.req.json<{ snapshot?: Record<string, unknown> }>().catch(() => ({} as { snapshot?: Record<string, unknown> }));
  if (!body.snapshot || typeof body.snapshot !== 'object') {
    return c.json({ error: 'Snapshot workspace tidak valid.' }, 400);
  }

  const serialized = JSON.stringify(body.snapshot);
  if (serialized.length > 5 * 1024 * 1024) {
    return c.json({ error: 'Ukuran snapshot melebihi batas 5 MB.' }, 413);
  }

  const { rows } = await pool.query(
    `INSERT INTO pos_workspace_snapshots (tenant_id, snapshot, updated_by, updated_at)
     VALUES ($1, $2::jsonb, $3, NOW())
     ON CONFLICT (tenant_id) DO UPDATE SET
       snapshot = EXCLUDED.snapshot,
       updated_by = EXCLUDED.updated_by,
       updated_at = NOW()
     RETURNING updated_at`,
    [auth.tenantId, serialized, `${auth.displayName} (${auth.role})`]
  );

  return c.json({ ok: true, updatedAt: rows[0]?.updated_at });
});

// ============================================================================
// Audit Logs (Void / Refund / Shift / Settings Trail)
// ============================================================================
app.get('/api/audit-logs', async (c) => {
  const auth = requireAuth(c, ['owner', 'manager']);
  if (auth instanceof Response) return auth;

  const outletId = c.req.query('outletId');
  const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') || 50)));
  const { rows } = outletId
    ? await pool.query(
        `SELECT id, tenant_id, outlet_id, actor_role, actor_name, action, entity_type, entity_id, reason, meta, created_at
         FROM pos_audit_logs
         WHERE tenant_id = $1 AND outlet_id = $2
         ORDER BY created_at DESC
         LIMIT $3`,
        [auth.tenantId, outletId, limit]
      )
    : await pool.query(
        `SELECT id, tenant_id, outlet_id, actor_role, actor_name, action, entity_type, entity_id, reason, meta, created_at
         FROM pos_audit_logs
         WHERE tenant_id = $1
         ORDER BY created_at DESC
         LIMIT $2`,
        [auth.tenantId, limit]
      );
  return c.json({ ok: true, logs: rows });
});

app.post('/api/audit-logs', async (c) => {
  const auth = requireAuth(c);
  if (auth instanceof Response) return auth;

  const p = await c.req.json<Record<string, unknown>>();
  const id = String(p.id || crypto.randomUUID());
  const outletId = String(p.outletId || 'outlet-kmg-01');
  const action = String(p.action || 'event').slice(0, 64);
  const entityType = String(p.entityType || 'order').slice(0, 40);
  const entityId = String(p.entityId || '').slice(0, 80);
  const reason = String(p.reason || '').slice(0, 300);

  const { rows } = await pool.query(
    `INSERT INTO pos_audit_logs (
       id, tenant_id, outlet_id, actor_role, actor_name, action, entity_type, entity_id, reason, meta, created_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,COALESCE($11::timestamptz, NOW()))
     ON CONFLICT (id) DO NOTHING
     RETURNING id, created_at`,
    [
      id,
      auth.tenantId,
      outletId,
      String(p.actorRole || auth.role),
      String(p.actorName || auth.displayName),
      action,
      entityType,
      entityId,
      reason,
      JSON.stringify(p.meta ?? {}),
      p.createdAt ?? null,
    ]
  );

  return c.json({ ok: true, log: rows[0] ?? { id } }, 201);
});

// ============================================================================
// Lakebase Postgres: Orders, Stock Ledger, Shifts (Authenticated)
// ============================================================================
app.get('/api/orders', async (c) => {
  const auth = requireAuth(c);
  if (auth instanceof Response) return auth;

  const outletId = c.req.query('outletId');
  const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') || 50)));
  const { rows } = outletId
    ? await pool.query(
        `SELECT id, tenant_id, outlet_id, table_name, customer_name, invoice_number, order_type, status,
                items, subtotal, discount_amount, service_charge_amount, dpp_amount, tax_amount, grand_total, total_cogs,
                payment_method, created_offline, void_reason, voided_by, voided_at, synced_at, created_at, paid_at
         FROM pos_orders
         WHERE tenant_id = $1 AND outlet_id = $2
         ORDER BY created_at DESC
         LIMIT $3`,
        [auth.tenantId, outletId, limit]
      )
    : await pool.query(
        `SELECT id, tenant_id, outlet_id, table_name, customer_name, invoice_number, order_type, status,
                items, subtotal, discount_amount, service_charge_amount, dpp_amount, tax_amount, grand_total, total_cogs,
                payment_method, created_offline, void_reason, voided_by, voided_at, synced_at, created_at, paid_at
         FROM pos_orders
         WHERE tenant_id = $1
         ORDER BY created_at DESC
         LIMIT $2`,
        [auth.tenantId, limit]
      );
  return c.json({ orders: rows });
});

app.post('/api/orders', async (c) => {
  const auth = requireAuth(c);
  if (auth instanceof Response) return auth;

  const p = await c.req.json<Record<string, unknown>>();
  if (!p.id || !p.invoiceNumber) {
    return c.json({ error: 'id dan invoiceNumber wajib diisi.' }, 400);
  }

  const { rows } = await pool.query(
    `INSERT INTO pos_orders (
      id, tenant_id, outlet_id, shift_id, table_id, table_name, member_id, member_name,
      invoice_number, customer_name, order_type, status, items,
      subtotal, discount_code, discount_amount, points_redeemed, points_discount_amount, points_earned,
      service_charge_amount, dpp_amount, tax_amount, grand_total, total_cogs,
      payment_method, amount_tendered, change_amount, created_by_role, created_offline,
      void_reason, voided_by, voided_at, synced_at, created_at, paid_at
    ) VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,
      $9,$10,$11,$12,$13::jsonb,
      $14,$15,$16,$17,$18,$19,
      $20,$21,$22,$23,$24,
      $25,$26,$27,$28,$29,
      $30,$31,$32::timestamptz,NOW(), COALESCE($33::timestamptz, NOW()), $34::timestamptz
    )
    ON CONFLICT (id) DO UPDATE SET
      status = EXCLUDED.status,
      items = EXCLUDED.items,
      subtotal = EXCLUDED.subtotal,
      discount_code = EXCLUDED.discount_code,
      discount_amount = EXCLUDED.discount_amount,
      points_redeemed = EXCLUDED.points_redeemed,
      points_discount_amount = EXCLUDED.points_discount_amount,
      points_earned = EXCLUDED.points_earned,
      service_charge_amount = EXCLUDED.service_charge_amount,
      dpp_amount = EXCLUDED.dpp_amount,
      tax_amount = EXCLUDED.tax_amount,
      grand_total = EXCLUDED.grand_total,
      total_cogs = EXCLUDED.total_cogs,
      payment_method = EXCLUDED.payment_method,
      amount_tendered = EXCLUDED.amount_tendered,
      change_amount = EXCLUDED.change_amount,
      void_reason = EXCLUDED.void_reason,
      voided_by = EXCLUDED.voided_by,
      voided_at = EXCLUDED.voided_at,
      synced_at = NOW(),
      paid_at = EXCLUDED.paid_at
    RETURNING id, invoice_number, synced_at, pg_current_xact_id()::text AS txid`,
    [
      p.id,
      auth.tenantId,
      p.outletId || 'outlet-kmg-01',
      p.shiftId ?? null,
      p.tableId ?? null,
      p.tableName ?? null,
      p.memberId ?? null,
      p.memberName ?? null,
      p.invoiceNumber,
      String(p.customerName || 'Tamu').slice(0, 120),
      p.orderType || 'dine_in',
      p.status || 'open',
      JSON.stringify(p.items ?? []),
      Number(p.subtotal ?? 0),
      p.discountCode ?? null,
      Number(p.discountAmount ?? 0),
      Number(p.pointsRedeemed ?? 0),
      Number(p.pointsDiscountAmount ?? 0),
      Number(p.pointsEarned ?? 0),
      Number(p.serviceChargeAmount ?? 0),
      Number(p.dppAmount ?? 0),
      Number(p.taxAmount ?? 0),
      Number(p.grandTotal ?? 0),
      Number(p.totalCogs ?? 0),
      p.paymentMethod ?? null,
      p.amountTendered ?? null,
      p.changeAmount ?? null,
      p.createdByRole || auth.role,
      Boolean(p.createdOffline),
      p.voidReason ?? null,
      p.voidedBy ?? null,
      p.voidedAt ?? null,
      p.createdAt ?? null,
      p.paidAt ?? null,
    ]
  );
  return c.json({ ok: true, order: rows[0], txid: rows[0]?.txid }, 201);
});

app.post('/api/stock-movements', async (c) => {
  const auth = requireAuth(c);
  if (auth instanceof Response) return auth;

  const p = await c.req.json<Record<string, unknown>>();
  if (!p.id || !p.ingredientId || !p.idempotencyKey) {
    return c.json({ error: 'id, ingredientId, dan idempotencyKey wajib diisi.' }, 400);
  }

  const { rows } = await pool.query(
    `INSERT INTO pos_stock_movements (
      id, tenant_id, outlet_id, ingredient_id, ingredient_name, type,
      qty_delta, unit_cost, reference_id, note, idempotency_key, created_at
    ) VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,COALESCE($12::timestamptz, NOW())
    )
    ON CONFLICT (idempotency_key) DO NOTHING
    RETURNING id, pg_current_xact_id()::text AS txid`,
    [
      p.id,
      auth.tenantId,
      p.outletId || 'outlet-kmg-01',
      p.ingredientId,
      String(p.ingredientName || 'Bahan').slice(0, 120),
      p.type || 'sale_deduction',
      Number(p.qtyDelta ?? 0),
      Number(p.unitCost ?? 0),
      p.referenceId ?? null,
      String(p.note || '').slice(0, 240),
      p.idempotencyKey,
      p.createdAt ?? null,
    ]
  );
  return c.json({
    ok: true,
    inserted: rows.length > 0,
    txid: rows[0]?.txid ?? null,
  });
});

app.post('/api/shifts', async (c) => {
  const auth = requireAuth(c, ['owner', 'manager', 'cashier']);
  if (auth instanceof Response) return auth;

  const p = await c.req.json<Record<string, unknown>>();
  if (!p.id) {
    return c.json({ error: 'id shift wajib diisi.' }, 400);
  }

  const { rows } = await pool.query(
    `INSERT INTO pos_shifts (
      id, tenant_id, outlet_id, cashier_name, opened_at, closed_at,
      opening_cash, expected_cash, actual_cash, cash_difference, status, notes
    ) VALUES (
      $1,$2,$3,$4,COALESCE($5::timestamptz, NOW()),$6::timestamptz,$7,$8,$9,$10,$11,$12
    )
    ON CONFLICT (id) DO UPDATE SET
      closed_at = EXCLUDED.closed_at,
      expected_cash = EXCLUDED.expected_cash,
      actual_cash = EXCLUDED.actual_cash,
      cash_difference = EXCLUDED.cash_difference,
      status = EXCLUDED.status,
      notes = EXCLUDED.notes
    RETURNING id, status, pg_current_xact_id()::text AS txid`,
    [
      p.id,
      auth.tenantId,
      p.outletId || 'outlet-kmg-01',
      String(p.cashierName || auth.displayName).slice(0, 120),
      p.openedAt ?? null,
      p.closedAt ?? null,
      Number(p.openingCash ?? 0),
      Number(p.expectedCash ?? 0),
      p.actualCash ?? null,
      p.cashDifference ?? null,
      p.status || 'open',
      String(p.notes ?? '').slice(0, 300),
    ]
  );
  return c.json({ ok: true, shift: rows[0], txid: rows[0]?.txid });
});

// ============================================================================
// Neon Realtime: Seal Live SQL Queries for KDS & Live Order Feed
// ============================================================================
app.post('/api/realtime/orders', async (c) => {
  const auth = requireAuth(c);
  if (auth instanceof Response) return auth;

  const body = await c.req.json<{ outletId?: string }>().catch(() => ({} as { outletId?: string }));
  const outletId = body.outletId || 'outlet-kmg-01';
  if (!VALID_ID_RE.test(outletId)) {
    return c.json({ error: 'outletId tidak valid.' }, 400);
  }

  const query = rawSql<{
    id: string;
    outlet_id: string;
    invoice_number: string;
    table_name: string | null;
    customer_name: string;
    status: string;
    grand_total: string;
    created_at: string;
  }>(
    `SELECT id, outlet_id, invoice_number, table_name, customer_name, status, grand_total, created_at
     FROM pos_orders
     WHERE tenant_id = $1 AND outlet_id = $2
     ORDER BY created_at DESC
     LIMIT 50`,
    [auth.tenantId, outletId]
  );
  const sealed = await getRealtime().seal({ query });
  return c.json(sealed);
});

// ============================================================================
// Neon Object Storage: Hardened QRIS Upload (PNG/JPG/WEBP only, <=2MB, RBAC)
// ============================================================================
app.post('/api/storage/qris', async (c) => {
  const auth = requireAuth(c, ['owner', 'manager']);
  if (auth instanceof Response) return auth;

  const body = await c.req
    .json<{ outletId?: string; dataUrl?: string }>()
    .catch(() => ({} as { outletId?: string; dataUrl?: string }));

  const outletId = String(body.outletId || '').trim();
  const dataUrl = String(body.dataUrl || '').trim();

  if (!outletId || !VALID_ID_RE.test(outletId)) {
    return c.json({ error: 'Format outletId tidak valid.' }, 400);
  }

  const match = dataUrl.match(/^data:([a-zA-Z0-9/+.-]+);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    return c.json({ error: 'Format gambar tidak didukung. Unggah file PNG, JPG, atau WEBP.' }, 415);
  }

  const contentType = match[1].toLowerCase();
  const ext = ALLOWED_IMAGE_MIME.get(contentType);
  if (!ext) {
    return c.json(
      { error: `Tipe file "${contentType}" ditolak demi keamanan. Gunakan PNG, JPG, atau WEBP.` },
      415
    );
  }

  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.byteLength === 0 || buffer.byteLength > MAX_QRIS_BYTES) {
    return c.json({ error: 'Ukuran file gambar maksimal 2 MB.' }, 413);
  }

  const assetId = crypto.randomUUID();
  const objectKey = `qris/${auth.tenantId}/${outletId}/${assetId}.${ext}`;

  await s3.send(
    new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: objectKey,
      Body: buffer,
      ContentType: contentType,
      CacheControl: 'private, max-age=3600',
    })
  );

  await pool.query(
    `INSERT INTO pos_assets (id, tenant_id, outlet_id, kind, bucket, object_key, content_type, size_bytes)
     VALUES ($1, $2, $3, 'qris', $4, $5, $6, $7)`,
    [assetId, auth.tenantId, outletId, BUCKET_NAME, objectKey, contentType, buffer.byteLength]
  );

  const presignedUrl = await getSignedUrl(
    s3,
    new GetObjectCommand({ Bucket: BUCKET_NAME, Key: objectKey }),
    { expiresIn: 3600 }
  );

  return c.json({
    ok: true,
    assetId,
    bucket: BUCKET_NAME,
    key: objectKey,
    sizeBytes: buffer.byteLength,
    contentType,
    url: presignedUrl,
  });
});

app.get('/api/storage/list', async (c) => {
  const auth = requireAuth(c, ['owner', 'manager']);
  if (auth instanceof Response) return auth;

  const tenantPrefix = `qris/${auth.tenantId}/`;
  const requested = c.req.query('prefix') || tenantPrefix;
  if (!requested.startsWith('qris/') || requested.includes('..')) {
    return c.json({ error: 'Prefix objek tidak diizinkan.' }, 403);
  }
  const safePrefix = requested.startsWith(tenantPrefix) ? requested : tenantPrefix;

  const res = await s3.send(
    new ListObjectsV2Command({
      Bucket: BUCKET_NAME,
      Prefix: safePrefix,
      MaxKeys: 25,
    })
  );
  return c.json({
    bucket: BUCKET_NAME,
    prefix: safePrefix,
    count: res.Contents?.length ?? 0,
    objects: (res.Contents ?? []).map((obj) => ({
      key: obj.Key,
      size: obj.Size,
      lastModified: obj.LastModified,
    })),
  });
});

app.get('/api/storage/presign', async (c) => {
  const auth = requireAuth(c, ['owner', 'manager']);
  if (auth instanceof Response) return auth;

  const key = String(c.req.query('key') || '').trim();
  const tenantPrefix = `qris/${auth.tenantId}/`;
  if (!key || !key.startsWith(tenantPrefix) || key.includes('..')) {
    return c.json({ error: 'Akses key objek tidak diizinkan.' }, 403);
  }

  const url = await getSignedUrl(
    s3,
    new GetObjectCommand({ Bucket: BUCKET_NAME, Key: key }),
    { expiresIn: 900 }
  );
  return c.json({ key, url });
});

// ============================================================================
// Neon AI Gateway: Business Insights (Owner/Manager, Rate-Limited, Safe Fallback)
// ============================================================================
function buildDeterministicHorecaAdvice(summary: {
  outletName: string;
  netSales?: number;
  totalRevenue: number;
  grossProfit: number;
  grossMarginPct: number;
  orderCount: number;
  topMenus: Array<{ name: string; qty: number; revenue: number }>;
  lowStockNames: string[];
}): string {
  const bullets: string[] = [];
  if (summary.lowStockNames.length > 0) {
    bullets.push(
      `1. Segera restock ${summary.lowStockNames.slice(0, 3).join(', ')} agar menu utama tidak sold-out saat jam ramai dan margin HPP tetap stabil.`
    );
  } else {
    bullets.push(
      `1. Stok bahan baku di ${summary.outletName} berada pada level aman; pertahankan stok opname rutin di akhir shift untuk mencegah shrinkage.`
    );
  }

  const top = summary.topMenus[0];
  if (top) {
    bullets.push(
      `2. Buat paket bundling "${top.name}" (${top.qty}x terjual) dengan camilan atau minuman margin tinggi untuk mendongkrak rata-rata nilai struk.`
    );
  } else {
    bullets.push(
      `2. Aktifkan promo voucher paket makan + minum untuk meningkatkan volume transaksi awal shift.`
    );
  }

  if (summary.grossMarginPct < 60) {
    bullets.push(
      `3. Margin kotor saat ini ${summary.grossMarginPct}% (di bawah target HORECA 65%); tinjau ulang takaran resep BOM dan harga supplier bahan utama.`
    );
  } else {
    bullets.push(
      `3. Margin kotor bersih terjaga kuat di ${summary.grossMarginPct}% dari ${summary.orderCount} transaksi; pastikan pemisahan kas PBJT 10% & Service Charge disisihkan rutin untuk pelaporan SPTPD bulanan.`
    );
  }
  return bullets.join('\n');
}

app.get('/api/ai/models', async (c) => {
  const auth = requireAuth(c, ['owner', 'manager']);
  if (auth instanceof Response) return auth;

  const baseUrl = process.env.NEON_AI_GATEWAY_BASE_URL;
  const token = process.env.NEON_AI_GATEWAY_TOKEN;
  if (!baseUrl || !token) {
    return c.json({ ok: false, error: 'AI Gateway belum dikonfigurasi.' }, 503);
  }

  const res = await fetch(`${baseUrl}/v1/models`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await res.json()) as {
    data?: Array<{ id: string; name?: string; owned_by?: string; enabled?: boolean }>;
  };

  const models = data.data ?? [];
  const enabledModels = models.filter((m) => m.enabled);

  return c.json({
    ok: res.ok,
    totalModels: models.length,
    enabledCount: enabledModels.length,
    enabledModels: enabledModels.slice(0, 10).map((m) => ({ id: m.id, name: m.name, ownedBy: m.owned_by })),
  });
});

app.post('/api/ai/insights', async (c) => {
  const auth = requireAuth(c, ['owner', 'manager']);
  if (auth instanceof Response) return auth;

  if (!checkRateLimit(`ai:${auth.sub}`, 20, 60 * 60 * 1000)) {
    return c.json({ ok: false, status: 'rate_limited', message: 'Batas permintaan analisa tercapai. Coba lagi nanti.' }, 429);
  }

  const summary = await c.req.json<{
    outletName: string;
    netSales?: number;
    totalRevenue: number;
    grossProfit: number;
    grossMarginPct: number;
    orderCount: number;
    topMenus: Array<{ name: string; qty: number; revenue: number }>;
    lowStockNames: string[];
  }>();

  const baseUrl = process.env.NEON_AI_GATEWAY_BASE_URL;
  const token = process.env.NEON_AI_GATEWAY_TOKEN;

  if (baseUrl && token) {
    try {
      const modelsRes = await fetch(`${baseUrl}/v1/models`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const modelsJson = (await modelsRes.json()) as {
        data?: Array<{ id: string; enabled?: boolean }>;
      };
      const catalog = modelsJson.data ?? [];
      const enabledModel =
        catalog.find((m) => m.enabled && (m.id.includes('mini') || m.id.includes('flash') || m.id.includes('haiku'))) ??
        catalog.find((m) => m.enabled);

      if (enabledModel) {
        const prompt = `Anda adalah konsultan operasional HORECA Indonesia untuk ${summary.outletName}.
Data hari ini:
- Penjualan Bersih (Net): Rp${summary.netSales ?? summary.totalRevenue} (${summary.orderCount} transaksi)
- Laba Kotor (HPP): Rp${summary.grossProfit} (margin ${summary.grossMarginPct}%)
- Menu terlaris: ${summary.topMenus.map((m) => `${m.name} (${m.qty}x)`).join(', ') || 'belum ada'}
- Stok menipis: ${summary.lowStockNames.join(', ') || 'aman'}

Berikan 3 rekomendasi taktis singkat (maks 1 kalimat per poin) dalam Bahasa Indonesia untuk menaikkan omzet & menjaga margin HPP hari ini.`;

        const completionRes = await fetch(`${baseUrl}/v1/chat/completions`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: enabledModel.id,
            messages: [{ role: 'user', content: prompt }],
            max_tokens: 280,
          }),
        });

        if (completionRes.ok) {
          const completion = (await completionRes.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const text = completion.choices?.[0]?.message?.content?.trim();
          if (text) {
            return c.json({
              ok: true,
              status: 'completed',
              source: 'cloud-gateway',
              model: enabledModel.id,
              insight: text,
            });
          }
        }
      }
    } catch (err) {
      console.error('[AI Gateway fallback]', err instanceof Error ? err.message : err);
    }
  }

  // Clean, zero-leak deterministic HORECA analytics fallback (no internal console URLs exposed!)
  return c.json({
    ok: true,
    status: 'completed',
    source: 'horeca-engine',
    model: 'H One Operational Analytics',
    insight: buildDeterministicHorecaAdvice(summary),
  });
});

export default app;
