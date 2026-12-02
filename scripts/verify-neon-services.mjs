import dotenv from 'dotenv';
import { createRealtimeClient, nodePostgresParsers } from '@neon/realtime/client';

dotenv.config({ path: '.env.local', override: false });

const branchId = process.env.NEON_BRANCH_ID;
const hostSuffix = process.env.NEON_FUNCTION_HOST_SUFFIX;
const realtimeUrl = process.env.NEON_REALTIME_URL;

if (!branchId || !hostSuffix) {
  console.error('Missing NEON_BRANCH_ID or NEON_FUNCTION_HOST_SUFFIX in .env.local');
  process.exit(1);
}

const HELLO_URL = `https://${branchId}-hello${hostSuffix}`;
const API_URL = `https://${branchId}-posapi${hostSuffix}`;

async function main() {
  console.log('=== H One POS — End-to-End Neon 5-Service Verification ===');
  console.log('posapi URL:', API_URL);

  // 1. Neon Functions (`hello` + `posapi /api/health`)
  const helloRes = await fetch(HELLO_URL);
  const helloText = await helloRes.text();
  console.log(`\n[1/5] Neon Functions (hello): HTTP ${helloRes.status} -> "${helloText.trim()}"`);
  if (!helloRes.ok) throw new Error('hello function failed');

  const healthRes = await fetch(`${API_URL}/api/health`);
  const health = await healthRes.json();
  console.log(`[1/5] Neon Functions (posapi /api/health): HTTP ${healthRes.status} ->`, JSON.stringify(health));
  if (!healthRes.ok || !health.postgres?.connected) throw new Error('posapi health/postgres failed');

  // 2. Lakebase Postgres (Write Order + Stock Movement + Read Back)
  const testOrderId = `neon-e2e-${Date.now()}`;
  const testInvoice = `KMG-NEON-${String(Date.now()).slice(-6)}`;
  const orderRes = await fetch(`${API_URL}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: testOrderId,
      tenantId: 'tenant-h-one-01',
      outletId: 'outlet-kmg-01',
      tableName: 'Meja 7',
      invoiceNumber: testInvoice,
      customerName: 'Neon E2E Verification',
      orderType: 'dine_in',
      status: 'paid',
      items: [{ id: 'i1', nameSnapshot: 'Kopi Susu H One', qty: 1, unitPrice: 28000, lineTotal: 28000 }],
      subtotal: 28000,
      serviceChargeAmount: 1400,
      taxAmount: 2940,
      grandTotal: 32340,
      totalCogs: 7980,
      paymentMethod: 'qris',
      createdOffline: false,
    }),
  });
  const orderJson = await orderRes.json();
  console.log(`\n[2/5] Lakebase Postgres (POST /api/orders): HTTP ${orderRes.status} ->`, JSON.stringify(orderJson));
  if (!orderRes.ok || !orderJson.txid) throw new Error('Postgres order insert failed');

  const listOrdersRes = await fetch(`${API_URL}/api/orders?outletId=outlet-kmg-01&limit=5`);
  const listOrdersJson = await listOrdersRes.json();
  const foundOrder = listOrdersJson.orders?.find((o) => o.id === testOrderId);
  console.log(`[2/5] Lakebase Postgres (GET /api/orders): found inserted order=${Boolean(foundOrder)} (total returned=${listOrdersJson.orders?.length ?? 0})`);
  if (!foundOrder) throw new Error('Inserted order not found in Lakebase Postgres');

  // 3. Neon Object Storage (Upload QRIS asset -> Presigned GET -> Download verify)
  const sampleSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#D9632B"/></svg>';
  const uploadRes = await fetch(`${API_URL}/api/storage/qris`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tenantId: 'tenant-h-one-01',
      outletId: 'outlet-kmg-01',
      dataUrl: `data:image/svg+xml;base64,${Buffer.from(sampleSvg).toString('base64')}`,
    }),
  });
  const uploadJson = await uploadRes.json();
  console.log(`\n[3/5] Neon Object Storage (POST /api/storage/qris): HTTP ${uploadRes.status} -> bucket=${uploadJson.bucket}, key=${uploadJson.key}, size=${uploadJson.sizeBytes}B`);
  if (!uploadRes.ok || !uploadJson.url) throw new Error('Object Storage upload failed');

  const downloadRes = await fetch(uploadJson.url);
  const downloadedBody = await downloadRes.text();
  console.log(`[3/5] Neon Object Storage (Presigned GET verify): HTTP ${downloadRes.status}, matchesOriginal=${downloadedBody === sampleSvg}`);
  if (!downloadRes.ok || downloadedBody !== sampleSvg) throw new Error('Object Storage presigned download mismatch');

  // 4. Neon AI Gateway (Model Discovery + Insights endpoint)
  const modelsRes = await fetch(`${API_URL}/api/ai/models`);
  const modelsJson = await modelsRes.json();
  console.log(`\n[4/5] Neon AI Gateway (GET /api/ai/models): HTTP ${modelsRes.status} -> totalModels=${modelsJson.totalModels}, enabledCount=${modelsJson.enabledCount}, unavailableReason=${modelsJson.unavailableReason}`);
  if (!modelsRes.ok) throw new Error('AI Gateway /v1/models check failed');

  const insightsRes = await fetch(`${API_URL}/api/ai/insights`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      outletName: 'H One Cafe & Resto — Kemang',
      totalRevenue: 643335,
      grossProfit: 490000,
      grossMarginPct: 76,
      orderCount: 5,
      topMenus: [{ name: 'Kopi Susu H One', qty: 5, revenue: 140000 }],
      lowStockNames: ['Ayam Fillet / Potong'],
    }),
  });
  const insightsJson = await insightsRes.json();
  console.log(`[4/5] Neon AI Gateway (POST /api/ai/insights): HTTP ${insightsRes.status} -> status=${insightsJson.status}, catalogCount=${insightsJson.catalogCount ?? 'n/a'}`);

  // 5. Neon Realtime (Seal Live Query + Live WebSocket Subscription!)
  const sealRes = await fetch(`${API_URL}/api/realtime/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ outletId: 'outlet-kmg-01' }),
  });
  const sealed = await sealRes.json();
  console.log(`\n[5/5] Neon Realtime (POST /api/realtime/orders): HTTP ${sealRes.status} -> sealed query token received (${Object.keys(sealed).join(', ')})`);
  if (!sealRes.ok) throw new Error('Realtime seal failed');

  if (!realtimeUrl) throw new Error('Missing NEON_REALTIME_URL');

  const rtClient = createRealtimeClient({
    url: realtimeUrl,
    parsers: { ...nodePostgresParsers },
  });

  const sub = rtClient.subscribe(sealed);
  const rows = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`Realtime subscription timed out; state=${JSON.stringify(sub.getSnapshot())}`));
    }, 15000);

    const check = () => {
      const snap = sub.getSnapshot();
      if (snap.status === 'error') {
        clearTimeout(timeout);
        reject(new Error(`Realtime error: ${snap.error?.message || 'unknown'}`));
      } else if (snap.data && snap.data.length > 0) {
        clearTimeout(timeout);
        resolve(snap.data);
      }
    };
    sub.onChange(check);
    sub.onStateChange(check);
    check();
  });

  const liveMatch = rows.find((r) => r.id === testOrderId);
  console.log(`[5/5] Neon Realtime (WebSocket live query): received ${rows.length} live rows, includes newly written order=${Boolean(liveMatch)}`);
  sub.unsubscribe?.();
  rtClient.dispose?.();
  if (!liveMatch) throw new Error('Realtime live query did not include newly inserted order');

  console.log('\n=== ALL 5 NEON SERVICES VERIFIED END-TO-END ===');
  process.exit(0);
}

main().catch((err) => {
  console.error('\nVERIFICATION FAILED:', err);
  process.exit(1);
});
