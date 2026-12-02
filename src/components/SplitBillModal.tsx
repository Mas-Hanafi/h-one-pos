import React, { useMemo, useState } from 'react';
import { X, Split, Check, Banknote, QrCode, CreditCard, Building2 } from 'lucide-react';
import { formatIDR } from '../lib/format';
import { computeOrderTotals, splitOpenBillOrder } from '../services/posService';
import type { Order, Outlet, PaymentMethod, UserRole } from '../types/pos';

interface SplitBillModalProps {
  order: Order;
  outlet: Outlet;
  actorRole: UserRole;
  actorName: string;
  isOnline: boolean;
  onClose: () => void;
  onCompleted: (result: { splitPaidOrder: Order; remainingOrder: Order | null }) => void;
}

export const SplitBillModal: React.FC<SplitBillModalProps> = ({
  order,
  outlet,
  actorRole,
  actorName,
  isOnline,
  onClose,
  onCompleted,
}) => {
  const [selectedIds, setSelectedIds] = useState<string[]>(order.items[0] ? [order.items[0].id] : []);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('qris');
  const [submitting, setSubmitting] = useState(false);

  const toggleItem = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const selectedItems = useMemo(
    () => order.items.filter((i) => selectedIds.includes(i.id)),
    [order.items, selectedIds]
  );

  const splitTotals = useMemo(
    () => computeOrderTotals({ items: selectedItems, outlet }),
    [selectedItems, outlet]
  );

  const handleConfirm = async () => {
    if (selectedItems.length === 0 || submitting) return;
    setSubmitting(true);
    try {
      const res = await splitOpenBillOrder({
        outlet,
        parentOrderId: order.id,
        selectedItemIds: selectedIds,
        paymentMethod,
        amountTendered: splitTotals.grandTotal,
        createdByRole: actorRole,
        actorName,
        isEffectivelyOnline: isOnline,
      });
      onCompleted(res);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#0F4C5C]/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center sm:p-4">
      <div className="bg-[#F7FFFD] border border-[#A8DADC] rounded-t-[28px] sm:rounded-[28px] w-full max-w-lg max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        <div className="px-5 py-4 bg-[#0F4C5C] text-[#F7FFFD] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Split className="w-5 h-5 text-[#A8DADC]" />
            <div>
              <h3 className="font-extrabold text-sm">Split Bill — {order.tableName || order.customerName}</h3>
              <p className="text-[11px] text-[#A8DADC]">Pilih item yang akan dibayar terpisah</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal split bill"
            className="p-1.5 rounded-full hover:bg-white/15 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <div className="space-y-2">
            {order.items.map((item) => {
              const checked = selectedIds.includes(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => toggleItem(item.id)}
                  className={`w-full text-left p-3.5 rounded-2xl border-2 flex items-center justify-between gap-3 transition-all cursor-pointer ${
                    checked
                      ? 'border-[#187C81] bg-[#E0F7F4]'
                      : 'border-[#A8DADC]/50 bg-white hover:border-[#2A9D8F]/60'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={`w-5 h-5 rounded-full flex items-center justify-center border-2 shrink-0 ${
                        checked
                          ? 'bg-[#187C81] border-[#187C81] text-white'
                          : 'border-[#A8DADC] bg-white'
                      }`}
                    >
                      {checked && <Check className="w-3 h-3" />}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-extrabold text-[#0F4C5C] truncate">
                        {item.qty}x {item.nameSnapshot}
                        {item.variantName ? ` (${item.variantName})` : ''}
                      </div>
                      {item.modifiers.length > 0 && (
                        <div className="text-[10px] text-[#3A6B74] truncate">
                          + {item.modifiers.map((m) => m.optionName).join(', ')}
                        </div>
                      )}
                    </div>
                  </div>
                  <span className="text-xs font-extrabold text-[#187C81] tabular-nums shrink-0">
                    {formatIDR(item.lineTotal)}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="space-y-2">
            <div className="text-xs font-bold text-[#3A6B74]">Metode Bayar Tagihan Pisah</div>
            <div className="grid grid-cols-4 gap-2">
              {(
                [
                  { id: 'qris', label: 'QRIS', icon: QrCode },
                  { id: 'cash', label: 'Tunai', icon: Banknote },
                  { id: 'card', label: 'EDC', icon: CreditCard },
                  { id: 'transfer', label: 'Transfer', icon: Building2 },
                ] as const
              ).map((m) => {
                const Icon = m.icon;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setPaymentMethod(m.id)}
                    className={`py-2.5 px-2 rounded-2xl border-2 flex flex-col items-center gap-1 text-[11px] font-bold cursor-pointer ${
                      paymentMethod === m.id
                        ? 'border-[#187C81] bg-[#E0F7F4] text-[#0F4C5C]'
                        : 'border-[#A8DADC]/50 bg-white text-[#3A6B74]'
                    }`}
                  >
                    <Icon className="w-4 h-4 text-[#187C81]" />
                    <span>{m.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-[#0F4C5C] text-[#F7FFFD] space-y-1 text-xs">
            <div className="flex justify-between text-[#A8DADC]">
              <span>Subtotal Split ({selectedItems.reduce((s, i) => s + i.qty, 0)} item)</span>
              <span className="tabular-nums">{formatIDR(splitTotals.subtotal)}</span>
            </div>
            {splitTotals.serviceChargeAmount > 0 && (
              <div className="flex justify-between text-[#A8DADC]">
                <span>Service ({outlet.serviceChargeRate}%)</span>
                <span className="tabular-nums">{formatIDR(splitTotals.serviceChargeAmount)}</span>
              </div>
            )}
            {splitTotals.taxAmount > 0 && (
              <div className="flex justify-between text-[#A8DADC]">
                <span>PBJT ({outlet.taxRate}%)</span>
                <span className="tabular-nums">{formatIDR(splitTotals.taxAmount)}</span>
              </div>
            )}
            <div className="pt-2 mt-1 border-t border-white/15 flex justify-between font-extrabold text-sm">
              <span>Total Split Bill</span>
              <span className="text-[#A8DADC] tabular-nums">{formatIDR(splitTotals.grandTotal)}</span>
            </div>
          </div>
        </div>

        <div className="p-4 border-t border-[#A8DADC]/50 bg-white flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-full border border-[#A8DADC] text-xs font-bold text-[#0F4C5C] cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={selectedItems.length === 0 || submitting}
            onClick={handleConfirm}
            className="flex-1 py-2.5 rounded-full bg-[#187C81] text-[#F7FFFD] text-xs font-extrabold hover:bg-[#0F4C5C] disabled:opacity-50 cursor-pointer"
          >
            {submitting ? 'Memproses...' : `Bayar Split • ${formatIDR(splitTotals.grandTotal)}`}
          </button>
        </div>
      </div>
    </div>
  );
};
