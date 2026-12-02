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
  LogOut,
  ExternalLink,
  ShieldCheck,
} from 'lucide-react';
import { db } from '../db/dexie';
import { canAccessRoute, useAppStore, useIsEffectivelyOnline } from '../store/useAppStore';
import { flushOutboxQueue } from '../services/syncEngine';
import { isNeonApiConfigured } from '../lib/neonClient';
import type { UserRole } from '../types/pos';

interface AppShellProps {
  children: React.ReactNode;
}

const ROLE_LABELS: Record<UserRole, string> = {
  owner: 'Owner',
  manager: 'Manager',
  cashier: 'Kasir',
  kitchen: 'Dapur & Bar',
};

export const AppShell: React.FC<AppShellProps> = ({ children }) => {
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const authUser = useAppStore((s) => s.authUser);
  const logout = useAppStore((s) => s.logout);
  const activeOutletId = useAppStore((s) => s.activeOutletId);
  const setActiveOutletId = useAppStore((s) => s.setActiveOutletId);
  const simulatedOffline = useAppStore((s) => s.simulatedOffline);
  const toggleSimulatedOffline = useAppStore((s) => s.toggleSimulatedOffline);
  const setBrowserOnline = useAppStore((s) => s.setBrowserOnline);
  const isSyncing = useAppStore((s) => s.isSyncing);
  const setSyncStatus = useAppStore((s) => s.setSyncStatus);
  const lastSyncMessage = useAppStore((s) => s.lastSyncMessage);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const toggleSound = useAppStore((s) => s.toggleSound);
  const isOnline = useIsEffectivelyOnline();

  const activeRole: UserRole = authUser?.role ?? 'cashier';

  // Auto-close mobile drawer whenever viewport reaches desktop `lg` breakpoint
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const handleChange = () => {
      if (mq.matches) setMobileMenuOpen(false);
    };
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, []);

  const outlets = useLiveQuery(() => db.outlets.toArray(), []) ?? [];
  const activeOutlet = outlets.find((o) => o.id === activeOutletId) ?? outlets[0];

  const pendingOutboxCount =
    useLiveQuery(
      () => db.outbox.where('status').anyOf(['pending', 'failed', 'syncing']).count(),
      []
    ) ?? 0;

  // Consistent total unit count across POS, Tables, KDS, and Dashboard
  const activeKdsCount =
    useLiveQuery(async () => {
      if (!activeOutletId) return 0;
      const orders = await db.orders.where('outletId').equals(activeOutletId).toArray();
      let count = 0;
      for (const o of orders) {
        if (o.status === 'void') continue;
        for (const item of o.items) {
          if (item.station !== 'none' && (item.kdsStatus === 'queued' || item.kdsStatus === 'preparing')) {
            count += item.qty;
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

  const allNavItems = [
    { to: '/pos', label: 'Kasir & Order', short: 'Kasir', icon: ShoppingBag, badge: 0, alert: false },
    { to: '/tables', label: 'Meja & Open Bill', short: 'Meja', icon: Armchair, badge: 0, alert: false },
    { to: '/kds', label: 'Dapur & Bar (KDS)', short: 'Dapur/Bar', icon: ChefHat, badge: activeKdsCount, alert: false },
    { to: '/inventory', label: 'Inventori & Resep', short: 'Stok', icon: Package, badge: lowStockCount, alert: lowStockCount > 0 },
    { to: '/shifts', label: 'Shift Kasir', short: 'Shift', icon: Clock, badge: 0, alert: false },
    { to: '/members', label: 'Member & Poin', short: 'Member', icon: Users, badge: 0, alert: false },
    { to: '/dashboard', label: 'Dashboard & PBJT', short: 'Laporan', icon: LayoutDashboard, badge: 0, alert: false },
    { to: '/settings', label: 'Pengaturan & Menu', short: 'Setting', icon: Settings, badge: 0, alert: false },
  ];

  const navItems = allNavItems.filter((item) => canAccessRoute(activeRole, item.to));
  const primaryBottomNav = navItems.slice(0, 5);

  return (
    <div className="min-h-screen flex flex-col lg:flex-row text-[#0F4C5C]">
      {/* Desktop Material You Navigation Rail / Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-68 lg:fixed lg:inset-y-0 bg-[#E0F7F4]/75 backdrop-blur-md border-r border-[#A8DADC]/60 z-30">
        {/* Brand Header */}
        <div className="px-5 py-4 border-b border-[#A8DADC]/50 flex flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <img
              src="/logo-hone.png"
              alt="H ONE"
              className="h-7 w-auto object-contain select-none"
            />
            <span className="px-2.5 py-0.5 rounded-full bg-[#187C81] text-[#F7FFFD] font-extrabold text-[10px] tracking-widest uppercase">
              POS
            </span>
          </div>
          <div className="text-[10px] font-bold tracking-wide text-[#3A6B74] flex items-center gap-1.5 whitespace-nowrap">
            <span>HORECA CLOUD POS</span>
            <span>•</span>
            <span className="uppercase text-[#187C81]">
              {isNeonApiConfigured ? 'Neon Cloud' : 'Offline-First'}
            </span>
          </div>
        </div>

        {/* Outlet Switcher */}
        <div className="p-3.5 border-b border-[#A8DADC]/50 bg-[#F7FFFD]/70">
          <label
            htmlFor="desktop-outlet-select"
            className="text-[10px] font-bold uppercase tracking-wider text-[#3A6B74] flex items-center gap-1.5 mb-1.5"
          >
            <Store className="w-3.5 h-3.5 text-[#187C81]" />
            Cabang Aktif (Multi-Outlet)
          </label>
          <select
            id="desktop-outlet-select"
            value={activeOutlet?.id ?? ''}
            onChange={(e) => setActiveOutletId(e.target.value)}
            className="w-full text-xs font-bold bg-white border border-[#A8DADC] text-[#0F4C5C] rounded-2xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-[#2A9D8F]"
          >
            {outlets.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
          {activeOutlet && (
            <div className="mt-2 flex items-center justify-between text-[11px]">
              <span className="px-2.5 py-0.5 rounded-full font-bold bg-[#E0F7F4] text-[#0F4C5C] border border-[#A8DADC]/70">
                {activeOutlet.operationMode === 'resto' ? 'Mode Resto' : 'Mode Cafe'}
              </span>
              <span className="font-mono font-bold text-[#3A6B74]">{activeOutlet.code}</span>
            </div>
          )}
        </div>

        {/* Navigation Links (M3 Stadium Pills) */}
        <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `flex items-center justify-between px-4 py-2.5 rounded-full text-sm font-bold transition-all ${
                    isActive
                      ? 'bg-[#187C81] text-[#F7FFFD] shadow-sm'
                      : 'text-[#0F4C5C]/85 hover:bg-white/75 hover:text-[#0F4C5C]'
                  }`
                }
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge > 0 && (
                  <span
                    className={`text-[11px] font-extrabold px-2 py-0.5 rounded-full tabular-nums ${
                      item.alert
                        ? 'bg-[#B91C1C] text-white'
                        : 'bg-[#0F4C5C] text-[#A8DADC]'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </NavLink>
            );
          })}
        </nav>

        {/* H One Suite Cross-Link + Authenticated Session Footer */}
        <div className="p-3.5 border-t border-[#A8DADC]/50 bg-[#F7FFFD]/80 space-y-2.5">
          <a
            href="https://h-one-hris.vercel.app"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-between px-3.5 py-2 rounded-2xl bg-white border border-[#A8DADC]/70 text-[11px] font-bold text-[#0F4C5C] hover:border-[#187C81] transition-all"
          >
            <span>H One Suite • Buka HRIS</span>
            <ExternalLink className="w-3.5 h-3.5 text-[#187C81]" />
          </a>

          <div className="p-3 rounded-2xl bg-[#0F4C5C] text-[#F7FFFD] space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-extrabold truncate">{authUser?.displayName}</div>
                <div className="text-[10px] text-[#A8DADC] flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3 shrink-0" />
                  <span>{ROLE_LABELS[activeRole]}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={toggleSound}
                aria-label={soundEnabled ? 'Matikan suara KDS' : 'Nyalakan suara KDS'}
                title={soundEnabled ? 'Suara KDS Aktif' : 'Suara KDS Nonaktif'}
                className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-[#F7FFFD] cursor-pointer"
              >
                {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5 text-[#A8DADC]" />}
              </button>
            </div>
            <button
              type="button"
              onClick={logout}
              className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 rounded-full bg-white/15 hover:bg-white/25 text-[#F7FFFD] text-[11px] font-bold transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Ganti Akun / Keluar
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col lg:pl-68 min-h-screen">
        {/* Top Utility Bar */}
        <header className="sticky top-0 z-20 bg-[#F7FFFD]/90 backdrop-blur-md border-b border-[#A8DADC]/50 px-3 sm:px-6 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-1 rounded-full hover:bg-[#E0F7F4] text-[#0F4C5C] cursor-pointer"
              aria-label="Buka Menu Navigasi"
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
                <span className="px-1.5 py-0.5 rounded-full bg-[#187C81] text-white font-extrabold text-[9px] tracking-wider uppercase">
                  POS
                </span>
              </div>
              <div className="text-[10px] text-[#3A6B74] truncate mt-0.5 font-semibold">
                {activeOutlet?.name ?? 'Memuat...'}
              </div>
            </div>

            <div className="hidden lg:flex items-center gap-2.5">
              <h1 className="font-extrabold text-base text-[#0F4C5C]">
                {navItems.find((n) => location.pathname.startsWith(n.to))?.label ?? 'H One POS'}
              </h1>
              <span className="text-[11px] px-3 py-0.5 rounded-full bg-[#E0F7F4] border border-[#A8DADC]/70 text-[#187C81] font-bold">
                {ROLE_LABELS[activeRole]}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {lastSyncMessage && (
              <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-bold text-[#0F4C5C] bg-[#E0F7F4] border border-[#2A9D8F]/40 px-3 py-1 rounded-full">
                <Cloud className="w-3.5 h-3.5 text-[#2A9D8F]" />
                {lastSyncMessage}
              </span>
            )}

            {pendingOutboxCount > 0 && (
              <button
                type="button"
                onClick={handleManualSync}
                disabled={!isOnline || isSyncing}
                className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-full bg-[#FEF3C7] text-[#92400E] border border-[#F59E0B]/40 hover:bg-[#FDE68A] disabled:opacity-70 cursor-pointer"
                title="Klik untuk sinkronisasi manual"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                <span className="tabular-nums">{pendingOutboxCount}</span>
                <span className="hidden sm:inline">antre sync</span>
              </button>
            )}

            <button
              type="button"
              onClick={toggleSimulatedOffline}
              className={`inline-flex items-center gap-1.5 text-xs font-bold px-3.5 py-1.5 rounded-full border transition-all cursor-pointer ${
                isOnline
                  ? 'bg-[#E0F7F4] text-[#0F4C5C] border-[#2A9D8F]/40 hover:bg-[#C9EFEA]'
                  : 'bg-[#FEE2E2] text-[#991B1B] border-[#DC2626]/40 hover:bg-[#FECACA]'
              }`}
              title="Klik untuk menguji Mode Offline & Auto-Sync H One POS"
            >
              {isOnline ? <Wifi className="w-3.5 h-3.5 text-[#2A9D8F]" /> : <WifiOff className="w-3.5 h-3.5" />}
              <span>{isOnline ? 'Online' : simulatedOffline ? 'Offline (Sim)' : 'Offline'}</span>
            </button>
          </div>
        </header>

        {/* Offline Banner */}
        {!isOnline && (
          <div className="bg-[#0F4C5C] text-[#F7FFFD] text-xs px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Mode Offline Aktif:</strong> Kasir tetap dapat menerima order, mencetak struk, dan memotong stok lokal. Semua transaksi akan <strong>auto-sync</strong> saat koneksi kembali.
            </span>
            {simulatedOffline && (
              <button
                type="button"
                onClick={toggleSimulatedOffline}
                className="px-3.5 py-1 rounded-full bg-[#2A9D8F] text-[#F7FFFD] font-bold hover:bg-[#187C81] cursor-pointer"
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

      {/* Mobile & Tablet M3 Navigation Bar */}
      <nav
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-[#F7FFFD]/95 backdrop-blur-md border-t border-[#A8DADC]/60 px-1.5 py-1.5 grid gap-1"
        style={{ gridTemplateColumns: `repeat(${Math.max(1, primaryBottomNav.length)}, minmax(0, 1fr))` }}
      >
        {primaryBottomNav.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                `relative flex flex-col items-center justify-center py-1.5 rounded-2xl text-[10px] font-bold transition-colors ${
                  isActive ? 'text-[#0F4C5C] bg-[#E0F7F4]' : 'text-[#3A6B74]'
                }`
              }
            >
              <Icon className="w-5 h-5 mb-0.5" />
              <span className="truncate">{item.short}</span>
              {item.badge > 0 && (
                <span className="absolute top-1 right-3 min-w-[16px] h-4 px-1 rounded-full bg-[#187C81] text-white text-[9px] flex items-center justify-center tabular-nums">
                  {item.badge}
                </span>
              )}
            </NavLink>
          );
        })}
      </nav>

      {/* Mobile Slide-Over Drawer */}
      {mobileMenuOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-[#0F4C5C]/45 backdrop-blur-[2px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-76 max-w-[85vw] bg-[#F7FFFD] h-full flex flex-col shadow-2xl z-10 border-r border-[#A8DADC]">
            <div className="px-4 py-3.5 border-b border-[#A8DADC]/50 flex items-center justify-between bg-[#E0F7F4]/60">
              <div className="flex items-center gap-2">
                <img
                  src="/logo-hone.png"
                  alt="H ONE"
                  className="h-6 w-auto object-contain select-none"
                />
                <span className="px-2 py-0.5 rounded-full bg-[#187C81] text-white font-extrabold text-[10px] tracking-wider uppercase">
                  POS
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Tutup Menu Navigasi"
                className="p-1.5 rounded-full hover:bg-[#E0F7F4] text-[#0F4C5C] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 border-b border-[#A8DADC]/50 bg-[#E0F7F4]/40">
              <label htmlFor="mobile-outlet-select" className="text-[10px] font-bold uppercase tracking-wider text-[#3A6B74] block mb-1.5">
                Cabang Aktif
              </label>
              <select
                id="mobile-outlet-select"
                value={activeOutlet?.id ?? ''}
                onChange={(e) => {
                  setActiveOutletId(e.target.value);
                  setMobileMenuOpen(false);
                }}
                className="w-full text-xs font-bold bg-white border border-[#A8DADC] text-[#0F4C5C] rounded-2xl px-3 py-2"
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
                      `flex items-center justify-between px-4 py-2.5 rounded-full text-sm font-bold ${
                        isActive
                          ? 'bg-[#187C81] text-[#F7FFFD]'
                          : 'text-[#0F4C5C] hover:bg-[#E0F7F4]'
                      }`
                    }
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="w-4 h-4" />
                      {item.label}
                    </span>
                    {item.badge > 0 && (
                      <span className="text-[11px] font-extrabold px-2 py-0.5 rounded-full bg-[#0F4C5C] text-[#A8DADC]">
                        {item.badge}
                      </span>
                    )}
                  </NavLink>
                );
              })}
            </nav>

            <div className="p-4 border-t border-[#A8DADC]/50 bg-[#E0F7F4]/50 space-y-2">
              <div className="text-xs font-bold text-[#0F4C5C]">
                {authUser?.displayName} • <span className="text-[#187C81]">{ROLE_LABELS[activeRole]}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  logout();
                }}
                className="w-full py-2 rounded-full bg-[#0F4C5C] text-[#F7FFFD] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Keluar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
