import { Hono } from 'hono';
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

// 1. Lakebase Postgres — module-scope node-postgres Pool (reused across isolate requests)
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

// 2. Neon Object Storage — S3-compatible client (forcePathStyle is required for Neon)
const BUCKET_NAME = 'uploads';
const s3 = new S3Client({
  forcePathStyle: true,
});

// 3. Neon Realtime — server-side sealed live SQL queries (lazy init using declared env var)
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

const app = new Hono();

app.use(
  '*',
  cors({
    origin: '*',
    allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization'],
  })
);

// Health & Service Diagnostics
app.get('/', (c) =>
  c.json({
    service: 'H One POS API (Neon Functions)',
    branch: process.env.NEON_BRANCH ?? 'unknown',
    status: 'ok',
  })
);

app.get('/api/health', async (c) => {
  const { rows } = await pool.query('SELECT NOW() AS server_time, current_database() AS db_name');
  return c.json({
    ok: true,
    branch: process.env.NEON_BRANCH ?? 'production',
    branchId: process.env.NEON_BRANCH_ID ?? null,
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
// Lakebase Postgres: Orders, Stock Ledger, Shifts
// ============================================================================
app.get('/api/orders', async (c) => {
  const outletId = c.req.query('outletId');
  const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') || 50)));
  const { rows } = outletId
    ? await pool.query(
        `SELECT id, tenant_id, outlet_id, table_name, customer_name, invoice_number, order_type, status,
                items, subtotal, discount_amount, service_charge_amount, tax_amount, grand_total, total_cogs,
                payment_method, created_offline, synced_at, created_at, paid_at
         FROM pos_orders
         WHERE outlet_id = $1
         ORDER BY created_at DESC
         LIMIT $2`,
        [outletId, limit]
      )
    : await pool.query(
        `SELECT id, tenant_id, outlet_id, table_name, customer_name, invoice_number, order_type, status,
                items, subtotal, discount_amount, service_charge_amount, tax_amount, grand_total, total_cogs,
                payment_method, created_offline, synced_at, created_at, paid_at
         FROM pos_orders
         ORDER BY created_at DESC
         LIMIT $1`,
        [limit]
      );
  return c.json({ orders: rows });
});

app.post('/api/orders', async (c) => {
  const p = await c.req.json<Record<string, unknown>>();
  const { rows } = await pool.query(
    `INSERT INTO pos_orders (
      id, tenant_id, outlet_id, shift_id, table_id, table_name, member_id, member_name,
      invoice_number, customer_name, order_type, status, items,
      subtotal, discount_code, discount_amount, points_redeemed, points_discount_amount, points_earned,
      service_charge_amount, tax_amount, grand_total, total_cogs,
      payment_method, amount_tendered, change_amount, created_by_role, created_offline,
      synced_at, created_at, paid_at
    ) VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,
      $9,$10,$11,$12,$13::jsonb,
      $14,$15,$16,$17,$18,$19,
      $20,$21,$22,$23,
      $24,$25,$26,$27,$28,
      NOW(), COALESCE($29::timestamptz, NOW()), $30::timestamptz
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
      tax_amount = EXCLUDED.tax_amount,
      grand_total = EXCLUDED.grand_total,
      total_cogs = EXCLUDED.total_cogs,
      payment_method = EXCLUDED.payment_method,
      amount_tendered = EXCLUDED.amount_tendered,
      change_amount = EXCLUDED.change_amount,
      synced_at = NOW(),
      paid_at = EXCLUDED.paid_at
    RETURNING id, invoice_number, synced_at, pg_current_xact_id()::text AS txid`,
    [
      p.id,
      p.tenantId || 'tenant-h-one-01',
      p.outletId || 'outlet-kmg-01',
      p.shiftId ?? null,
      p.tableId ?? null,
      p.tableName ?? null,
      p.memberId ?? null,
      p.memberName ?? null,
      p.invoiceNumber,
      p.customerName || 'Tamu',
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
      Number(p.taxAmount ?? 0),
      Number(p.grandTotal ?? 0),
      Number(p.totalCogs ?? 0),
      p.paymentMethod ?? null,
      p.amountTendered ?? null,
      p.changeAmount ?? null,
      p.createdByRole || 'cashier',
      Boolean(p.createdOffline),
      p.createdAt ?? null,
      p.paidAt ?? null,
    ]
  );
  return c.json({ ok: true, order: rows[0], txid: rows[0]?.txid }, 201);
});

app.post('/api/stock-movements', async (c) => {
  const p = await c.req.json<Record<string, unknown>>();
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
      p.tenantId || 'tenant-h-one-01',
      p.outletId || 'outlet-kmg-01',
      p.ingredientId,
      p.ingredientName || 'Bahan',
      p.type || 'sale_deduction',
      Number(p.qtyDelta ?? 0),
      Number(p.unitCost ?? 0),
      p.referenceId ?? null,
      p.note || '',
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
  const p = await c.req.json<Record<string, unknown>>();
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
      p.tenantId || 'tenant-h-one-01',
      p.outletId || 'outlet-kmg-01',
      p.cashierName || 'Kasir',
      p.openedAt ?? null,
      p.closedAt ?? null,
      Number(p.openingCash ?? 0),
      Number(p.expectedCash ?? 0),
      p.actualCash ?? null,
      p.cashDifference ?? null,
      p.status || 'open',
      p.notes ?? '',
    ]
  );
  return c.json({ ok: true, shift: rows[0], txid: rows[0]?.txid });
});

// ============================================================================
// Neon Realtime: Seal Live SQL Queries for KDS & Live Order Feed
// ============================================================================
app.post('/api/realtime/orders', async (c) => {
  const body = await c.req.json<{ outletId?: string }>().catch(() => ({} as { outletId?: string }));
  const outletId = body.outletId || 'outlet-kmg-01';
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
     WHERE outlet_id = $1
     ORDER BY created_at DESC
     LIMIT 50`,
    [outletId]
  );
  const sealed = await getRealtime().seal({ query });
  return c.json(sealed);
});

// ============================================================================
// Neon Object Storage: QRIS & Receipt Asset Upload + Presigned URLs
// ============================================================================
app.post('/api/storage/qris', async (c) => {
  const body = await c.req.json<{
    tenantId?: string;
    outletId: string;
    dataUrl: string;
    filename?: string;
  }>();

  if (!body.dataUrl || !body.outletId) {
    return c.json({ error: 'outletId and dataUrl are required' }, 400);
  }

  const match = body.dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  let contentType = 'image/png';
  let buffer: Buffer;

  if (match) {
    contentType = match[1];
    buffer = Buffer.from(match[2], 'base64');
  } else if (body.dataUrl.startsWith('data:image/svg+xml;utf8,')) {
    contentType = 'image/svg+xml';
    buffer = Buffer.from(decodeURIComponent(body.dataUrl.slice('data:image/svg+xml;utf8,'.length)), 'utf8');
  } else {
    buffer = Buffer.from(body.dataUrl, 'utf8');
    contentType = 'text/plain';
  }

  const ext = contentType.includes('svg')
    ? 'svg'
    : contentType.includes('jpeg') || contentType.includes('jpg')
    ? 'jpg'
    : contentType.includes('webp')
    ? 'webp'
    : 'png';

  const assetId = crypto.randomUUID();
  const objectKey = `qris/${body.outletId}/${assetId}.${ext}`;

  await s3.send(
    new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: objectKey,
      Body: buffer,
      ContentType: contentType,
      CacheControl: 'public, max-age=31536000, immutable',
    })
  );

  await pool.query(
    `INSERT INTO pos_assets (id, tenant_id, outlet_id, kind, bucket, object_key, content_type, size_bytes)
     VALUES ($1, $2, $3, 'qris', $4, $5, $6, $7)`,
    [assetId, body.tenantId || 'tenant-h-one-01', body.outletId, BUCKET_NAME, objectKey, contentType, buffer.byteLength]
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
  const prefix = c.req.query('prefix') || 'qris/';
  const res = await s3.send(
    new ListObjectsV2Command({
      Bucket: BUCKET_NAME,
      Prefix: prefix,
      MaxKeys: 25,
    })
  );
  return c.json({
    bucket: BUCKET_NAME,
    prefix,
    count: res.Contents?.length ?? 0,
    objects: (res.Contents ?? []).map((obj) => ({
      key: obj.Key,
      size: obj.Size,
      lastModified: obj.LastModified,
    })),
  });
});

app.get('/api/storage/presign', async (c) => {
  const key = c.req.query('key');
  if (!key) return c.json({ error: 'key query parameter required' }, 400);
  const url = await getSignedUrl(
    s3,
    new GetObjectCommand({ Bucket: BUCKET_NAME, Key: key }),
    { expiresIn: 3600 }
  );
  return c.json({ key, url });
});

// ============================================================================
// Neon AI Gateway: Live Model Discovery & AI Business Advisor for Cafe/Resto
// ============================================================================
app.get('/api/ai/models', async (c) => {
  const baseUrl = process.env.NEON_AI_GATEWAY_BASE_URL;
  const token = process.env.NEON_AI_GATEWAY_TOKEN;
  if (!baseUrl || !token) {
    return c.json({ error: 'Neon AI Gateway env vars not configured' }, 500);
  }

  const res = await fetch(`${baseUrl}/v1/models`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await res.json()) as {
    data?: Array<{
      id: string;
      name?: string;
      owned_by?: string;
      enabled?: boolean;
      unavailable_reason?: string;
      recovery_url?: string;
    }>;
  };

  const models = data.data ?? [];
  const enabledModels = models.filter((m) => m.enabled);
  const sampleLocked = models.find((m) => !m.enabled);

  return c.json({
    ok: res.ok,
    httpStatus: res.status,
    totalModels: models.length,
    enabledCount: enabledModels.length,
    enabledModels: enabledModels.slice(0, 10).map((m) => ({ id: m.id, name: m.name, ownedBy: m.owned_by })),
    unavailableReason: enabledModels.length === 0 ? sampleLocked?.unavailable_reason ?? null : null,
    recoveryUrl: enabledModels.length === 0 ? sampleLocked?.recovery_url ?? null : null,
  });
});

app.post('/api/ai/insights', async (c) => {
  const baseUrl = process.env.NEON_AI_GATEWAY_BASE_URL;
  const token = process.env.NEON_AI_GATEWAY_TOKEN;
  if (!baseUrl || !token) {
    return c.json({ error: 'Neon AI Gateway env vars not configured' }, 500);
  }

  const summary = await c.req.json<{
    outletName: string;
    totalRevenue: number;
    grossProfit: number;
    grossMarginPct: number;
    orderCount: number;
    topMenus: Array<{ name: string; qty: number; revenue: number }>;
    lowStockNames: string[];
  }>();

  // Discover live enabled models on this branch first
  const modelsRes = await fetch(`${baseUrl}/v1/models`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const modelsJson = (await modelsRes.json()) as {
    data?: Array<{ id: string; enabled?: boolean; unavailable_reason?: string; recovery_url?: string }>;
  };
  const catalog = modelsJson.data ?? [];
  const enabledModel =
    catalog.find((m) => m.enabled && (m.id.includes('mini') || m.id.includes('flash') || m.id.includes('haiku'))) ??
    catalog.find((m) => m.enabled);

  if (!enabledModel) {
    const locked = catalog[0];
    return c.json({
      ok: true,
      status: 'credits_required',
      gatewayReachable: modelsRes.ok,
      catalogCount: catalog.length,
      unavailableReason: locked?.unavailable_reason ?? 'paid_plan_required',
      recoveryUrl: locked?.recovery_url ?? 'https://console.neon.tech',
      message:
        'Neon AI Gateway terhubung, tetapi akun Neon ini belum memiliki AI Gateway credits. Tambahkan credits di Neon Billing agar model LLM aktif otomatis.',
    });
  }

  const prompt = `Kamu adalah konsultan bisnis F&B untuk ${summary.outletName}.
Data hari ini:
- Omzet: Rp${summary.totalRevenue} (${summary.orderCount} transaksi)
- Laba Kotor (HPP): Rp${summary.grossProfit} (margin ${summary.grossMarginPct}%)
- Menu terlaris: ${summary.topMenus.map((m) => `${m.name} (${m.qty}x)`).join(', ') || 'belum ada'}
- Stok menipis: ${summary.lowStockNames.join(', ') || 'aman'}

Berikan 3 rekomendasi taktis singkat (maks 1 kalimat per poin) dalam Bahasa Indonesia untuk menaikkan omzet & menjaga stok hari ini.`;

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

  if (!completionRes.ok) {
    const errText = await completionRes.text();
    return c.json(
      {
        ok: false,
        status: 'gateway_error',
        httpStatus: completionRes.status,
        detail: errText,
      },
      completionRes.status as 400
    );
  }

  const completion = (await completionRes.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };

  return c.json({
    ok: true,
    status: 'completed',
    model: enabledModel.id,
    insight: completion.choices?.[0]?.message?.content ?? '',
  });
});

export default app;
