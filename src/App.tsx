import React, { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { RealtimeProvider } from '@neon/realtime-react';
import { seedDatabaseIfEmpty } from './db/seed';
import { neonRealtimeClient } from './lib/neonClient';
import { AppShell } from './components/AppShell';
import { PosPage } from './pages/PosPage';
import { TablesPage } from './pages/TablesPage';
import { KdsPage } from './pages/KdsPage';
import { InventoryPage } from './pages/InventoryPage';
import { ShiftsPage } from './pages/ShiftsPage';
import { MembersPage } from './pages/MembersPage';
import { DashboardPage } from './pages/DashboardPage';
import { SettingsPage } from './pages/SettingsPage';

export const App: React.FC = () => {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    seedDatabaseIfEmpty()
      .catch((err) => console.error('Failed to seed H One POS DB:', err))
      .finally(() => setReady(true));
  }, []);

  if (!ready) {
    return (
      <div className="min-h-screen bg-[#F7F3EC] flex flex-col items-center justify-center gap-3">
        <div className="flex items-center gap-2 animate-pulse">
          <img src="/logo-hone.png" alt="H ONE" className="h-9 w-auto object-contain" />
          <span className="px-2 py-0.5 rounded-md bg-[#D9632B] text-[#FFFDF9] font-extrabold text-xs tracking-wider">
            POS
          </span>
        </div>
        <div className="text-xs font-bold text-[#6F5B4E]">Menyiapkan H One POS Local Database...</div>
      </div>
    );
  }

  const content = (
    <BrowserRouter>
      <AppShell>
        <Routes>
          <Route path="/" element={<Navigate to="/pos" replace />} />
          <Route path="/pos" element={<PosPage />} />
          <Route path="/tables" element={<TablesPage />} />
          <Route path="/kds" element={<KdsPage />} />
          <Route path="/inventory" element={<InventoryPage />} />
          <Route path="/shifts" element={<ShiftsPage />} />
          <Route path="/members" element={<MembersPage />} />
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/pos" replace />} />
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
