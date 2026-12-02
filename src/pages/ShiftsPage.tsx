import React, { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Clock,
  PlayCircle,
  StopCircle,
  Banknote,
  QrCode,
  CreditCard,
  Building2,
  Printer,
} from 'lucide-react';
import { db } from '../db/dexie';
import { useAppStore, useIsEffectivelyOnline } from '../store/useAppStore';
import { formatDateTime, formatIDR, generateId } from '../lib/format';
import { enqueueOutbox, flushOutboxQueue, scheduleCloudWorkspaceSync } from '../services/syncEngine';
import { printShiftXZReport } from '../services/printerService';
import { recordAuditLog } from '../services/posService';
import type { Shift } from '../types/pos';

export const ShiftsPage: React.FC = () => {
  const authUser = useAppStore((s) => s.authUser);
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
  const allOutletOrders =
    useLiveQuery(
      () => (activeOutletId ? db.orders.where('outletId').equals(activeOutletId).toArray() : []),
      [activeOutletId]
    ) ?? [];

  const activeShift = shifts.find((s) => s.status === 'open') ?? null;

  const [cashierName, setCashierName] = useState(
    authUser ? `${authUser.displayName} (Shift Baru)` : 'Kasir Shift Sore'
  );
  const [openingCash, setOpeningCash] = useState('500000');

  const [showCloseModal, setShowCloseModal] = useState(false);
  const [actualCashStr, setActualCashStr] = useState('');
  const [closeNotes, setCloseNotes] = useState('');

  const shiftOrders = activeShift
    ? allOutletOrders.filter((o) => o.shiftId === activeShift.id && o.status === 'paid')
    : [];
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
      cashierName: cashierName.trim() || authUser?.displayName || 'Kasir',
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
    scheduleCloudWorkspaceSync();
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
    await recordAuditLog({
      tenantId: closed.tenantId,
      outletId: closed.outletId,
      actorRole: authUser?.role ?? 'cashier',
      actorName: authUser?.displayName ?? closed.cashierName,
      action: 'shift_close',
      entityType: 'shift',
      entityId: closed.id,
      reason: closed.notes || `Tutup shift dengan selisih ${formatIDR(diff)}`,
      meta: { expectedCash: expectedDrawerCash, actualCash: actual, cashDifference: diff },
      isEffectivelyOnline: isOnline,
    });
    if (isOnline) void flushOutboxQueue(true);
    setShowCloseModal(false);
    setActualCashStr('');
    setCloseNotes('');
  };

  const handlePrintShiftReport = (shift: Shift) => {
    if (!outlet) return;
    const ordersForShift = allOutletOrders.filter((o) => o.shiftId === shift.id);
    printShiftXZReport({ shift, outlet, orders: ordersForShift });
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-extrabold text-[#0F4C5C]">Shift Kasir & Laporan X/Z Report</h2>
        <p className="text-xs text-[#3A6B74]">
          Kontrol modal awal laci kasir, cetak X/Z Report standar HORECA, pantau metode bayar, dan audit selisih kas fisik.
        </p>
      </div>

      {/* Active Shift Card OR Open Shift Form */}
      {activeShift ? (
        <div className="bg-white border-2 border-[#2A9D8F]/50 rounded-[28px] p-5 space-y-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-[#E0F7F4] text-[#187C81] flex items-center justify-center">
                <Clock className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-extrabold text-base text-[#0F4C5C]">{activeShift.cashierName}</span>
                  <span className="px-2.5 py-0.5 rounded-full bg-[#E0F7F4] text-[#187C81] text-[10px] font-extrabold uppercase">
                    Shift Aktif
                  </span>
                </div>
                <div className="text-xs text-[#3A6B74]">
                  Dibuka: {formatDateTime(activeShift.openedAt)} • {shiftOrders.length} transaksi lunas
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => handlePrintShiftReport(activeShift)}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-[#E0F7F4] border border-[#A8DADC] text-[#0F4C5C] text-xs font-extrabold hover:bg-[#C9EFEA] cursor-pointer"
              >
                <Printer className="w-4 h-4 text-[#187C81]" />
                Cetak X-Report
              </button>
              <button
                type="button"
                onClick={() => {
                  setActualCashStr(String(expectedDrawerCash));
                  setShowCloseModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-[#B91C1C] text-white text-xs font-extrabold hover:bg-[#991B1B] cursor-pointer"
              >
                <StopCircle className="w-4 h-4" />
                Tutup Shift (Z-Report)
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="p-4 rounded-2xl bg-[#F7FFFD] border border-[#A8DADC]/60">
              <div className="text-[11px] font-bold text-[#3A6B74]">Modal Awal Kas</div>
              <div className="text-base font-extrabold tabular-nums mt-1 text-[#0F4C5C]">
                {formatIDR(activeShift.openingCash)}
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-[#F7FFFD] border border-[#A8DADC]/60">
              <div className="text-[11px] font-bold text-[#3A6B74] flex items-center gap-1">
                <Banknote className="w-3.5 h-3.5 text-[#2A9D8F]" />
                Penjualan Tunai
              </div>
              <div className="text-base font-extrabold tabular-nums mt-1 text-[#0F4C5C]">{formatIDR(cashSales)}</div>
            </div>
            <div className="p-4 rounded-2xl bg-[#F7FFFD] border border-[#A8DADC]/60">
              <div className="text-[11px] font-bold text-[#3A6B74] flex items-center gap-1">
                <QrCode className="w-3.5 h-3.5 text-[#187C81]" />
                QRIS
              </div>
              <div className="text-base font-extrabold tabular-nums mt-1 text-[#0F4C5C]">{formatIDR(qrisSales)}</div>
            </div>
            <div className="p-4 rounded-2xl bg-[#F7FFFD] border border-[#A8DADC]/60">
              <div className="text-[11px] font-bold text-[#3A6B74] flex items-center gap-1">
                <CreditCard className="w-3.5 h-3.5 text-[#0F4C5C]" />
                EDC / Transfer
              </div>
              <div className="text-base font-extrabold tabular-nums mt-1 text-[#0F4C5C]">
                {formatIDR(cardSales + transferSales)}
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-[#0F4C5C] text-[#F7FFFD] col-span-2 lg:col-span-1">
              <div className="text-[11px] text-[#A8DADC] font-semibold">Estimasi Uang di Laci</div>
              <div className="text-base font-extrabold text-[#A8DADC] tabular-nums mt-1">
                {formatIDR(expectedDrawerCash)}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <form
          onSubmit={handleOpenShift}
          className="bg-white border border-[#A8DADC] rounded-[28px] p-5 space-y-4 max-w-lg"
        >
          <div className="flex items-center gap-2 font-extrabold text-base text-[#0F4C5C]">
            <PlayCircle className="w-5 h-5 text-[#187C81]" />
            Buka Shift Kasir Baru
          </div>
          <div className="space-y-3">
            <div>
              <label className="text-xs font-bold text-[#3A6B74] block mb-1">Nama Kasir / Shift</label>
              <input
                required
                value={cashierName}
                onChange={(e) => setCashierName(e.target.value)}
                className="w-full rounded-2xl border border-[#A8DADC] bg-[#F7FFFD] px-3.5 py-2.5 text-sm font-semibold text-[#0F4C5C]"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-[#3A6B74] block mb-1">Modal Awal Laci Kas (Rp)</label>
              <input
                required
                type="number"
                value={openingCash}
                onChange={(e) => setOpeningCash(e.target.value)}
                className="w-full rounded-2xl border border-[#A8DADC] bg-[#F7FFFD] px-3.5 py-2.5 text-sm font-extrabold tabular-nums text-[#0F4C5C]"
              />
            </div>
          </div>
          <button
            type="submit"
            className="w-full py-3 rounded-full bg-[#187C81] text-[#F7FFFD] text-sm font-extrabold hover:bg-[#0F4C5C] cursor-pointer"
          >
            Mulai Shift Kasir
          </button>
        </form>
      )}

      {/* Shift History */}
      <div className="bg-white border border-[#A8DADC]/70 rounded-[28px] p-5 space-y-3">
        <h3 className="font-extrabold text-sm text-[#0F4C5C] flex items-center gap-2">
          <Building2 className="w-4 h-4 text-[#187C81]" />
          Riwayat Shift Cabang Ini
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#A8DADC]/60 text-[#3A6B74]">
                <th className="py-2.5 pr-3">Kasir</th>
                <th className="py-2.5 px-3">Buka</th>
                <th className="py-2.5 px-3">Tutup</th>
                <th className="py-2.5 px-3 text-right">Kas Sistem</th>
                <th className="py-2.5 px-3 text-right">Kas Fisik</th>
                <th className="py-2.5 px-3 text-right">Selisih</th>
                <th className="py-2.5 pl-3 text-right">Laporan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E0F7F4]">
              {shifts.map((s) => (
                <tr key={s.id}>
                  <td className="py-2.5 pr-3 font-bold text-[#0F4C5C]">{s.cashierName}</td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-[#3A6B74]">{formatDateTime(s.openedAt)}</td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-[#3A6B74]">
                    {s.closedAt ? formatDateTime(s.closedAt) : 'Masih aktif'}
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-[#0F4C5C]">
                    {formatIDR(s.status === 'open' ? expectedDrawerCash : s.expectedCash)}
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums font-bold text-[#0F4C5C]">
                    {s.actualCash != null ? formatIDR(s.actualCash) : '-'}
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums font-extrabold">
                    {s.cashDifference != null ? (
                      <span
                        className={
                          s.cashDifference === 0
                            ? 'text-[#2A9D8F]'
                            : s.cashDifference > 0
                            ? 'text-[#D97706]'
                            : 'text-[#B91C1C]'
                        }
                      >
                        {s.cashDifference > 0 ? '+' : ''}
                        {formatIDR(s.cashDifference)}
                      </span>
                    ) : (
                      '-'
                    )}
                  </td>
                  <td className="py-2.5 pl-3 text-right">
                    <button
                      type="button"
                      onClick={() => handlePrintShiftReport(s)}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#E0F7F4] text-[#0F4C5C] hover:bg-[#A8DADC]/70 text-[11px] font-bold cursor-pointer"
                    >
                      <Printer className="w-3 h-3 text-[#187C81]" />
                      {s.status === 'closed' ? 'Z-Report' : 'X-Report'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Close Shift Modal */}
      {showCloseModal && activeShift && (
        <div className="fixed inset-0 z-50 bg-[#0F4C5C]/50 backdrop-blur-[2px] flex items-center justify-center p-4">
          <form
            onSubmit={handleCloseShift}
            className="bg-[#F7FFFD] border border-[#A8DADC] rounded-[28px] p-5 w-full max-w-md space-y-4 shadow-2xl"
          >
            <h3 className="font-extrabold text-base text-[#0F4C5C]">Tutup Shift Kasir (Z-Report)</h3>
            <div className="p-3.5 rounded-2xl bg-[#E0F7F4] border border-[#A8DADC] flex justify-between text-xs">
              <span className="text-[#3A6B74]">Estimasi Uang Tunai di Laci</span>
              <strong className="tabular-nums text-[#0F4C5C]">{formatIDR(expectedDrawerCash)}</strong>
            </div>
            <div>
              <label className="text-xs font-bold text-[#0F4C5C] block mb-1">
                Total Uang Fisik Dihitung (Rp)
              </label>
              <input
                required
                type="number"
                value={actualCashStr}
                onChange={(e) => setActualCashStr(e.target.value)}
                className="w-full rounded-2xl border border-[#A8DADC] bg-white px-3.5 py-2.5 text-base font-extrabold tabular-nums text-[#0F4C5C]"
              />
            </div>
            <div className="flex justify-between text-xs font-bold">
              <span className="text-[#3A6B74]">Selisih Kas</span>
              <span
                className={`tabular-nums ${
                  (Number(actualCashStr) || 0) - expectedDrawerCash === 0
                    ? 'text-[#2A9D8F]'
                    : 'text-[#B91C1C]'
                }`}
              >
                {formatIDR((Number(actualCashStr) || 0) - expectedDrawerCash)}
              </span>
            </div>
            <div>
              <label className="text-xs font-bold text-[#0F4C5C] block mb-1">Catatan (Opsional)</label>
              <input
                value={closeNotes}
                onChange={(e) => setCloseNotes(e.target.value)}
                placeholder="Mis. Setoran kas ke brankas outlet"
                className="w-full rounded-2xl border border-[#A8DADC] bg-white px-3.5 py-2 text-xs text-[#0F4C5C]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCloseModal(false)}
                className="px-4 py-2 rounded-full border border-[#A8DADC] bg-white text-[#0F4C5C] text-xs font-bold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-full bg-[#B91C1C] text-white text-xs font-bold hover:bg-[#991B1B] cursor-pointer"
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
