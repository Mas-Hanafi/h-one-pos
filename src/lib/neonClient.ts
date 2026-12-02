import {
  createRealtimeClient,
  nodePostgresParsers,
  type SealedLiveQuery,
} from '@neon/realtime/client';
import type { PosAuthUser, UserRole } from '../types/pos';

export const NEON_API_URL = (import.meta.env.VITE_NEON_API_URL || '').replace(/\/$/, '');
export const NEON_REALTIME_URL = import.meta.env.VITE_NEON_REALTIME_URL || '';

export const isNeonApiConfigured = Boolean(NEON_API_URL);
export const isNeonRealtimeConfigured = Boolean(NEON_API_URL && NEON_REALTIME_URL);

const SESSION_KEY = 'hone_pos_session_v2';

export interface StoredSession {
  token: string;
  user: PosAuthUser;
}

export function loadStoredSession(): StoredSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSession;
    if (!parsed?.token || !parsed?.user?.role) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveStoredSession(session: StoredSession): void {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // ignore storage quota errors
  }
}

export function clearStoredSession(): void {
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore
  }
}

export function getAuthHeaders(): Record<string, string> {
  const session = loadStoredSession();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (session?.token) {
    headers.Authorization = `Bearer ${session.token}`;
  }
  return headers;
}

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

export async function loginWithPin(params: {
  role?: UserRole;
  email?: string;
  pin: string;
}): Promise<StoredSession> {
  const res = await fetch(`${NEON_API_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as { ok?: boolean; token?: string; user?: PosAuthUser; error?: string };
  if (!res.ok || !data.token || !data.user) {
    throw new Error(data.error || `Gagal masuk (${res.status})`);
  }
  const session: StoredSession = { token: data.token, user: data.user };
  saveStoredSession(session);
  return session;
}

export async function verifyCurrentSession(): Promise<PosAuthUser | null> {
  const existing = loadStoredSession();
  if (!existing || !isNeonApiConfigured) return existing?.user ?? null;
  try {
    const res = await fetch(`${NEON_API_URL}/api/auth/me`, {
      headers: getAuthHeaders(),
    });
    if (!res.ok) {
      clearStoredSession();
      return null;
    }
    const data = (await res.json()) as { user?: PosAuthUser };
    return data.user ?? existing.user;
  } catch {
    // Offline-first resilience: allow existing browser session when offline
    return existing.user;
  }
}

export async function verifySupervisorPin(pin: string): Promise<{
  id: string;
  role: UserRole;
  displayName: string;
  email: string;
}> {
  if (!isNeonApiConfigured) {
    if (pin === '1111' || pin === '2222') {
      return {
        id: 'offline-sup',
        role: pin === '1111' ? 'owner' : 'manager',
        displayName: pin === '1111' ? 'Bramantyo Kusuma' : 'Larasati Wibowo',
        email: pin === '1111' ? 'owner@hone-demo.id' : 'manager@hone-demo.id',
      };
    }
    throw new Error('PIN Owner/Manager tidak valid.');
  }
  const res = await fetch(`${NEON_API_URL}/api/auth/verify-supervisor`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify({ pin }),
  });
  const data = (await res.json()) as {
    ok?: boolean;
    approvedBy?: { id: string; role: UserRole; displayName: string; email: string };
    error?: string;
  };
  if (!res.ok || !data.approvedBy) {
    throw new Error(data.error || 'PIN Owner/Manager tidak valid.');
  }
  return data.approvedBy;
}

export interface StaffAccountRow {
  id: string;
  tenant_id: string;
  outlet_id: string | null;
  role: UserRole;
  display_name: string;
  email: string;
  is_active: boolean;
  created_at: string;
}

export async function listStaffAccounts(): Promise<StaffAccountRow[]> {
  const res = await fetch(`${NEON_API_URL}/api/auth/accounts`, {
    headers: getAuthHeaders(),
  });
  const data = (await res.json()) as { accounts?: StaffAccountRow[]; error?: string };
  if (!res.ok) throw new Error(data.error || 'Gagal memuat akun staf.');
  return data.accounts ?? [];
}

export async function createStaffAccount(params: {
  displayName: string;
  email: string;
  role: UserRole;
  pin: string;
  outletId?: string | null;
}): Promise<StaffAccountRow> {
  const res = await fetch(`${NEON_API_URL}/api/auth/accounts`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as { account?: StaffAccountRow; error?: string };
  if (!res.ok || !data.account) throw new Error(data.error || 'Gagal menyimpan akun staf.');
  return data.account;
}

export async function checkNeonHealth(): Promise<NeonHealthResponse> {
  const res = await fetch(`${NEON_API_URL}/api/health`);
  if (!res.ok) throw new Error(`Pemeriksaan koneksi gagal (${res.status})`);
  return res.json();
}

export async function pushOrderToNeon(payload: Record<string, unknown>): Promise<{ txid?: string }> {
  const res = await fetch(`${NEON_API_URL}/api/orders`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Sync order gagal (${res.status})`);
  return res.json();
}

export async function pushStockMovementToNeon(payload: Record<string, unknown>): Promise<{ txid?: string }> {
  const res = await fetch(`${NEON_API_URL}/api/stock-movements`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Sync mutasi stok gagal (${res.status})`);
  return res.json();
}

export async function pushShiftToNeon(payload: Record<string, unknown>): Promise<{ txid?: string }> {
  const res = await fetch(`${NEON_API_URL}/api/shifts`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Sync shift gagal (${res.status})`);
  return res.json();
}

export async function pushAuditLogToNeon(payload: Record<string, unknown>): Promise<{ ok: boolean }> {
  const res = await fetch(`${NEON_API_URL}/api/audit-logs`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Sync audit log gagal (${res.status})`);
  return res.json();
}

export async function fetchCloudWorkspaceSnapshot(): Promise<{
  ok: boolean;
  exists: boolean;
  snapshot: Record<string, unknown> | null;
  updatedAt: string | null;
}> {
  const res = await fetch(`${NEON_API_URL}/api/workspace/sync`, {
    headers: getAuthHeaders(),
  });
  if (!res.ok) throw new Error(`Gagal menarik data cloud (${res.status})`);
  return res.json();
}

export async function pushCloudWorkspaceSnapshot(snapshot: Record<string, unknown>): Promise<{
  ok: boolean;
  updatedAt?: string;
}> {
  const res = await fetch(`${NEON_API_URL}/api/workspace/sync`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify({ snapshot }),
  });
  if (!res.ok) throw new Error(`Gagal menyimpan snapshot cloud (${res.status})`);
  return res.json();
}

export async function fetchSealedRealtimeOrders(
  outletId: string
): Promise<SealedLiveQuery<RealtimeOrderRow>> {
  const res = await fetch(`${NEON_API_URL}/api/realtime/orders`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify({ outletId }),
  });
  if (!res.ok) throw new Error(`Realtime tidak tersedia (${res.status})`);
  return res.json();
}

export async function uploadQrisToNeonStorage(params: {
  outletId: string;
  dataUrl: string;
}): Promise<{ ok: boolean; key: string; url: string; bucket: string; sizeBytes: number }> {
  const res = await fetch(`${NEON_API_URL}/api/storage/qris`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as {
    ok?: boolean;
    key?: string;
    url?: string;
    bucket?: string;
    sizeBytes?: number;
    error?: string;
  };
  if (!res.ok || !data.url || !data.key) {
    throw new Error(data.error || `Upload QRIS gagal (${res.status})`);
  }
  return {
    ok: true,
    key: data.key,
    url: data.url,
    bucket: data.bucket || 'uploads',
    sizeBytes: data.sizeBytes || 0,
  };
}

export interface NeonAiInsightsResponse {
  ok: boolean;
  status: 'completed' | 'rate_limited' | 'gateway_error';
  source?: string;
  model?: string;
  insight?: string;
  message?: string;
}

export async function fetchNeonAiInsights(summary: {
  outletName: string;
  netSales: number;
  totalRevenue: number;
  grossProfit: number;
  grossMarginPct: number;
  orderCount: number;
  topMenus: Array<{ name: string; qty: number; revenue: number }>;
  lowStockNames: string[];
}): Promise<NeonAiInsightsResponse> {
  const res = await fetch(`${NEON_API_URL}/api/ai/insights`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify(summary),
  });
  return res.json();
}
