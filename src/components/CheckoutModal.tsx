import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  X,
  Banknote,
  QrCode,
  CreditCard,
  Building2,
  Tag,
  Gift,
  Check,
  UserSearch,
} from 'lucide-react';
import { db } from '../db/dexie';
import { formatIDR } from '../lib/format';
import { computeOrderTotals, PROMO_VOUCHERS } from '../services/posService';
import type { OrderItem, Outlet, PaymentMethod } from '../types/pos';

interface CheckoutModalProps {
  outlet: Outlet;
  items: OrderItem[];
  initialMemberId?: string | null;
  onClose: () => void;
  onConfirmPayment: (params: {
    paymentMethod: PaymentMethod;
    amountTendered: number;
    discountCode?: string;
    discountAmount: number;
    memberId?: string | null;
    memberName?: string | null;
    pointsRedeemed: number;
  }) => Promise<void>;
}

export const CheckoutModal: React.FC<CheckoutModalProps> = ({
  outlet,
  items,
  initialMemberId,
  onClose,
  onConfirmPayment,
}) => {
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('qris');
  const [voucherCode, setVoucherCode] = useState('');
  const [memberQuery, setMemberQuery] = useState('');
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(initialMemberId ?? null);
  const [redeemPoints, setRedeemPoints] = useState(0);
  const [cashTenderedStr, setCashTenderedStr] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const members =
    useLiveQuery(
      () => db.members.where('tenantId').equals(outlet.tenantId).toArray(),
      [outlet.tenantId]
    ) ?? [];

  const activeMember = members.find((m) => m.id === selectedMemberId) ?? null;

  const filteredMembers = useMemo(() => {
    const q = memberQuery.trim().toLowerCase();
    if (!q) return [];
    return members
      .filter((m) => m.phone.includes(q) || m.name.toLowerCase().includes(q))
      .slice(0, 4);
  }, [memberQuery, members]);

  const rawSubtotal = items.reduce((sum, i) => sum + i.lineTotal, 0);
  const activeVoucher = PROMO_VOUCHERS.find(
    (v) => v.code === voucherCode.toUpperCase() && rawSubtotal >= v.minSubtotal
  );
  const discountAmount = activeVoucher
    ? activeVoucher.type === 'percent'
      ? Math.round((rawSubtotal * activeVoucher.value) / 100)
      : activeVoucher.value
    : 0;

  const maxRedeemablePoints = activeMember
    ? Math.min(activeMember.points, Math.floor(Math.max(0, rawSubtotal - discountAmount) / outlet.pointRedeemValue))
    : 0;
  const clampedRedeemPoints = Math.min(redeemPoints, maxRedeemablePoints);

  const totals = computeOrderTotals({
    items,
    outlet,
    discountAmount,
    pointsRedeemed: clampedRedeemPoints,
  });

  const amountTendered =
    paymentMethod === 'cash'
      ? Number(cashTenderedStr || totals.grandTotal)
      : totals.grandTotal;
  const changeAmount = paymentMethod === 'cash' ? Math.max(0, amountTendered - totals.grandTotal) : 0;
  const canPay = paymentMethod !== 'cash' || amountTendered >= totals.grandTotal;

  const quickCashOptions = [
    totals.grandTotal,
    Math.ceil(totals.grandTotal / 50000) * 50000,
    Math.ceil(totals.grandTotal / 100000) * 100000,
    Math.ceil(totals.grandTotal / 100000) * 100000 + 50000,
  ].filter((v, i, arr) => arr.indexOf(v) === i);

  const handleSubmit = async () => {
    if (!canPay || submitting) return;
    setSubmitting(true);
    try {
      await onConfirmPayment({
        paymentMethod,
        amountTendered,
        discountCode: activeVoucher?.code,
        discountAmount: totals.discountAmount,
        memberId: activeMember?.id ?? null,
        memberName: activeMember?.name ?? null,
        pointsRedeemed: clampedRedeemPoints,
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-end sm:items-center justify-center sm:p-4">
      <div className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-t-3xl sm:rounded-2xl w-full max-w-xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E5DBCC] flex items-center justify-between">
          <div>
            <h3 className="font-extrabold text-base">Pembayaran Kasir</h3>
            <p className="text-xs text-[#6F5B4E]">{items.length} jenis item • {outlet.name}</p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-xl hover:bg-[#F3ECE1]">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 pb-7 space-y-5">
          {/* Member & Redeem Points */}
          <div className="p-3.5 rounded-2xl bg-[#FAF6F0] border border-[#E5DBCC] space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold flex items-center gap-1.5">
                <UserSearch className="w-4 h-4 text-[#D9632B]" />
                Member & Poin
              </span>
              {activeMember && (
                <button
                  onClick={() => {
                    setSelectedMemberId(null);
                    setRedeemPoints(0);
                  }}
                  className="text-[11px] font-bold text-[#C23B2B] hover:underline"
                >
                  Lepas Member
                </button>
              )}
            </div>

            {activeMember ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between bg-white rounded-xl px-3 py-2 border border-[#E5DBCC]">
                  <div>
                    <div className="text-xs font-bold">{activeMember.name}</div>
                    <div className="text-[11px] text-[#6F5B4E] font-mono">{activeMember.phone}</div>
                  </div>
                  <span className="text-xs font-extrabold px-2.5 py-1 rounded-full bg-[#FCECE3] text-[#BA4E1B] tabular-nums">
                    {activeMember.points} Poin
                  </span>
                </div>
                {maxRedeemablePoints > 0 && (
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-[#6F5B4E] flex items-center gap-1">
                      <Gift className="w-3.5 h-3.5 text-[#D9632B]" />
                      Tukar poin (1 poin = {formatIDR(outlet.pointRedeemValue)})
                    </span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={0}
                        max={maxRedeemablePoints}
                        value={clampedRedeemPoints}
                        onChange={(e) => setRedeemPoints(Math.max(0, Number(e.target.value)))}
                        className="w-16 text-right rounded-lg border border-[#E5DBCC] bg-white px-2 py-1 text-xs font-bold tabular-nums"
                      />
                      <button
                        type="button"
                        onClick={() => setRedeemPoints(maxRedeemablePoints)}
                        className="px-2 py-1 rounded-lg bg-[#2B1D14] text-white text-[10px] font-bold"
                      >
                        Pakai Semua
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="relative">
                <input
                  value={memberQuery}
                  onChange={(e) => setMemberQuery(e.target.value)}
                  placeholder="Cari No. HP / nama member (mis. 0812...)"
                  className="w-full rounded-xl border border-[#E5DBCC] bg-white px-3 py-2 text-xs"
                />
                {filteredMembers.length > 0 && (
                  <div className="mt-1.5 bg-white border border-[#E5DBCC] rounded-xl divide-y divide-[#EDE5D8] overflow-hidden">
                    {filteredMembers.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setSelectedMemberId(m.id);
                          setMemberQuery('');
                        }}
                        className="w-full px-3 py-2 text-left hover:bg-[#FAF6F0] flex items-center justify-between text-xs"
                      >
                        <div>
                          <span className="font-bold">{m.name}</span>
                          <span className="text-[#6F5B4E] ml-2 font-mono">{m.phone}</span>
                        </div>
                        <span className="font-bold text-[#D9632B]">{m.points} pts</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Promo Voucher */}
          <div className="space-y-2">
            <div className="text-xs font-bold flex items-center gap-1.5 text-[#6F5B4E]">
              <Tag className="w-3.5 h-3.5 text-[#D9632B]" />
              Voucher Promo
            </div>
            <div className="flex flex-wrap gap-1.5">
              {PROMO_VOUCHERS.map((v) => {
                const eligible = rawSubtotal >= v.minSubtotal;
                const active = voucherCode === v.code;
                return (
                  <button
                    key={v.code}
                    type="button"
                    disabled={!eligible}
                    onClick={() => setVoucherCode(active ? '' : v.code)}
                    className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition-all disabled:opacity-40 ${
                      active
                        ? 'bg-[#2F7D4E] text-white border-[#2F7D4E]'
                        : 'bg-[#FAF6F0] border-[#E5DBCC] text-[#2B1D14] hover:bg-[#EDE5D8]'
                    }`}
                  >
                    {v.code} • {v.type === 'percent' ? `${v.value}%` : formatIDR(v.value)}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Payment Method Selector */}
          <div className="space-y-2.5">
            <div className="text-xs font-bold text-[#6F5B4E]">Metode Pembayaran</div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(
                [
                  { id: 'qris', label: 'QRIS', icon: QrCode },
                  { id: 'cash', label: 'Tunai', icon: Banknote },
                  { id: 'card', label: 'Kartu / EDC', icon: CreditCard },
                  { id: 'transfer', label: 'Transfer', icon: Building2 },
                ] as const
              ).map((m) => {
                const Icon = m.icon;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setPaymentMethod(m.id)}
                    className={`flex flex-col items-center justify-center gap-1.5 py-3 px-2 rounded-xl border-2 text-xs font-bold transition-all ${
                      paymentMethod === m.id
                        ? 'border-[#D9632B] bg-[#FCECE3] text-[#BA4E1B]'
                        : 'border-[#E5DBCC] bg-[#FAF6F0] text-[#5A4638]'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                    <span>{m.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Payment Method Details */}
          {paymentMethod === 'qris' && (
            <div className="p-4 rounded-2xl bg-white border border-[#E5DBCC] flex flex-col items-center text-center space-y-2">
              <img
                src={outlet.qrisImageUrl}
                alt="QRIS Statis Outlet"
                className="w-40 h-40 object-contain rounded-xl border border-[#E5DBCC] p-2"
              />
              <div className="text-xs font-bold">{outlet.qrisLabel}</div>
              <div className="text-xs text-[#6F5B4E]">
                Minta pelanggan scan QRIS lalu masukkan nominal{' '}
                <strong className="text-[#D9632B] tabular-nums">{formatIDR(totals.grandTotal)}</strong>
              </div>
            </div>
          )}

          {paymentMethod === 'cash' && (
            <div className="p-4 rounded-2xl bg-[#FAF6F0] border border-[#E5DBCC] space-y-3">
              <div>
                <label className="text-xs font-bold text-[#6F5B4E] block mb-1">Uang Diterima (Rp)</label>
                <input
                  type="number"
                  value={cashTenderedStr}
                  onChange={(e) => setCashTenderedStr(e.target.value)}
                  placeholder={String(totals.grandTotal)}
                  className="w-full rounded-xl border border-[#E5DBCC] bg-white px-3.5 py-2.5 text-base font-extrabold tabular-nums"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {quickCashOptions.map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setCashTenderedStr(String(amt))}
                    className="px-3 py-1.5 rounded-xl bg-white border border-[#E5DBCC] text-xs font-bold hover:border-[#D9632B] tabular-nums"
                  >
                    {amt === totals.grandTotal ? 'Uang Pas' : formatIDR(amt)}
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between pt-1 text-sm font-extrabold">
                <span>Kembalian</span>
                <span className="text-[#2F7D4E] tabular-nums">{formatIDR(changeAmount)}</span>
              </div>
            </div>
          )}

          {/* Breakdown Summary */}
          <div className="p-4 rounded-2xl bg-[#2B1D14] text-[#F7F3EC] space-y-1.5 text-xs">
            <div className="flex justify-between text-[#D8CBB8]">
              <span>Subtotal</span>
              <span className="tabular-nums">{formatIDR(totals.subtotal)}</span>
            </div>
            {totals.discountAmount > 0 && (
              <div className="flex justify-between text-[#86EFAC]">
                <span>Diskon ({activeVoucher?.code})</span>
                <span className="tabular-nums">-{formatIDR(totals.discountAmount)}</span>
              </div>
            )}
            {totals.pointsDiscountAmount > 0 && (
              <div className="flex justify-between text-[#86EFAC]">
                <span>Tukar {clampedRedeemPoints} Poin</span>
                <span className="tabular-nums">-{formatIDR(totals.pointsDiscountAmount)}</span>
              </div>
            )}
            {totals.serviceChargeAmount > 0 && (
              <div className="flex justify-between text-[#D8CBB8]">
                <span>Service Charge ({outlet.serviceChargeRate}%)</span>
                <span className="tabular-nums">{formatIDR(totals.serviceChargeAmount)}</span>
              </div>
            )}
            {totals.taxAmount > 0 && (
              <div className="flex justify-between text-[#D8CBB8]">
                <span>PB1 / Pajak ({outlet.taxRate}%)</span>
                <span className="tabular-nums">{formatIDR(totals.taxAmount)}</span>
              </div>
            )}
            <div className="border-t border-white/15 pt-2 mt-1 flex justify-between text-base font-extrabold">
              <span>Total Tagihan</span>
              <span className="text-[#FDBA74] tabular-nums">{formatIDR(totals.grandTotal)}</span>
            </div>
          </div>
        </div>

        {/* Footer Confirm */}
        <div className="p-4 border-t border-[#E5DBCC] bg-[#FFFDF9] flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-3 rounded-xl border border-[#E5DBCC] text-xs font-bold"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={!canPay || submitting}
            onClick={handleSubmit}
            className="flex-1 inline-flex items-center justify-center gap-2 py-3 rounded-xl bg-[#D9632B] text-white text-sm font-extrabold hover:bg-[#BA4E1B] disabled:opacity-50"
          >
            <Check className="w-4 h-4" />
            {submitting ? 'Memproses...' : `Konfirmasi Lunas • ${formatIDR(totals.grandTotal)}`}
          </button>
        </div>
      </div>
    </div>
  );
};
