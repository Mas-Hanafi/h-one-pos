import React, { useEffect, useRef, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  LayoutDashboard,
  ShoppingBag,
  Armchair,
  ChefHat,
  Package,
  Users,
  Clock,
  Settings,
  Wifi,
  WifiOff,
  RefreshCw,
  Store,
  Menu,
  X,
  Cloud,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { db } from '../db/dexie';
import { useAppStore, useIsEffectivelyOnline } from '../store/useAppStore';
import { flushOutboxQueue } from '../services/syncEngine';
import { isNeonApiConfigured } from '../lib/neonClient';
import { isSupabaseConfigured } from '../lib/supabase';
import type { UserRole } from '../types/pos';

interface AppShellProps {
  children: React.ReactNode;
}

const ROLE_LABELS: Record<UserRole, string> = {
  owner: 'Owner',
  manager: 'Manager',
  cashier: 'Kasir',
  waiter: 'Pelayan',
  kitchen: 'Dapur & Bar',
};

export const AppShell: React.FC<AppShellProps> = ({ children }) => {
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const activeOutletId = useAppStore((s) => s.activeOutletId);
  const setActiveOutletId = useAppStore((s) => s.setActiveOutletId);
  const activeRole = useAppStore((s) => s.activeRole);
  const setActiveRole = useAppStore((s) => s.setActiveRole);
  const simulatedOffline = useAppStore((s) => s.simulatedOffline);
  const toggleSimulatedOffline = useAppStore((s) => s.toggleSimulatedOffline);
  const setBrowserOnline = useAppStore((s) => s.setBrowserOnline);
  const isSyncing = useAppStore((s) => s.isSyncing);
  const setSyncStatus = useAppStore((s) => s.setSyncStatus);
  const lastSyncMessage = useAppStore((s) => s.lastSyncMessage);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const toggleSound = useAppStore((s) => s.toggleSound);
  const isOnline = useIsEffectivelyOnline();

  const outlets = useLiveQuery(() => db.outlets.toArray(), []) ?? [];
  const activeOutlet = outlets.find((o) => o.id === activeOutletId) ?? outlets[0];

  const pendingOutboxCount =
    useLiveQuery(
      () => db.outbox.where('status').anyOf(['pending', 'failed', 'syncing']).count(),
      []
    ) ?? 0;

  const activeKdsCount =
    useLiveQuery(async () => {
      if (!activeOutletId) return 0;
      const orders = await db.orders.where('outletId').equals(activeOutletId).toArray();
      let count = 0;
      for (const o of orders) {
        if (o.status === 'void') continue;
        for (const item of o.items) {
          if (item.station !== 'none' && (item.kdsStatus === 'queued' || item.kdsStatus === 'preparing')) {
            count++;
          }
        }
      }
      return count;
    }, [activeOutletId]) ?? 0;

  const lowStockCount =
    useLiveQuery(async () => {
      if (!activeOutletId) return 0;
      const list = await db.ingredients.where('outletId').equals(activeOutletId).toArray();
      return list.filter((i) => i.currentStock <= i.minStockAlert).length;
    }, [activeOutletId]) ?? 0;

  // Listen to real browser online/offline events
  useEffect(() => {
    const onOnline = () => setBrowserOnline(true);
    const onOffline = () => setBrowserOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [setBrowserOnline]);

  const syncRunningRef = useRef(false);

  // Auto-flush outbox whenever we transition back online with pending items
  useEffect(() => {
    if (!isOnline || pendingOutboxCount === 0 || syncRunningRef.current) return;
    const timer = setTimeout(async () => {
      if (syncRunningRef.current) return;
      syncRunningRef.current = true;
      setSyncStatus(true, 'Menyinkronkan...');
      try {
        const res = await flushOutboxQueue(true);
        if (res.syncedCount > 0) {
          setSyncStatus(false, `${res.syncedCount} data tersinkron`);
          setTimeout(() => setSyncStatus(false, null), 3000);
        } else {
          setSyncStatus(false, null);
        }
      } finally {
        syncRunningRef.current = false;
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [isOnline, pendingOutboxCount, setSyncStatus]);

  const handleManualSync = async () => {
    if (!isOnline || isSyncing) return;
    setSyncStatus(true, 'Menyinkronkan...');
    const res = await flushOutboxQueue(true);
    setSyncStatus(false, res.syncedCount > 0 ? `${res.syncedCount} data tersinkron` : 'Semua data terbaru');
    setTimeout(() => setSyncStatus(false, null), 2500);
  };

  const navItems = [
    { to: '/pos', label: 'Kasir & Order', short: 'Kasir', icon: ShoppingBag, badge: 0 },
    { to: '/tables', label: 'Meja & Open Bill', short: 'Meja', icon: Armchair, badge: 0 },
    { to: '/kds', label: 'Dapur & Bar (KDS)', short: 'Dapur/Bar', icon: ChefHat, badge: activeKdsCount },
    { to: '/inventory', label: 'Inventori & Resep', short: 'Stok', icon: Package, badge: lowStockCount, alert: lowStockCount > 0 },
    { to: '/shifts', label: 'Shift Kasir', short: 'Shift', icon: Clock, badge: 0 },
    { to: '/members', label: 'Member & Poin', short: 'Member', icon: Users, badge: 0 },
    { to: '/dashboard', label: 'Dashboard & Omzet', short: 'Laporan', icon: LayoutDashboard, badge: 0 },
    { to: '/settings', label: 'Pengaturan & Menu', short: 'Setting', icon: Settings, badge: 0 },
  ];

  const primaryBottomNav = navItems.filter((n) =>
    ['/pos', '/tables', '/kds', '/inventory', '/dashboard'].includes(n.to)
  );

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#F7F3EC] text-[#2B1D14]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 bg-[#FFFDF9] border-r border-[#E5DBCC] z-30">
        {/* Brand Header */}
        <div className="px-5 py-4 border-b border-[#E5DBCC] flex flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <img
              src="/logo-hone.png"
              alt="H ONE"
              className="h-7 w-auto object-contain select-none"
            />
            <span className="px-2 py-0.5 rounded-md bg-[#D9632B] text-[#FFFDF9] font-extrabold text-[10px] tracking-wider uppercase">
              POS
            </span>
          </div>
          <div className="text-[10px] font-semibold tracking-wide text-[#6F5B4E] flex items-center gap-1.5 whitespace-nowrap">
            <span>CLOUD POS</span>
            <span>•</span>
            <span className="uppercase">
              {isNeonApiConfigured ? 'Neon Cloud' : isSupabaseConfigured ? 'Supabase' : 'Local-First'}
            </span>
          </div>
        </div>

        {/* Outlet Switcher */}
        <div className="p-3 border-b border-[#E5DBCC] bg-[#FAF6F0]">
          <label className="text-[10px] font-bold uppercase tracking-wider text-[#6F5B4E] flex items-center gap-1 mb-1.5">
            <Store className="w-3 h-3 text-[#D9632B]" />
            Cabang Aktif (Multi-Outlet)
          </label>
          <select
            value={activeOutlet?.id ?? ''}
            onChange={(e) => setActiveOutletId(e.target.value)}
            className="w-full text-xs font-semibold bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg px-2.5 py-2 focus:outline-none focus:ring-2 focus:ring-[#D9632B]/40"
          >
            {outlets.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
          {activeOutlet && (
            <div className="mt-2 flex items-center justify-between text-[11px]">
              <span
                className={`px-2 py-0.5 rounded-full font-semibold ${
                  activeOutlet.operationMode === 'resto'
                    ? 'bg-[#FCECE3] text-[#BA4E1B]'
                    : 'bg-[#EDE5D8] text-[#2B1D14]'
                }`}
              >
                Mode {activeOutlet.operationMode === 'resto' ? 'Resto (Open Bill)' : 'Cafe (Bayar Depan)'}
              </span>
              <span className="font-mono text-[#6F5B4E]">{activeOutlet.code}</span>
            </div>
          )}
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-semibold transition-all ${
                    isActive
                      ? 'bg-[#2B1D14] text-[#FFFDF9] shadow-sm'
                      : 'text-[#5A4638] hover:bg-[#F3ECE1] hover:text-[#2B1D14]'
                  }`
                }
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge > 0 && (
                  <span
                    className={`text-[11px] font-bold px-2 py-0.5 rounded-full tabular-nums ${
                      item.alert
                        ? 'bg-[#C23B2B] text-white'
                        : 'bg-[#D9632B] text-white'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </NavLink>
            );
          })}
        </nav>

        {/* Role Switcher Footer */}
        <div className="p-3 border-t border-[#E5DBCC] bg-[#FAF6F0] space-y-2">
          <div className="flex items-center justify-between text-[11px] text-[#6F5B4E]">
            <span className="font-semibold">Simulasi Peran</span>
            <button
              onClick={toggleSound}
              title={soundEnabled ? 'Suara KDS Aktif' : 'Suara KDS Nonaktif'}
              className="p-1 rounded-md hover:bg-[#EDE5D8] text-[#2B1D14]"
            >
              {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5 text-[#6F5B4E]" />}
            </button>
          </div>
          <div className="grid grid-cols-3 gap-1">
            {(['owner', 'cashier', 'waiter'] as UserRole[]).map((role) => (
              <button
                key={role}
                onClick={() => setActiveRole(role)}
                className={`text-[11px] py-1 rounded-lg font-semibold transition-colors ${
                  activeRole === role
                    ? 'bg-[#D9632B] text-white'
                    : 'bg-[#FFFDF9] border border-[#E5DBCC] text-[#5A4638] hover:bg-[#EDE5D8]'
                }`}
              >
                {ROLE_LABELS[role]}
              </button>
            ))}
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col lg:pl-64 min-h-screen">
        {/* Top Utility Bar (Desktop + Mobile) */}
        <header className="sticky top-0 z-20 bg-[#FFFDF9]/95 backdrop-blur border-b border-[#E5DBCC] px-3 sm:px-6 py-2.5 flex items-center justify-between gap-2">
          {/* Mobile Brand + Drawer Trigger */}
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-1 rounded-xl hover:bg-[#F3ECE1] text-[#2B1D14]"
              aria-label="Buka Menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="lg:hidden flex flex-col min-w-0">
              <div className="flex items-center gap-1.5">
                <img
                  src="/logo-hone.png"
                  alt="H ONE"
                  className="h-5 w-auto object-contain select-none"
                />
                <span className="px-1.5 py-0.5 rounded bg-[#D9632B] text-white font-extrabold text-[9px] tracking-wider uppercase">
                  POS
                </span>
              </div>
              <div className="text-[10px] text-[#6F5B4E] truncate mt-0.5">
                {activeOutlet?.name ?? 'Loading...'}
              </div>
            </div>
            {/* Desktop Current Page Title */}
            <div className="hidden lg:flex items-center gap-2.5">
              <h1 className="font-bold text-base text-[#2B1D14]">
                {navItems.find((n) => location.pathname.startsWith(n.to))?.label ?? 'H One POS'}
              </h1>
              <span className="text-xs px-2.5 py-0.5 rounded-full bg-[#EDE5D8] text-[#5A4638] font-medium">
                {ROLE_LABELS[activeRole]}
              </span>
            </div>
          </div>

          {/* Right Status Controls: Offline Simulator + Outbox Sync Pill */}
          <div className="flex items-center gap-2 shrink-0">
            {lastSyncMessage && (
              <span className="hidden sm:inline-flex items-center gap-1 text-xs font-medium text-[#2F7D4E] bg-[#E8F5ED] px-2.5 py-1 rounded-full">
                <Cloud className="w-3.5 h-3.5" />
                {lastSyncMessage}
              </span>
            )}

            {pendingOutboxCount > 0 && (
              <button
                onClick={handleManualSync}
                disabled={!isOnline || isSyncing}
                className="inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1.5 rounded-full bg-[#FEF3C7] text-[#92400E] border border-[#F59E0B]/40 hover:bg-[#FDE68A] disabled:opacity-70"
                title="Klik untuk sinkronisasi manual"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                <span className="tabular-nums">{pendingOutboxCount}</span>
                <span className="hidden sm:inline">antre sync</span>
              </button>
            )}

            <button
              onClick={toggleSimulatedOffline}
              className={`inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-full border transition-all cursor-pointer ${
                isOnline
                  ? 'bg-[#E8F5ED] text-[#2F7D4E] border-[#2F7D4E]/30 hover:bg-[#D8EFE0]'
                  : 'bg-[#FDECEB] text-[#C23B2B] border-[#C23B2B]/40 hover:bg-[#FADAD8]'
              }`}
              title="Klik untuk menguji Mode Offline & Auto-Sync H One POS"
            >
              {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
              <span>{isOnline ? 'Online' : simulatedOffline ? 'Offline (Sim)' : 'Offline'}</span>
            </button>
          </div>
        </header>

        {/* Offline Banner Notification */}
        {!isOnline && (
          <div className="bg-[#2B1D14] text-[#F7F3EC] text-xs px-4 py-2 flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Mode Offline Aktif:</strong> Kasir tetap bisa terima order, cetak struk, dan potong stok lokal. Semua transaksi akan <strong>auto-sync</strong> saat koneksi kembali.
            </span>
            {simulatedOffline && (
              <button
                onClick={toggleSimulatedOffline}
                className="px-2.5 py-1 rounded-lg bg-[#D9632B] text-white font-bold hover:bg-[#BA4E1B]"
              >
                Nyalakan Internet & Auto-Sync
              </button>
            )}
          </div>
        )}

        {/* Main Workspace Canvas */}
        <main className="flex-1 p-3 sm:p-5 lg:p-6 pb-24 lg:pb-6 max-w-[1600px] w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Mobile & Tablet Bottom Navigation */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-[#FFFDF9]/95 backdrop-blur border-t border-[#E5DBCC] px-1 py-1.5 grid grid-cols-5 gap-1">
        {primaryBottomNav.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                `relative flex flex-col items-center justify-center py-1.5 rounded-xl text-[10px] font-bold transition-colors ${
                  isActive ? 'text-[#D9632B] bg-[#FCECE3]' : 'text-[#6F5B4E]'
                }`
              }
            >
              <Icon className="w-5 h-5 mb-0.5" />
              <span className="truncate">{item.short}</span>
              {item.badge > 0 && (
                <span className="absolute top-1 right-3 min-w-[16px] h-4 px-1 rounded-full bg-[#C23B2B] text-white text-[9px] flex items-center justify-center tabular-nums">
                  {item.badge}
                </span>
              )}
            </NavLink>
          );
        })}
      </nav>

      {/* Mobile Slide-Over Drawer (Outlet Switcher + Secondary Modules) */}
      {mobileMenuOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/40 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-72 max-w-[85vw] bg-[#FFFDF9] h-full flex flex-col shadow-xl z-10">
            <div className="px-4 py-3.5 border-b border-[#E5DBCC] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <img
                  src="/logo-hone.png"
                  alt="H ONE"
                  className="h-6 w-auto object-contain select-none"
                />
                <span className="px-1.5 py-0.5 rounded bg-[#D9632B] text-white font-extrabold text-[10px] tracking-wider uppercase">
                  POS
                </span>
              </div>
              <button
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 rounded-lg hover:bg-[#F3ECE1]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 border-b border-[#E5DBCC] bg-[#FAF6F0]">
              <label className="text-[10px] font-bold uppercase tracking-wider text-[#6F5B4E] block mb-1.5">
                Cabang Aktif
              </label>
              <select
                value={activeOutlet?.id ?? ''}
                onChange={(e) => {
                  setActiveOutletId(e.target.value);
                  setMobileMenuOpen(false);
                }}
                className="w-full text-xs font-semibold bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg px-2.5 py-2"
              >
                {outlets.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </div>

            <nav className="flex-1 overflow-y-auto p-3 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    onClick={() => setMobileMenuOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-semibold ${
                        isActive
                          ? 'bg-[#2B1D14] text-[#FFFDF9]'
                          : 'text-[#5A4638] hover:bg-[#F3ECE1]'
                      }`
                    }
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="w-4 h-4" />
                      {item.label}
                    </span>
                    {item.badge > 0 && (
                      <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-[#D9632B] text-white">
                        {item.badge}
                      </span>
                    )}
                  </NavLink>
                );
              })}
            </nav>
          </div>
        </div>
      )}
    </div>
  );
};
