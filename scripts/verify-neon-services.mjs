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

const API_URL = `https://${branchId}-posapi${hostSuffix}`;

// Minimal valid 1x1 transparent PNG (67 bytes)
const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

async function main() {
  console.log('=== H One POS — Hardened E2E Security & Neon 5-Service Verification ===');
  console.log('posapi URL:', API_URL);

  // 1. Health & Security Gate Verification
  const healthRes = await fetch(`${API_URL}/api/health`);
  const health = await healthRes.json();
  console.log(`\n[1/7] Neon Functions (/api/health): HTTP ${healthRes.status} -> db=${health.postgres?.database}, services=${JSON.stringify(health.services)}`);
  if (!healthRes.ok || !health.postgres?.connected) throw new Error('posapi health/postgres failed');

  // Verify unauthenticated requests are blocked (401)
  const unauthRes = await fetch(`${API_URL}/api/orders`);
  console.log(`[1/7] Security Check (unauthenticated GET /api/orders): HTTP ${unauthRes.status} (expected 401)`);
  if (unauthRes.status !== 401) throw new Error(`Expected 401 for unauthenticated /api/orders, got ${unauthRes.status}`);

  // Verify wrong PIN is rejected (401)
  const badPinRes = await fetch(`${API_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: 'owner', pin: '9999' }),
  });
  console.log(`[1/7] Security Check (wrong PIN login): HTTP ${badPinRes.status} (expected 401)`);
  if (badPinRes.status !== 401) throw new Error(`Expected 401 for wrong PIN, got ${badPinRes.status}`);

  // 2. Multi-User Postgres Auth (Owner + Cashier RBAC + Supervisor PIN Verify)
  const ownerLoginRes = await fetch(`${API_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'owner@hone-demo.id', pin: '1111' }),
  });
  const ownerLogin = await ownerLoginRes.json();
  console.log(`\n[2/7] Postgres Auth (Owner email login): HTTP ${ownerLoginRes.status} -> ${ownerLogin.user?.displayName} (${ownerLogin.user?.role})`);
  if (!ownerLoginRes.ok || !ownerLogin.token) throw new Error('Owner login failed');
  const ownerHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${ownerLogin.token}`,
  };

  const cashierLoginRes = await fetch(`${API_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: 'cashier', pin: '3333' }),
  });
  const cashierLogin = await cashierLoginRes.json();
  if (!cashierLoginRes.ok || !cashierLogin.token) throw new Error('Cashier login failed');

  // Cashier must get 403 on owner/manager-only endpoints
  const rbacRes = await fetch(`${API_URL}/api/storage/list`, {
    headers: { Authorization: `Bearer ${cashierLogin.token}` },
  });
  console.log(`[2/7] RBAC Check (Cashier GET /api/storage/list): HTTP ${rbacRes.status} (expected 403)`);
  if (rbacRes.status !== 403) throw new Error(`Expected 403 for Cashier storage/list, got ${rbacRes.status}`);

  // Supervisor PIN verify
  const supRes = await fetch(`${API_URL}/api/auth/verify-supervisor`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cashierLogin.token}`,
    },
    body: JSON.stringify({ pin: '2222' }),
  });
  const supJson = await supRes.json();
  console.log(`[2/7] Supervisor PIN Verify (Manager PIN): HTTP ${supRes.status} -> approvedBy=${supJson.approvedBy?.displayName}`);
  if (!supRes.ok || !supJson.approvedBy) throw new Error('Supervisor verification failed');

  // 3. Lakebase Postgres (Write Order + Audit Log + Read Back)
  const testOrderId = `neon-e2e-${Date.now()}`;
  const testInvoice = `KMG-NEON-${String(Date.now()).slice(-6)}`;
  const orderRes = await fetch(`${API_URL}/api/orders`, {
    method: 'POST',
    headers: ownerHeaders,
    body: JSON.stringify({
      id: testOrderId,
      outletId: 'outlet-kmg-01',
      tableName: 'Meja 7',
      invoiceNumber: testInvoice,
      customerName: 'Tamu Verifikasi',
      orderType: 'dine_in',
      status: 'paid',
      items: [{ id: 'i1', nameSnapshot: 'Kopi Susu H One', qty: 1, unitPrice: 28000, lineTotal: 28000 }],
      subtotal: 28000,
      serviceChargeAmount: 1400,
      dppAmount: 29400,
      taxAmount: 2940,
      grandTotal: 32340,
      totalCogs: 7980,
      paymentMethod: 'qris',
      createdOffline: false,
    }),
  });
  const orderJson = await orderRes.json();
  console.log(`\n[3/7] Lakebase Postgres (POST /api/orders): HTTP ${orderRes.status} -> txid=${orderJson.txid}`);
  if (!orderRes.ok || !orderJson.txid) throw new Error('Postgres order insert failed');

  const listOrdersRes = await fetch(`${API_URL}/api/orders?outletId=outlet-kmg-01&limit=5`, {
    headers: { Authorization: `Bearer ${ownerLogin.token}` },
  });
  const listOrdersJson = await listOrdersRes.json();
  const foundOrder = listOrdersJson.orders?.find((o) => o.id === testOrderId);
  console.log(`[3/7] Lakebase Postgres (GET /api/orders): found=${Boolean(foundOrder)} (count=${listOrdersJson.orders?.length ?? 0})`);
  if (!foundOrder) throw new Error('Inserted order not found in Lakebase Postgres');

  // 4. Cross-Device Workspace Snapshot Sync
  const syncPostRes = await fetch(`${API_URL}/api/workspace/sync`, {
    method: 'POST',
    headers: ownerHeaders,
    body: JSON.stringify({ snapshot: { version: 2, verifiedAt: new Date().toISOString() } }),
  });
  const syncGetRes = await fetch(`${API_URL}/api/workspace/sync`, {
    headers: { Authorization: `Bearer ${ownerLogin.token}` },
  });
  const syncGet = await syncGetRes.json();
  console.log(`\n[4/7] Cloud Workspace Sync: POST=${syncPostRes.status}, GET=${syncGetRes.status}, exists=${syncGet.exists}`);
  if (!syncPostRes.ok || !syncGet.exists) throw new Error('Workspace sync failed');

  // 5. Neon Object Storage (Reject SVG 415, Reject Path Traversal 400, Accept PNG 200)
  const svgRejectRes = await fetch(`${API_URL}/api/storage/qris`, {
    method: 'POST',
    headers: ownerHeaders,
    body: JSON.stringify({
      outletId: 'outlet-kmg-01',
      dataUrl: 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+',
    }),
  });
  console.log(`\n[5/7] Security Check (SVG upload blocked): HTTP ${svgRejectRes.status} (expected 415)`);
  if (svgRejectRes.status !== 415) throw new Error(`Expected 415 for SVG upload, got ${svgRejectRes.status}`);

  const travRejectRes = await fetch(`${API_URL}/api/storage/qris`, {
    method: 'POST',
    headers: ownerHeaders,
    body: JSON.stringify({
      outletId: '../etc/passwd',
      dataUrl: TINY_PNG_DATA_URL,
    }),
  });
  console.log(`[5/7] Security Check (Path traversal blocked): HTTP ${travRejectRes.status} (expected 400)`);
  if (travRejectRes.status !== 400) throw new Error(`Expected 400 for path traversal, got ${travRejectRes.status}`);

  const uploadRes = await fetch(`${API_URL}/api/storage/qris`, {
    method: 'POST',
    headers: ownerHeaders,
    body: JSON.stringify({
      outletId: 'outlet-kmg-01',
      dataUrl: TINY_PNG_DATA_URL,
    }),
  });
  const uploadJson = await uploadRes.json();
  console.log(`[5/7] Neon Object Storage (PNG upload): HTTP ${uploadRes.status} -> key=${uploadJson.key}, size=${uploadJson.sizeBytes}B`);
  if (!uploadRes.ok || !uploadJson.url) throw new Error('Object Storage PNG upload failed');

  const downloadRes = await fetch(uploadJson.url);
  const downloadedBuf = Buffer.from(await downloadRes.arrayBuffer());
  console.log(`[5/7] Neon Object Storage (Presigned GET): HTTP ${downloadRes.status}, bytes=${downloadedBuf.byteLength}`);
  if (!downloadRes.ok || downloadedBuf.byteLength !== uploadJson.sizeBytes) {
    throw new Error('Object Storage presigned download mismatch');
  }

  // 6. Neon AI Gateway / HORECA Insights (No leaked recoveryUrl)
  const insightsRes = await fetch(`${API_URL}/api/ai/insights`, {
    method: 'POST',
    headers: ownerHeaders,
    body: JSON.stringify({
      outletName: 'H One Cafe & Resto — Kemang',
      netSales: 520000,
      totalRevenue: 600600,
      grossProfit: 390000,
      grossMarginPct: 75,
      orderCount: 5,
      topMenus: [{ name: 'Kopi Susu H One', qty: 5, revenue: 176000 }],
      lowStockNames: ['Ayam Fillet / Potong'],
    }),
  });
  const insightsJson = await insightsRes.json();
  console.log(`\n[6/7] Neon AI / HORECA Insights: HTTP ${insightsRes.status} -> status=${insightsJson.status}, source=${insightsJson.source}, hasRecoveryUrl=${Boolean(insightsJson.recoveryUrl)}`);
  if (!insightsRes.ok || insightsJson.status !== 'completed' || insightsJson.recoveryUrl) {
    throw new Error('AI insights check failed or leaked recoveryUrl');
  }

  // 7. Neon Realtime (Authenticated Sealed Live Query + WebSocket Subscription)
  const sealRes = await fetch(`${API_URL}/api/realtime/orders`, {
    method: 'POST',
    headers: ownerHeaders,
    body: JSON.stringify({ outletId: 'outlet-kmg-01' }),
  });
  const sealed = await sealRes.json();
  console.log(`\n[7/7] Neon Realtime (POST /api/realtime/orders): HTTP ${sealRes.status}`);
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
  console.log(`[7/7] Neon Realtime (WebSocket live query): rows=${rows.length}, includesNewOrder=${Boolean(liveMatch)}`);
  sub.unsubscribe?.();
  rtClient.dispose?.();
  if (!liveMatch) throw new Error('Realtime live query did not include newly inserted order');

  console.log('\n=== ALL SECURITY CONTROLS & 5 NEON SERVICES VERIFIED END-TO-END ===');
  process.exit(0);
}

main().catch((err) => {
  console.error('\nVERIFICATION FAILED:', err);
  process.exit(1);
});
