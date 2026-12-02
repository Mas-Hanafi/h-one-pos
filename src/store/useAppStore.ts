import { create } from 'zustand';
import { clearStoredSession, loadStoredSession } from '../lib/neonClient';
import type { OrderItem, PosAuthUser, UserRole } from '../types/pos';

export const ROLE_ALLOWED_ROUTES: Record<UserRole, string[]> = {
  owner: ['/pos', '/tables', '/kds', '/inventory', '/shifts', '/members', '/dashboard', '/settings'],
  manager: ['/pos', '/tables', '/kds', '/inventory', '/shifts', '/members', '/dashboard', '/settings'],
  cashier: ['/pos', '/tables', '/kds', '/shifts', '/members'],
  kitchen: ['/kds', '/inventory'],
};

export function canAccessRoute(role: UserRole, path: string): boolean {
  return ROLE_ALLOWED_ROUTES[role].some((allowed) => path === allowed || path.startsWith(`${allowed}/`));
}

export function getDefaultRouteForRole(role: UserRole): string {
  if (role === 'kitchen') return '/kds';
  return '/pos';
}

interface AppState {
  authUser: PosAuthUser | null;
  activeOutletId: string;
  browserOnline: boolean;
  simulatedOffline: boolean;
  isSyncing: boolean;
  lastSyncMessage: string | null;
  soundEnabled: boolean;

  // POS working cart state
  editingOrderId: string | null;
  selectedTableId: string | null;
  selectedTableName: string | null;
  orderType: 'dine_in' | 'takeaway';
  customerName: string;
  selectedMemberId: string | null;
  selectedMemberName: string | null;
  cartItems: OrderItem[];

  setAuthUser: (user: PosAuthUser | null) => void;
  logout: () => void;
  setActiveOutletId: (id: string) => void;
  setBrowserOnline: (online: boolean) => void;
  toggleSimulatedOffline: () => void;
  setSyncStatus: (syncing: boolean, message?: string | null) => void;
  toggleSound: () => void;

  setOrderContext: (ctx: {
    editingOrderId?: string | null;
    selectedTableId?: string | null;
    selectedTableName?: string | null;
    orderType?: 'dine_in' | 'takeaway';
    customerName?: string;
    selectedMemberId?: string | null;
    selectedMemberName?: string | null;
    cartItems?: OrderItem[];
  }) => void;
  addCartItem: (item: OrderItem) => void;
  updateCartItemQty: (itemId: string, delta: number) => void;
  removeCartItem: (itemId: string) => void;
  clearCart: () => void;
}

const initialSession = typeof window !== 'undefined' ? loadStoredSession() : null;

export const useAppStore = create<AppState>((set) => ({
  authUser: initialSession?.user ?? null,
  activeOutletId: initialSession?.user?.outletId || 'outlet-kmg-01',
  browserOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  simulatedOffline: false,
  isSyncing: false,
  lastSyncMessage: null,
  soundEnabled: true,

  editingOrderId: null,
  selectedTableId: null,
  selectedTableName: null,
  orderType: 'dine_in',
  customerName: '',
  selectedMemberId: null,
  selectedMemberName: null,
  cartItems: [],

  setAuthUser: (user) =>
    set((s) => ({
      authUser: user,
      activeOutletId: user?.outletId || s.activeOutletId || 'outlet-kmg-01',
    })),

  logout: () => {
    clearStoredSession();
    set({
      authUser: null,
      editingOrderId: null,
      selectedTableId: null,
      selectedTableName: null,
      customerName: '',
      selectedMemberId: null,
      selectedMemberName: null,
      cartItems: [],
    });
  },

  setActiveOutletId: (id) =>
    set({
      activeOutletId: id,
      editingOrderId: null,
      selectedTableId: null,
      selectedTableName: null,
      customerName: '',
      selectedMemberId: null,
      selectedMemberName: null,
      cartItems: [],
    }),

  setBrowserOnline: (online) => set({ browserOnline: online }),
  toggleSimulatedOffline: () => set((s) => ({ simulatedOffline: !s.simulatedOffline })),
  setSyncStatus: (syncing, message) =>
    set((s) => ({
      isSyncing: syncing,
      lastSyncMessage: message !== undefined ? message : s.lastSyncMessage,
    })),
  toggleSound: () => set((s) => ({ soundEnabled: !s.soundEnabled })),

  setOrderContext: (ctx) =>
    set((s) => ({
      editingOrderId: ctx.editingOrderId !== undefined ? ctx.editingOrderId : s.editingOrderId,
      selectedTableId: ctx.selectedTableId !== undefined ? ctx.selectedTableId : s.selectedTableId,
      selectedTableName: ctx.selectedTableName !== undefined ? ctx.selectedTableName : s.selectedTableName,
      orderType: ctx.orderType !== undefined ? ctx.orderType : s.orderType,
      customerName: ctx.customerName !== undefined ? ctx.customerName : s.customerName,
      selectedMemberId: ctx.selectedMemberId !== undefined ? ctx.selectedMemberId : s.selectedMemberId,
      selectedMemberName: ctx.selectedMemberName !== undefined ? ctx.selectedMemberName : s.selectedMemberName,
      cartItems: ctx.cartItems !== undefined ? ctx.cartItems : s.cartItems,
    })),

  addCartItem: (item) =>
    set((s) => {
      const modKey = (mods: OrderItem['modifiers']) =>
        mods
          .map((m) => `${m.groupName}:${m.optionName}`)
          .sort()
          .join('|');
      const idx = s.cartItems.findIndex(
        (existing) =>
          existing.orderId === '' &&
          existing.menuItemId === item.menuItemId &&
          existing.variantName === item.variantName &&
          modKey(existing.modifiers) === modKey(item.modifiers) &&
          (existing.notes || '') === (item.notes || '')
      );
      if (idx >= 0) {
        const next = [...s.cartItems];
        const target = next[idx];
        const newQty = target.qty + item.qty;
        next[idx] = { ...target, qty: newQty, lineTotal: target.unitPrice * newQty };
        return { cartItems: next };
      }
      return { cartItems: [...s.cartItems, item] };
    }),

  updateCartItemQty: (itemId, delta) =>
    set((s) => ({
      cartItems: s.cartItems
        .map((item) => {
          if (item.id !== itemId) return item;
          const nextQty = item.qty + delta;
          if (nextQty <= 0) return null;
          return { ...item, qty: nextQty, lineTotal: item.unitPrice * nextQty };
        })
        .filter((x): x is OrderItem => x !== null),
    })),

  removeCartItem: (itemId) =>
    set((s) => ({
      cartItems: s.cartItems.filter((i) => i.id !== itemId),
    })),

  clearCart: () =>
    set({
      editingOrderId: null,
      selectedTableId: null,
      selectedTableName: null,
      customerName: '',
      selectedMemberId: null,
      selectedMemberName: null,
      cartItems: [],
    }),
}));

export function useIsEffectivelyOnline(): boolean {
  const browserOnline = useAppStore((s) => s.browserOnline);
  const simulatedOffline = useAppStore((s) => s.simulatedOffline);
  return browserOnline && !simulatedOffline;
}
