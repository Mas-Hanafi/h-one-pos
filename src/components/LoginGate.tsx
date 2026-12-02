import React, { useState } from 'react';
import {
  ShieldCheck,
  KeyRound,
  Mail,
  UserCheck,
  ChefHat,
  Store,
  Briefcase,
  AlertCircle,
  Sparkles,
} from 'lucide-react';
import { isNeonApiConfigured, loginWithPin, saveStoredSession } from '../lib/neonClient';
import { pullCloudWorkspaceIntoDexie } from '../services/syncEngine';
import { useAppStore } from '../store/useAppStore';
import type { PosAuthUser, UserRole } from '../types/pos';

const QUICK_ROLES: Array<{
  role: UserRole;
  title: string;
  person: string;
  email: string;
  hintPin: string;
  desc: string;
  icon: React.FC<{ className?: string }>;
}> = [
  {
    role: 'owner',
    title: 'Owner',
    person: 'Bramantyo Kusuma',
    email: 'owner@hone-demo.id',
    hintPin: '1111',
    desc: 'Akses penuh multi-outlet, laporan SPTPD PBJT, void, pengaturan & akun staf',
    icon: Briefcase,
  },
  {
    role: 'manager',
    title: 'Manager Outlet',
    person: 'Larasati Wibowo',
    email: 'manager@hone-demo.id',
    hintPin: '2222',
    desc: 'Operasional cabang, otorisasi PIN void/refund, inventori & laporan omzet',
    icon: Store,
  },
  {
    role: 'cashier',
    title: 'Kasir & Pelayan',
    person: 'Kania Prameswari',
    email: 'kasir@hone-demo.id',
    hintPin: '3333',
    desc: 'Input order POS, Open Bill meja, Split Bill, pembayaran, shift & member',
    icon: UserCheck,
  },
  {
    role: 'kitchen',
    title: 'Dapur & Bar (KDS)',
    person: 'Bagas Darmawan',
    email: 'dapur@hone-demo.id',
    hintPin: '4444',
    desc: 'Layar antrean tiket KDS Dapur/Bar & pemantauan stok bahan baku',
    icon: ChefHat,
  },
];

export const LoginGate: React.FC = () => {
  const setAuthUser = useAppStore((s) => s.setAuthUser);
  const [mode, setMode] = useState<'role' | 'email'>('role');
  const [selectedRole, setSelectedRole] = useState<UserRole>('owner');
  const [email, setEmail] = useState('');
  const [pin, setPin] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleanPin = pin.trim();
    if (!/^\d{4,8}$/.test(cleanPin)) {
      setError('Masukkan PIN 4 hingga 8 digit angka.');
      return;
    }

    setLoading(true);
    try {
      let user: PosAuthUser;
      if (isNeonApiConfigured) {
        const session = await loginWithPin(
          mode === 'email' ? { email: email.trim(), pin: cleanPin } : { role: selectedRole, pin: cleanPin }
        );
        user = session.user;
        await pullCloudWorkspaceIntoDexie();
      } else {
        // Offline local fallback verification
        const matched = QUICK_ROLES.find((r) =>
          mode === 'email'
            ? r.email.toLowerCase() === email.trim().toLowerCase() && r.hintPin === cleanPin
            : r.role === selectedRole && r.hintPin === cleanPin
        );
        if (!matched) {
          throw new Error('Email, peran, atau PIN tidak sesuai.');
        }
        user = {
          id: `local-${matched.role}`,
          tenantId: 'tenant-h-one-01',
          outletId: matched.role === 'owner' ? null : 'outlet-kmg-01',
          role: matched.role,
          displayName: matched.person,
          email: matched.email,
        };
        saveStoredSession({ token: 'offline-local-session', user });
      }
      setAuthUser(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal masuk ke sistem.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-5 bg-white rounded-[32px] border border-[#A8DADC]/60 shadow-[0_24px_60px_-24px_rgba(15,76,92,0.22)] overflow-hidden">
        {/* Left Hero Panel — Deep Petroleum Teal */}
        <div className="lg:col-span-2 bg-gradient-to-br from-[#0F4C5C] via-[#135F6D] to-[#187C81] text-[#F7FFFD] p-7 sm:p-8 flex flex-col justify-between gap-6">
          <div className="space-y-4">
            <div className="flex items-center gap-2.5">
              <img
                src="/logo-hone.png"
                alt="H ONE"
                className="h-7 w-auto brightness-0 invert select-none"
              />
              <span className="px-2.5 py-0.5 rounded-full bg-[#2A9D8F] text-[#F7FFFD] font-extrabold text-[10px] tracking-widest uppercase">
                POS
              </span>
            </div>

            <div className="space-y-2 pt-2">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/12 text-[#A8DADC] text-[11px] font-bold">
                <Sparkles className="w-3.5 h-3.5" />
                Standar HORECA Indonesia 2026
              </div>
              <h1 className="text-2xl font-extrabold leading-tight tracking-tight">
                Cloud POS Offline-First untuk Hotel, Resto & Kafe
              </h1>
              <p className="text-xs text-[#E0F7F4]/85 leading-relaxed">
                Kepatuhan PBJT 10% (UU HKPD No. 1/2022), Service Charge, NPWPD & DPP transparan, KDS Dapur/Bar, inventori resep BOM, serta audit trail lintas cabang.
              </p>
            </div>
          </div>

          <div className="space-y-2.5 pt-4 border-t border-white/15 text-[11px] text-[#E0F7F4]/90">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#A8DADC] shrink-0" />
              <span>Autentikasi PIN Terenkripsi (Lakebase Postgres)</span>
            </div>
            <div className="text-[10px] text-[#A8DADC]/90 font-mono">
              Demo PIN • Owner: 1111 • Manager: 2222 • Kasir: 3333 • Dapur: 4444
            </div>
          </div>
        </div>

        {/* Right Login Form — Crisp Material You Surface */}
        <div className="lg:col-span-3 p-6 sm:p-8 bg-[#F7FFFD] flex flex-col justify-center space-y-5">
          <div>
            <h2 className="text-xl font-extrabold text-[#0F4C5C]">Masuk ke H One POS</h2>
            <p className="text-xs text-[#3A6B74] mt-0.5">
              Pilih profil peran cepat atau masuk dengan email akun staf Anda.
            </p>
          </div>

          {/* Mode Toggle Pills */}
          <div className="inline-flex p-1 rounded-full bg-[#E0F7F4] border border-[#A8DADC]/60 self-start">
            <button
              type="button"
              onClick={() => {
                setMode('role');
                setError(null);
              }}
              className={`px-4 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
                mode === 'role'
                  ? 'bg-[#187C81] text-[#F7FFFD] shadow-sm'
                  : 'text-[#0F4C5C] hover:bg-white/60'
              }`}
            >
              Pilih Peran Cepat
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('email');
                setError(null);
              }}
              className={`px-4 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
                mode === 'email'
                  ? 'bg-[#187C81] text-[#F7FFFD] shadow-sm'
                  : 'text-[#0F4C5C] hover:bg-white/60'
              }`}
            >
              Email & PIN Staf
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'role' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {QUICK_ROLES.map((item) => {
                  const Icon = item.icon;
                  const active = selectedRole === item.role;
                  return (
                    <button
                      key={item.role}
                      type="button"
                      onClick={() => {
                        setSelectedRole(item.role);
                        setError(null);
                      }}
                      className={`text-left p-3.5 rounded-2xl border-2 transition-all cursor-pointer ${
                        active
                          ? 'border-[#187C81] bg-[#E0F7F4] shadow-sm'
                          : 'border-[#A8DADC]/50 bg-white hover:border-[#2A9D8F]/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-extrabold text-xs text-[#0F4C5C]">
                          <Icon className="w-4 h-4 text-[#187C81]" />
                          {item.title}
                        </span>
                        <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-white text-[#187C81] border border-[#A8DADC]/60">
                          PIN {item.hintPin}
                        </span>
                      </div>
                      <div className="text-[11px] font-bold text-[#187C81] mt-1">{item.person}</div>
                      <div className="text-[10px] text-[#3A6B74] mt-0.5 leading-snug">{item.desc}</div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div>
                <label className="text-xs font-bold text-[#0F4C5C] block mb-1.5">Email Akun Staf</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-[#187C81] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="contoh: owner@hone-demo.id"
                    className="w-full rounded-2xl border border-[#A8DADC] bg-white pl-10 pr-4 py-2.5 text-sm font-medium text-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#2A9D8F]"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="text-xs font-bold text-[#0F4C5C] block mb-1.5">PIN Akses (4–8 Digit)</label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-[#187C81] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  inputMode="numeric"
                  required
                  maxLength={8}
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/[^0-9]/g, ''))}
                  placeholder="Masukkan PIN..."
                  className="w-full rounded-2xl border border-[#A8DADC] bg-white pl-10 pr-4 py-2.5 text-sm font-extrabold tracking-[0.25em] text-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#2A9D8F]"
                />
              </div>
            </div>

            {error && (
              <div className="p-3 rounded-2xl bg-[#FEE2E2] border border-[#DC2626]/30 text-[#991B1B] text-xs font-bold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3.5 rounded-full bg-[#187C81] text-[#F7FFFD] text-sm font-extrabold hover:bg-[#0F4C5C] shadow-md transition-all disabled:opacity-60 cursor-pointer"
            >
              {loading ? 'Memverifikasi Sesi...' : 'Masuk & Sinkronkan Workspace'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
