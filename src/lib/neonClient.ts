import {
  createRealtimeClient,
  nodePostgresParsers,
  type SealedLiveQuery,
} from '@neon/realtime/client';

export const NEON_API_URL = (import.meta.env.VITE_NEON_API_URL || '').replace(/\/$/, '');
export const NEON_REALTIME_URL = import.meta.env.VITE_NEON_REALTIME_URL || '';

export const isNeonApiConfigured = Boolean(NEON_API_URL);
export const isNeonRealtimeConfigured = Boolean(NEON_API_URL && NEON_REALTIME_URL);

// Singleton Realtime client (one WebSocket shared across all subscriptions)
export const neonRealtimeClient = isNeonRealtimeConfigured
  ? createRealtimeClient({
      url: NEON_REALTIME_URL,
      parsers: { ...nodePostgresParsers },
    })
  : null;

export interface RealtimeOrderRow {
  id: string;
  outlet_id: string;
  invoice_number: string;
  table_name: string | null;
  customer_name: string;
  status: string;
  grand_total: string;
  created_at: string;
}

export interface NeonHealthResponse {
  ok: boolean;
  branch: string;
  branchId: string | null;
  postgres: {
    connected: boolean;
    database: string;
    serverTime: string;
  };
  services: {
    objectStorage: boolean;
    aiGateway: boolean;
    realtime: boolean;
  };
}

export async function checkNeonHealth(): Promise<NeonHealthResponse> {
  const res = await fetch(`${NEON_API_URL}/api/health`);
  if (!res.ok) throw new Error(`Neon health check failed (${res.status})`);
  return res.json();
}

export async function pushOrderToNeon(payload: Record<string, unknown>): Promise<{ txid?: string }> {
  const res = await fetch(`${NEON_API_URL}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Neon order sync failed (${res.status}): ${await res.text()}`);
  return res.json();
}

export async function pushStockMovementToNeon(payload: Record<string, unknown>): Promise<{ txid?: string }> {
  const res = await fetch(`${NEON_API_URL}/api/stock-movements`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Neon stock sync failed (${res.status}): ${await res.text()}`);
  return res.json();
}

export async function pushShiftToNeon(payload: Record<string, unknown>): Promise<{ txid?: string }> {
  const res = await fetch(`${NEON_API_URL}/api/shifts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Neon shift sync failed (${res.status}): ${await res.text()}`);
  return res.json();
}

export async function fetchSealedRealtimeOrders(
  outletId: string
): Promise<SealedLiveQuery<RealtimeOrderRow>> {
  const res = await fetch(`${NEON_API_URL}/api/realtime/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ outletId }),
  });
  if (!res.ok) throw new Error(`Failed to seal Neon Realtime query (${res.status})`);
  return res.json();
}

export async function uploadQrisToNeonStorage(params: {
  tenantId: string;
  outletId: string;
  dataUrl: string;
}): Promise<{ ok: boolean; key: string; url: string; bucket: string; sizeBytes: number }> {
  const res = await fetch(`${NEON_API_URL}/api/storage/qris`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) throw new Error(`Neon Object Storage upload failed (${res.status}): ${await res.text()}`);
  return res.json();
}

export async function listNeonStorageObjects(prefix = 'qris/'): Promise<{
  bucket: string;
  count: number;
  objects: Array<{ key: string; size: number; lastModified: string }>;
}> {
  const res = await fetch(`${NEON_API_URL}/api/storage/list?prefix=${encodeURIComponent(prefix)}`);
  if (!res.ok) throw new Error(`Neon Object Storage list failed (${res.status})`);
  return res.json();
}

export interface NeonAiInsightsResponse {
  ok: boolean;
  status: 'completed' | 'credits_required' | 'gateway_error';
  model?: string;
  insight?: string;
  gatewayReachable?: boolean;
  catalogCount?: number;
  unavailableReason?: string;
  recoveryUrl?: string;
  message?: string;
}

export async function fetchNeonAiInsights(summary: {
  outletName: string;
  totalRevenue: number;
  grossProfit: number;
  grossMarginPct: number;
  orderCount: number;
  topMenus: Array<{ name: string; qty: number; revenue: number }>;
  lowStockNames: string[];
}): Promise<NeonAiInsightsResponse> {
  const res = await fetch(`${NEON_API_URL}/api/ai/insights`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(summary),
  });
  return res.json();
}
