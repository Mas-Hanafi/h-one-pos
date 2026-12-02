import React, { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Users, Plus, Search, Award, Phone } from 'lucide-react';
import { db } from '../db/dexie';
import { useAppStore } from '../store/useAppStore';
import { formatDateTime, formatIDR, generateId } from '../lib/format';
import { scheduleCloudWorkspaceSync } from '../services/syncEngine';

export const MembersPage: React.FC = () => {
  const activeOutletId = useAppStore((s) => s.activeOutletId);
  const [search, setSearch] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');

  const outlet = useLiveQuery(
    () => (activeOutletId ? db.outlets.get(activeOutletId) : undefined),
    [activeOutletId]
  );
  const members =
    useLiveQuery(
      () => (outlet ? db.members.where('tenantId').equals(outlet.tenantId).toArray() : []),
      [outlet?.tenantId]
    ) ?? [];
  const pointHistory =
    useLiveQuery(
      () =>
        outlet
          ? db.pointTransactions.where('tenantId').equals(outlet.tenantId).reverse().sortBy('createdAt')
          : [],
      [outlet?.tenantId]
    ) ?? [];

  const filtered = members.filter((m) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return m.name.toLowerCase().includes(q) || m.phone.includes(q);
  });

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!outlet || !name.trim() || !phone.trim()) return;
    await db.members.put({
      id: generateId(),
      tenantId: outlet.tenantId,
      outletId: outlet.id,
      name: name.trim(),
      phone: phone.trim(),
      points: 10,
      totalSpent: 0,
      visitCount: 0,
      createdAt: new Date().toISOString(),
    });
    scheduleCloudWorkspaceSync();
    setName('');
    setPhone('');
    setShowAdd(false);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-[#0F4C5C]">Member & Loyalitas Poin</h2>
          <p className="text-xs text-[#3A6B74]">
            Daftar member cepat via nomor HP, kumpulkan poin otomatis setiap transaksi (1 poin per{' '}
            {formatIDR(outlet?.pointEarnUnit ?? 10000)}), dan tukar diskon langsung di kasir.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowAdd((v) => !v)}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-[#187C81] text-[#F7FFFD] text-xs font-bold hover:bg-[#0F4C5C] self-start sm:self-auto cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Daftar Member Baru (+10 Poin)
        </button>
      </div>

      {showAdd && (
        <form
          onSubmit={handleAddMember}
          className="p-4 rounded-3xl bg-white border border-[#A8DADC] flex flex-wrap gap-3"
        >
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nama lengkap pelanggan"
            className="flex-1 min-w-[200px] rounded-2xl border border-[#A8DADC] bg-[#F7FFFD] px-3.5 py-2 text-xs font-semibold text-[#0F4C5C]"
          />
          <input
            required
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="Nomor HP / WhatsApp (mis. 0811...)"
            className="flex-1 min-w-[180px] rounded-2xl border border-[#A8DADC] bg-[#F7FFFD] px-3.5 py-2 text-xs font-mono text-[#0F4C5C]"
          />
          <button
            type="submit"
            className="px-5 py-2 rounded-full bg-[#0F4C5C] text-[#F7FFFD] text-xs font-bold hover:bg-[#187C81] cursor-pointer"
          >
            Simpan Member
          </button>
        </form>
      )}

      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-[#187C81] absolute left-4 top-1/2 -translate-y-1/2" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari nama atau nomor HP..."
          className="w-full rounded-full border border-[#A8DADC] bg-white pl-11 pr-4 py-2.5 text-xs font-medium text-[#0F4C5C]"
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filtered.map((m) => (
          <div
            key={m.id}
            className="p-5 rounded-3xl bg-white border border-[#A8DADC]/70 space-y-3 shadow-xs"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-extrabold text-sm text-[#0F4C5C]">{m.name}</div>
                <div className="text-xs text-[#3A6B74] font-mono flex items-center gap-1 mt-0.5">
                  <Phone className="w-3 h-3 text-[#187C81]" />
                  {m.phone}
                </div>
              </div>
              <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#E0F7F4] text-[#0F4C5C] text-xs font-extrabold tabular-nums">
                <Award className="w-3.5 h-3.5 text-[#187C81]" />
                {m.points} Poin
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-2.5 border-t border-[#E0F7F4] text-xs">
              <div>
                <div className="text-[10px] text-[#3A6B74]">Total Belanja</div>
                <div className="font-extrabold tabular-nums text-[#0F4C5C]">{formatIDR(m.totalSpent)}</div>
              </div>
              <div>
                <div className="text-[10px] text-[#3A6B74]">Kunjungan</div>
                <div className="font-extrabold tabular-nums text-[#0F4C5C]">{m.visitCount}x</div>
              </div>
            </div>
          </div>
        ))}
      </div>

      {pointHistory.length > 0 && (
        <div className="bg-white border border-[#A8DADC]/70 rounded-[28px] p-5 space-y-3">
          <h3 className="font-extrabold text-sm text-[#0F4C5C] flex items-center gap-2">
            <Users className="w-4 h-4 text-[#187C81]" />
            Aktivitas Poin Terbaru
          </h3>
          <div className="space-y-2">
            {pointHistory.slice(0, 15).map((pt) => {
              const member = members.find((m) => m.id === pt.memberId);
              return (
                <div
                  key={pt.id}
                  className="flex items-center justify-between text-xs py-2 border-b border-[#E0F7F4] last:border-0"
                >
                  <div>
                    <span className="font-bold text-[#0F4C5C]">{member?.name ?? 'Member'}</span>
                    <span className="text-[#3A6B74] ml-2">{pt.note}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-[11px] text-[#3A6B74]">
                      {formatDateTime(pt.createdAt)}
                    </span>
                    <span
                      className={`font-extrabold tabular-nums ${
                        pt.pointsDelta >= 0 ? 'text-[#2A9D8F]' : 'text-[#B91C1C]'
                      }`}
                    >
                      {pt.pointsDelta >= 0 ? `+${pt.pointsDelta}` : pt.pointsDelta} pts
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
