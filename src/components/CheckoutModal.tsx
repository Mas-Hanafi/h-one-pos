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
  const totalQty = items.reduce((sum, i) => sum + i.qty, 0);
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
    <div className="fixed inset-0 z-50 bg-[#0F4C5C]/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center sm:p-4">
      <div className="bg-[#F7FFFD] border border-[#A8DADC] rounded-t-[28px] sm:rounded-[28px] w-full max-w-xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#A8DADC]/50 bg-[#E0F7F4]/60 flex items-center justify-between">
          <div>
            <h3 className="font-extrabold text-base text-[#0F4C5C]">Pembayaran Kasir</h3>
            <p className="text-xs text-[#3A6B74]">
              {totalQty} item • {outlet.name}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal pembayaran"
            className="p-1.5 rounded-full hover:bg-[#E0F7F4] text-[#0F4C5C] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 pb-7 space-y-5">
          {/* Member & Redeem Points */}
          <div className="p-4 rounded-3xl bg-[#E0F7F4]/60 border border-[#A8DADC]/70 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold text-[#0F4C5C] flex items-center gap-1.5">
                <UserSearch className="w-4 h-4 text-[#187C81]" />
                Member & Poin
              </span>
              {activeMember && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedMemberId(null);
                    setRedeemPoints(0);
                  }}
                  className="text-[11px] font-bold text-[#B91C1C] hover:underline cursor-pointer"
                >
                  Lepas Member
                </button>
              )}
            </div>

            {activeMember ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between bg-white rounded-2xl px-3.5 py-2.5 border border-[#A8DADC]/70">
                  <div>
                    <div className="text-xs font-extrabold text-[#0F4C5C]">{activeMember.name}</div>
                    <div className="text-[11px] text-[#3A6B74] font-mono">{activeMember.phone}</div>
                  </div>
                  <span className="text-xs font-extrabold px-3 py-1 rounded-full bg-[#E0F7F4] text-[#187C81] tabular-nums">
                    {activeMember.points} Poin
                  </span>
                </div>
                {maxRedeemablePoints > 0 && (
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-[#3A6B74] flex items-center gap-1 font-medium">
                      <Gift className="w-3.5 h-3.5 text-[#187C81]" />
                      Tukar poin (1 poin = {formatIDR(outlet.pointRedeemValue)})
                    </span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={0}
                        max={maxRedeemablePoints}
                        value={clampedRedeemPoints}
                        onChange={(e) => setRedeemPoints(Math.max(0, Number(e.target.value)))}
                        className="w-16 text-right rounded-xl border border-[#A8DADC] bg-white px-2 py-1 text-xs font-bold tabular-nums text-[#0F4C5C]"
                      />
                      <button
                        type="button"
                        onClick={() => setRedeemPoints(maxRedeemablePoints)}
                        className="px-3 py-1 rounded-full bg-[#0F4C5C] text-[#F7FFFD] text-[10px] font-bold cursor-pointer"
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
                  placeholder="Cari No. HP / nama member (mis. 0811...)"
                  className="w-full rounded-2xl border border-[#A8DADC] bg-white px-3.5 py-2 text-xs text-[#0F4C5C]"
                />
                {filteredMembers.length > 0 && (
                  <div className="mt-1.5 bg-white border border-[#A8DADC] rounded-2xl divide-y divide-[#E0F7F4] overflow-hidden">
                    {filteredMembers.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setSelectedMemberId(m.id);
                          setMemberQuery('');
                        }}
                        className="w-full px-3.5 py-2.5 text-left hover:bg-[#E0F7F4]/60 flex items-center justify-between text-xs cursor-pointer"
                      >
                        <div>
                          <span className="font-bold text-[#0F4C5C]">{m.name}</span>
                          <span className="text-[#3A6B74] ml-2 font-mono">{m.phone}</span>
                        </div>
                        <span className="font-extrabold text-[#187C81]">{m.points} pts</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Promo Voucher */}
          <div className="space-y-2">
            <div className="text-xs font-bold flex items-center gap-1.5 text-[#3A6B74]">
              <Tag className="w-3.5 h-3.5 text-[#187C81]" />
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
                    className={`px-3 py-1.5 rounded-full text-[11px] font-bold border transition-all disabled:opacity-40 cursor-pointer ${
                      active
                        ? 'bg-[#2A9D8F] text-white border-[#2A9D8F]'
                        : 'bg-white border-[#A8DADC] text-[#0F4C5C] hover:bg-[#E0F7F4]'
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
            <div className="text-xs font-bold text-[#3A6B74]">Metode Pembayaran</div>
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
                    className={`flex flex-col items-center justify-center gap-1.5 py-3 px-2 rounded-2xl border-2 text-xs font-bold transition-all cursor-pointer ${
                      paymentMethod === m.id
                        ? 'border-[#187C81] bg-[#E0F7F4] text-[#0F4C5C]'
                        : 'border-[#A8DADC]/50 bg-white text-[#3A6B74]'
                    }`}
                  >
                    <Icon className="w-5 h-5 text-[#187C81]" />
                    <span>{m.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Payment Method Details */}
          {paymentMethod === 'qris' && (
            <div className="p-4 rounded-3xl bg-white border border-[#A8DADC] flex flex-col items-center text-center space-y-2">
              <img
                src={outlet.qrisImageUrl}
                alt="QRIS Statis Outlet"
                className="w-40 h-40 object-contain rounded-2xl border border-[#A8DADC] p-2 bg-[#F7FFFD]"
              />
              <div className="text-xs font-extrabold text-[#0F4C5C]">{outlet.qrisLabel}</div>
              <div className="text-xs text-[#3A6B74]">
                Minta pelanggan scan QRIS lalu masukkan nominal{' '}
                <strong className="text-[#187C81] tabular-nums">{formatIDR(totals.grandTotal)}</strong>
              </div>
            </div>
          )}

          {paymentMethod === 'cash' && (
            <div className="p-4 rounded-3xl bg-[#E0F7F4]/60 border border-[#A8DADC] space-y-3">
              <div>
                <label className="text-xs font-bold text-[#0F4C5C] block mb-1">Uang Diterima (Rp)</label>
                <input
                  type="number"
                  value={cashTenderedStr}
                  onChange={(e) => setCashTenderedStr(e.target.value)}
                  placeholder={String(totals.grandTotal)}
                  className="w-full rounded-2xl border border-[#A8DADC] bg-white px-3.5 py-2.5 text-base font-extrabold tabular-nums text-[#0F4C5C]"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {quickCashOptions.map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setCashTenderedStr(String(amt))}
                    className="px-3.5 py-1.5 rounded-full bg-white border border-[#A8DADC] text-xs font-bold text-[#0F4C5C] hover:border-[#187C81] tabular-nums cursor-pointer"
                  >
                    {amt === totals.grandTotal ? 'Uang Pas' : formatIDR(amt)}
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between pt-1 text-sm font-extrabold">
                <span className="text-[#0F4C5C]">Kembalian</span>
                <span className="text-[#187C81] tabular-nums">{formatIDR(changeAmount)}</span>
              </div>
            </div>
          )}

          {/* Breakdown Summary — Deep Petroleum Teal Container */}
          <div className="p-4 rounded-3xl bg-[#0F4C5C] text-[#F7FFFD] space-y-1.5 text-xs">
            <div className="flex justify-between text-[#A8DADC]">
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
              <div className="flex justify-between text-[#E0F7F4]">
                <span>Service Charge ({outlet.serviceChargeRate}%)</span>
                <span className="tabular-nums">{formatIDR(totals.serviceChargeAmount)}</span>
              </div>
            )}
            {totals.taxAmount > 0 && (
              <>
                <div className="flex justify-between text-[#A8DADC]/90 text-[11px]">
                  <span>DPP (Dasar Pengenaan Pajak)</span>
                  <span className="tabular-nums">{formatIDR(totals.dppAmount)}</span>
                </div>
                <div className="flex justify-between text-[#E0F7F4]">
                  <span>PBJT ({outlet.taxRate}% — UU HKPD)</span>
                  <span className="tabular-nums">{formatIDR(totals.taxAmount)}</span>
                </div>
              </>
            )}
            <div className="border-t border-white/15 pt-2.5 mt-1.5 flex justify-between text-base font-extrabold">
              <span>Total Tagihan</span>
              <span className="text-[#A8DADC] tabular-nums">{formatIDR(totals.grandTotal)}</span>
            </div>
          </div>
        </div>

        {/* Footer Confirm */}
        <div className="p-4 border-t border-[#A8DADC]/50 bg-white flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-3 rounded-full border border-[#A8DADC] text-xs font-bold text-[#0F4C5C] cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={!canPay || submitting}
            onClick={handleSubmit}
            className="flex-1 inline-flex items-center justify-center gap-2 py-3 rounded-full bg-[#187C81] text-[#F7FFFD] text-sm font-extrabold hover:bg-[#0F4C5C] disabled:opacity-50 cursor-pointer transition-colors"
          >
            <Check className="w-4 h-4" />
            {submitting ? 'Memproses...' : `Konfirmasi Lunas • ${formatIDR(totals.grandTotal)}`}
          </button>
        </div>
      </div>
    </div>
  );
};
