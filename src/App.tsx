import React, { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { RealtimeProvider } from '@neon/realtime-react';
import { seedDatabaseIfEmpty } from './db/seed';
import { neonRealtimeClient, verifyCurrentSession } from './lib/neonClient';
import { pullCloudWorkspaceIntoDexie } from './services/syncEngine';
import { canAccessRoute, getDefaultRouteForRole, useAppStore } from './store/useAppStore';
import { AppShell } from './components/AppShell';
import { LoginGate } from './components/LoginGate';
import { PosPage } from './pages/PosPage';
import { TablesPage } from './pages/TablesPage';
import { KdsPage } from './pages/KdsPage';
import { InventoryPage } from './pages/InventoryPage';
import { ShiftsPage } from './pages/ShiftsPage';
import { MembersPage } from './pages/MembersPage';
import { DashboardPage } from './pages/DashboardPage';
import { SettingsPage } from './pages/SettingsPage';

const ProtectedRoute: React.FC<{ path: string; element: React.ReactElement }> = ({ path, element }) => {
  const authUser = useAppStore((s) => s.authUser);
  if (!authUser) return <Navigate to="/pos" replace />;
  if (!canAccessRoute(authUser.role, path)) {
    return <Navigate to={getDefaultRouteForRole(authUser.role)} replace />;
  }
  return element;
};

export const App: React.FC = () => {
  const [ready, setReady] = useState(false);
  const authUser = useAppStore((s) => s.authUser);
  const setAuthUser = useAppStore((s) => s.setAuthUser);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        await seedDatabaseIfEmpty();
        const verified = await verifyCurrentSession();
        if (active) {
          setAuthUser(verified);
        }
        if (verified) {
          await pullCloudWorkspaceIntoDexie();
        }
      } catch (err) {
        console.error('Gagal inisialisasi H One POS:', err);
      } finally {
        if (active) setReady(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [setAuthUser]);

  if (!ready) {
    return (
      <div className="min-h-screen bg-[#F7FFFD] flex flex-col items-center justify-center gap-3">
        <div className="flex items-center gap-2.5 animate-pulse">
          <img src="/logo-hone.png" alt="H ONE" className="h-9 w-auto object-contain" />
          <span className="px-2.5 py-0.5 rounded-full bg-[#187C81] text-[#F7FFFD] font-extrabold text-xs tracking-wider uppercase">
            POS
          </span>
        </div>
        <div className="text-xs font-bold text-[#3A6B74]">Menyiapkan H One POS Workspace...</div>
      </div>
    );
  }

  if (!authUser) {
    return <LoginGate />;
  }

  const defaultRoute = getDefaultRouteForRole(authUser.role);

  const content = (
    <BrowserRouter>
      <AppShell>
        <Routes>
          <Route path="/" element={<Navigate to={defaultRoute} replace />} />
          <Route path="/pos" element={<ProtectedRoute path="/pos" element={<PosPage />} />} />
          <Route path="/tables" element={<ProtectedRoute path="/tables" element={<TablesPage />} />} />
          <Route path="/kds" element={<ProtectedRoute path="/kds" element={<KdsPage />} />} />
          <Route path="/inventory" element={<ProtectedRoute path="/inventory" element={<InventoryPage />} />} />
          <Route path="/shifts" element={<ProtectedRoute path="/shifts" element={<ShiftsPage />} />} />
          <Route path="/members" element={<ProtectedRoute path="/members" element={<MembersPage />} />} />
          <Route path="/dashboard" element={<ProtectedRoute path="/dashboard" element={<DashboardPage />} />} />
          <Route path="/settings" element={<ProtectedRoute path="/settings" element={<SettingsPage />} />} />
          <Route path="*" element={<Navigate to={defaultRoute} replace />} />
        </Routes>
      </AppShell>
    </BrowserRouter>
  );

  if (neonRealtimeClient) {
    return <RealtimeProvider client={neonRealtimeClient}>{content}</RealtimeProvider>;
  }
  return content;
};

export default App;
