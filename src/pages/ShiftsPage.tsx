import React, { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Clock, PlayCircle, StopCircle, Banknote, QrCode, CreditCard, Building2 } from 'lucide-react';
import { db } from '../db/dexie';
import { useAppStore, useIsEffectivelyOnline } from '../store/useAppStore';
import { formatDateTime, formatIDR, generateId } from '../lib/format';
import { enqueueOutbox, flushOutboxQueue } from '../services/syncEngine';
import type { Shift } from '../types/pos';

export const ShiftsPage: React.FC = () => {
  const activeOutletId = useAppStore((s) => s.activeOutletId);
  const isOnline = useIsEffectivelyOnline();

  const outlet = useLiveQuery(
    () => (activeOutletId ? db.outlets.get(activeOutletId) : undefined),
    [activeOutletId]
  );
  const shifts =
    useLiveQuery(
      () => (activeOutletId ? db.shifts.where('outletId').equals(activeOutletId).reverse().sortBy('openedAt') : []),
      [activeOutletId]
    ) ?? [];
  const orders =
    useLiveQuery(
      () => (activeOutletId ? db.orders.where({ outletId: activeOutletId, status: 'paid' }).toArray() : []),
      [activeOutletId]
    ) ?? [];

  const activeShift = shifts.find((s) => s.status === 'open') ?? null;

  // Open shift form
  const [cashierName, setCashierName] = useState('Kasir Shift Sore');
  const [openingCash, setOpeningCash] = useState('500000');

  // Close shift modal
  const [showCloseModal, setShowCloseModal] = useState(false);
  const [actualCashStr, setActualCashStr] = useState('');
  const [closeNotes, setCloseNotes] = useState('');

  const shiftOrders = activeShift ? orders.filter((o) => o.shiftId === activeShift.id) : [];
  const sumByMethod = (method: string) =>
    shiftOrders.filter((o) => o.paymentMethod === method).reduce((s, o) => s + o.grandTotal, 0);

  const cashSales = sumByMethod('cash');
  const qrisSales = sumByMethod('qris');
  const cardSales = sumByMethod('card');
  const transferSales = sumByMethod('transfer');
  const expectedDrawerCash = activeShift ? activeShift.openingCash + cashSales : 0;

  const handleOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!outlet) return;
    const modal = Number(openingCash) || 0;
    const created: Shift = {
      id: generateId(),
      tenantId: outlet.tenantId,
      outletId: outlet.id,
      cashierName: cashierName.trim() || 'Kasir',
      openedAt: new Date().toISOString(),
      closedAt: null,
      openingCash: modal,
      expectedCash: modal,
      actualCash: null,
      cashDifference: null,
      status: 'open',
    };
    await db.shifts.put(created);
    await enqueueOutbox({
      tenantId: created.tenantId,
      outletId: created.outletId,
      entityType: 'shift',
      entityId: created.id,
      action: 'upsert',
      payload: created as unknown as Record<string, unknown>,
      idempotencyKey: `shift:open:${created.id}`,
    });
    if (isOnline) void flushOutboxQueue(true);
  };

  const handleCloseShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShift) return;
    const actual = Number(actualCashStr) || 0;
    const diff = actual - expectedDrawerCash;
    const closed: Shift = {
      ...activeShift,
      closedAt: new Date().toISOString(),
      expectedCash: expectedDrawerCash,
      actualCash: actual,
      cashDifference: diff,
      status: 'closed',
      notes: closeNotes.trim(),
    };
    await db.shifts.put(closed);
    await enqueueOutbox({
      tenantId: closed.tenantId,
      outletId: closed.outletId,
      entityType: 'shift',
      entityId: closed.id,
      action: 'upsert',
      payload: closed as unknown as Record<string, unknown>,
      idempotencyKey: `shift:close:${closed.id}`,
    });
    if (isOnline) void flushOutboxQueue(true);
    setShowCloseModal(false);
    setActualCashStr('');
    setCloseNotes('');
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-extrabold text-[#2B1D14]">Shift Kasir & Rekonsiliasi Kas</h2>
        <p className="text-xs text-[#6F5B4E]">
          Kontrol modal awal laci kasir, pantau rekap metode pembayaran per shift, dan deteksi selisih uang fisik saat tutup kasir.
        </p>
      </div>

      {/* Active Shift Card OR Open Shift Form */}
      {activeShift ? (
        <div className="bg-[#FFFDF9] border-2 border-[#2F7D4E]/40 rounded-2xl p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-[#E8F5ED] text-[#2F7D4E] flex items-center justify-center">
                <Clock className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-extrabold text-base">{activeShift.cashierName}</span>
                  <span className="px-2.5 py-0.5 rounded-full bg-[#E8F5ED] text-[#2F7D4E] text-[10px] font-bold uppercase">
                    Shift Aktif
                  </span>
                </div>
                <div className="text-xs text-[#6F5B4E]">
                  Dibuka: {formatDateTime(activeShift.openedAt)} • {shiftOrders.length} transaksi lunas
                </div>
              </div>
            </div>

            <button
              onClick={() => {
                setActualCashStr(String(expectedDrawerCash));
                setShowCloseModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#C23B2B] text-white text-xs font-extrabold hover:bg-[#A32F22]"
            >
              <StopCircle className="w-4 h-4" />
              Tutup Shift & Hitung Kas
            </button>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="p-3.5 rounded-xl bg-[#FAF6F0] border border-[#E5DBCC]">
              <div className="text-[11px] font-semibold text-[#6F5B4E]">Modal Awal Kas</div>
              <div className="text-base font-extrabold tabular-nums mt-1">
                {formatIDR(activeShift.openingCash)}
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-[#FAF6F0] border border-[#E5DBCC]">
              <div className="text-[11px] font-semibold text-[#6F5B4E] flex items-center gap-1">
                <Banknote className="w-3.5 h-3.5 text-[#2F7D4E]" />
                Penjualan Tunai
              </div>
              <div className="text-base font-extrabold tabular-nums mt-1">{formatIDR(cashSales)}</div>
            </div>
            <div className="p-3.5 rounded-xl bg-[#FAF6F0] border border-[#E5DBCC]">
              <div className="text-[11px] font-semibold text-[#6F5B4E] flex items-center gap-1">
                <QrCode className="w-3.5 h-3.5 text-[#D9632B]" />
                QRIS
              </div>
              <div className="text-base font-extrabold tabular-nums mt-1">{formatIDR(qrisSales)}</div>
            </div>
            <div className="p-3.5 rounded-xl bg-[#FAF6F0] border border-[#E5DBCC]">
              <div className="text-[11px] font-semibold text-[#6F5B4E] flex items-center gap-1">
                <CreditCard className="w-3.5 h-3.5 text-[#2B1D14]" />
                EDC / Transfer
              </div>
              <div className="text-base font-extrabold tabular-nums mt-1">
                {formatIDR(cardSales + transferSales)}
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-[#2B1D14] text-[#F7F3EC] col-span-2 lg:col-span-1">
              <div className="text-[11px] text-[#D8CBB8]">Estimasi Uang di Laci</div>
              <div className="text-base font-extrabold text-[#FDBA74] tabular-nums mt-1">
                {formatIDR(expectedDrawerCash)}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <form
          onSubmit={handleOpenShift}
          className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-2xl p-5 space-y-4 max-w-lg"
        >
          <div className="flex items-center gap-2 font-extrabold text-base">
            <PlayCircle className="w-5 h-5 text-[#D9632B]" />
            Buka Shift Kasir Baru
          </div>
          <div className="space-y-3">
            <div>
              <label className="text-xs font-bold text-[#6F5B4E] block mb-1">Nama Kasir / Shift</label>
              <input
                required
                value={cashierName}
                onChange={(e) => setCashierName(e.target.value)}
                className="w-full rounded-xl border border-[#E5DBCC] bg-[#FAF6F0] px-3 py-2 text-sm font-semibold"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-[#6F5B4E] block mb-1">Modal Awal Laci Kas (Rp)</label>
              <input
                required
                type="number"
                value={openingCash}
                onChange={(e) => setOpeningCash(e.target.value)}
                className="w-full rounded-xl border border-[#E5DBCC] bg-[#FAF6F0] px-3 py-2 text-sm font-extrabold tabular-nums"
              />
            </div>
          </div>
          <button
            type="submit"
            className="w-full py-2.5 rounded-xl bg-[#D9632B] text-white text-sm font-extrabold hover:bg-[#BA4E1B]"
          >
            Mulai Shift Kasir
          </button>
        </form>
      )}

      {/* Shift History */}
      <div className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-2xl p-5 space-y-3">
        <h3 className="font-bold text-sm flex items-center gap-2">
          <Building2 className="w-4 h-4 text-[#D9632B]" />
          Riwayat Shift Cabang Ini
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#E5DBCC] text-[#6F5B4E]">
                <th className="py-2 pr-3">Kasir</th>
                <th className="py-2 px-3">Buka</th>
                <th className="py-2 px-3">Tutup</th>
                <th className="py-2 px-3 text-right">Kas Sistem</th>
                <th className="py-2 px-3 text-right">Kas Fisik</th>
                <th className="py-2 pl-3 text-right">Selisih</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EDE5D8]">
              {shifts.map((s) => (
                <tr key={s.id}>
                  <td className="py-2.5 pr-3 font-bold">{s.cashierName}</td>
                  <td className="py-2.5 px-3 font-mono text-[11px]">{formatDateTime(s.openedAt)}</td>
                  <td className="py-2.5 px-3 font-mono text-[11px]">
                    {s.closedAt ? formatDateTime(s.closedAt) : 'Masih aktif'}
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums">
                    {formatIDR(s.status === 'open' ? expectedDrawerCash : s.expectedCash)}
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums font-bold">
                    {s.actualCash != null ? formatIDR(s.actualCash) : '-'}
                  </td>
                  <td className="py-2.5 pl-3 text-right tabular-nums font-extrabold">
                    {s.cashDifference != null ? (
                      <span
                        className={
                          s.cashDifference === 0
                            ? 'text-[#2F7D4E]'
                            : s.cashDifference > 0
                            ? 'text-[#D97706]'
                            : 'text-[#C23B2B]'
                        }
                      >
                        {s.cashDifference > 0 ? '+' : ''}
                        {formatIDR(s.cashDifference)}
                      </span>
                    ) : (
                      '-'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Close Shift Modal */}
      {showCloseModal && activeShift && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCloseShift}
            className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-2xl p-5 w-full max-w-md space-y-4 shadow-xl"
          >
            <h3 className="font-extrabold text-base">Tutup Shift Kasir</h3>
            <div className="p-3 rounded-xl bg-[#FAF6F0] border border-[#E5DBCC] flex justify-between text-xs">
              <span>Estimasi Uang Tunai di Laci (Sistem)</span>
              <strong className="tabular-nums">{formatIDR(expectedDrawerCash)}</strong>
            </div>
            <div>
              <label className="text-xs font-bold text-[#6F5B4E] block mb-1">
                Total Uang Fisik Dihitung (Rp)
              </label>
              <input
                required
                type="number"
                value={actualCashStr}
                onChange={(e) => setActualCashStr(e.target.value)}
                className="w-full rounded-xl border border-[#E5DBCC] bg-white px-3 py-2.5 text-base font-extrabold tabular-nums"
              />
            </div>
            <div className="flex justify-between text-xs font-bold">
              <span>Selisih Kas</span>
              <span
                className={`tabular-nums ${
                  (Number(actualCashStr) || 0) - expectedDrawerCash === 0
                    ? 'text-[#2F7D4E]'
                    : 'text-[#C23B2B]'
                }`}
              >
                {formatIDR((Number(actualCashStr) || 0) - expectedDrawerCash)}
              </span>
            </div>
            <div>
              <label className="text-xs font-bold text-[#6F5B4E] block mb-1">Catatan (Opsional)</label>
              <input
                value={closeNotes}
                onChange={(e) => setCloseNotes(e.target.value)}
                placeholder="Mis. Setoran kas ke brankas"
                className="w-full rounded-xl border border-[#E5DBCC] bg-[#FAF6F0] px-3 py-2 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCloseModal(false)}
                className="px-4 py-2 rounded-xl border border-[#E5DBCC] text-xs font-bold"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#C23B2B] text-white text-xs font-bold hover:bg-[#A32F22]"
              >
                Konfirmasi Tutup Shift
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
