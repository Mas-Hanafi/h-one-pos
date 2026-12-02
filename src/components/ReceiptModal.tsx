import React, { useState } from 'react';
import {
  X,
  Printer,
  MessageCircle,
  Bluetooth,
  CheckCircle2,
  WifiOff,
  Receipt,
  Ban,
} from 'lucide-react';
import { formatDateTime, formatIDR } from '../lib/format';
import {
  openWhatsAppReceipt,
  printThermalBrowser,
  printViaRawBTAndroid,
} from '../services/printerService';
import { getOrderNetSales } from '../services/posService';
import type { Order, Outlet } from '../types/pos';

interface ReceiptModalProps {
  order: Order;
  outlet: Outlet;
  onClose: () => void;
  onRequestVoid?: (order: Order) => void;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({
  order,
  outlet,
  onClose,
  onRequestVoid,
}) => {
  const [waPhone, setWaPhone] = useState('');
  const dpp = order.dppAmount || getOrderNetSales(order) + order.serviceChargeAmount;

  const headerConfig =
    order.status === 'void'
      ? {
          bg: 'bg-[#991B1B]',
          title: 'Transaksi Dibatalkan (VOID)',
          icon: <Ban className="w-5 h-5 text-[#FCA5A5]" />,
        }
      : order.status === 'open'
      ? {
          bg: 'bg-[#187C81]',
          title: 'Tagihan Sementara (Open Bill)',
          icon: <Receipt className="w-5 h-5 text-[#A8DADC]" />,
        }
      : {
          bg: 'bg-[#0F4C5C]',
          title: 'Transaksi Berhasil (Lunas)',
          icon: <CheckCircle2 className="w-5 h-5 text-[#A8DADC]" />,
        };

  return (
    <div className="fixed inset-0 z-50 bg-[#0F4C5C]/50 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="bg-[#F7FFFD] border border-[#A8DADC] rounded-[28px] w-full max-w-md shadow-2xl overflow-hidden my-auto">
        {/* Modal Header */}
        <div className={`px-5 py-4 ${headerConfig.bg} text-[#F7FFFD] flex items-center justify-between`}>
          <div className="flex items-center gap-2.5">
            {headerConfig.icon}
            <div>
              <div className="font-extrabold text-sm">{headerConfig.title}</div>
              <div className="text-[11px] text-[#E0F7F4]/85 font-mono">{order.invoiceNumber}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pratinjau struk"
            className="p-1.5 rounded-full hover:bg-white/15 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Thermal Receipt Preview */}
        <div className="p-5 max-h-[56vh] overflow-y-auto bg-[#E0F7F4]/45">
          {order.createdOffline && (
            <div className="mb-3 px-3.5 py-2.5 rounded-2xl bg-[#FEF3C7] border border-[#F59E0B]/40 text-[#92400E] text-[11px] font-bold flex items-center gap-2">
              <WifiOff className="w-4 h-4 shrink-0" />
              <span>Disimpan lokal (Offline). Akan otomatis tersinkron ke Cloud saat internet aktif.</span>
            </div>
          )}

          {order.status === 'void' && order.voidReason && (
            <div className="mb-3 px-3.5 py-2.5 rounded-2xl bg-[#FEE2E2] border border-[#DC2626]/40 text-[#991B1B] text-[11px] font-bold">
              VOID oleh {order.voidedBy || 'Supervisor'} • Alasan: {order.voidReason}
            </div>
          )}

          <div className="bg-white border border-[#A8DADC] rounded-2xl p-4 font-mono text-[11px] text-[#0F4C5C] shadow-sm space-y-2">
            <div className="text-center space-y-1">
              <img
                src="/logo-hone.png"
                alt="H ONE"
                className="h-5 w-auto mx-auto object-contain mb-1"
              />
              <div className="font-extrabold text-sm tracking-tight">{outlet.name}</div>
              <div className="text-[10px] text-[#3A6B74]">{outlet.address}</div>
              <div className="text-[10px] text-[#3A6B74]">{outlet.phone}</div>
              {outlet.npwpd && (
                <div className="text-[10px] font-bold text-[#187C81]">NPWPD: {outlet.npwpd}</div>
              )}
            </div>

            <div className="border-t border-dashed border-[#A8DADC] my-2" />

            <div className="space-y-0.5 text-[10px]">
              <div className="flex justify-between">
                <span>No. Struk</span>
                <span className="font-bold">{order.invoiceNumber}</span>
              </div>
              <div className="flex justify-between">
                <span>Waktu</span>
                <span>{formatDateTime(order.paidAt || order.createdAt)}</span>
              </div>
              <div className="flex justify-between">
                <span>Tipe</span>
                <span>{order.orderType === 'dine_in' ? `Dine-in (${order.tableName || '-'})` : 'Takeaway'}</span>
              </div>
              <div className="flex justify-between">
                <span>Pelanggan</span>
                <span>{order.customerName}</span>
              </div>
              {order.memberName && (
                <div className="flex justify-between">
                  <span>Member</span>
                  <span className="font-bold">{order.memberName}</span>
                </div>
              )}
            </div>

            <div className="border-t border-dashed border-[#A8DADC] my-2" />

            <div className="space-y-2">
              {order.items.map((item) => (
                <div key={item.id}>
                  <div className="flex justify-between gap-2 font-semibold">
                    <span>
                      {item.qty}x {item.nameSnapshot}
                      {item.variantName ? ` (${item.variantName})` : ''}
                    </span>
                    <span className="tabular-nums shrink-0">{formatIDR(item.lineTotal)}</span>
                  </div>
                  {item.modifiers.length > 0 && (
                    <div className="text-[10px] text-[#3A6B74] pl-3">
                      + {item.modifiers.map((m) => m.optionName).join(', ')}
                    </div>
                  )}
                  {item.notes && (
                    <div className="text-[10px] text-[#3A6B74] pl-3 italic">Catatan: {item.notes}</div>
                  )}
                </div>
              ))}
            </div>

            <div className="border-t border-dashed border-[#A8DADC] my-2" />

            <div className="space-y-1 text-[11px]">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="tabular-nums">{formatIDR(order.subtotal)}</span>
              </div>
              {order.discountAmount > 0 && (
                <div className="flex justify-between text-[#2A9D8F]">
                  <span>Diskon {order.discountCode ? `(${order.discountCode})` : ''}</span>
                  <span className="tabular-nums">-{formatIDR(order.discountAmount)}</span>
                </div>
              )}
              {order.pointsDiscountAmount > 0 && (
                <div className="flex justify-between text-[#2A9D8F]">
                  <span>Tukar {order.pointsRedeemed} Poin</span>
                  <span className="tabular-nums">-{formatIDR(order.pointsDiscountAmount)}</span>
                </div>
              )}
              {order.serviceChargeAmount > 0 && (
                <div className="flex justify-between">
                  <span>Service ({outlet.serviceChargeRate}%)</span>
                  <span className="tabular-nums">{formatIDR(order.serviceChargeAmount)}</span>
                </div>
              )}
              {order.taxAmount > 0 && (
                <>
                  <div className="flex justify-between text-[10px] text-[#3A6B74]">
                    <span>DPP</span>
                    <span className="tabular-nums">{formatIDR(dpp)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>PBJT ({outlet.taxRate}%)</span>
                    <span className="tabular-nums">{formatIDR(order.taxAmount)}</span>
                  </div>
                </>
              )}
              <div className="border-t border-dashed border-[#A8DADC] pt-1.5 flex justify-between font-extrabold text-sm">
                <span>TOTAL</span>
                <span className="tabular-nums">{formatIDR(order.grandTotal)}</span>
              </div>
              {order.paymentMethod && (
                <div className="flex justify-between">
                  <span>Bayar ({order.paymentMethod.toUpperCase()})</span>
                  <span className="tabular-nums">{formatIDR(order.amountTendered ?? order.grandTotal)}</span>
                </div>
              )}
              {order.changeAmount !== undefined && order.changeAmount > 0 && (
                <div className="flex justify-between font-bold text-[#187C81]">
                  <span>Kembalian</span>
                  <span className="tabular-nums">{formatIDR(order.changeAmount)}</span>
                </div>
              )}
            </div>

            {order.pointsEarned > 0 && (
              <div className="mt-2 py-1.5 px-2 rounded-xl bg-[#E0F7F4] text-[#0F4C5C] text-center font-bold text-[11px]">
                Member Poin Didapat: +{order.pointsEarned} poin
              </div>
            )}

            <div className="border-t border-dashed border-[#A8DADC] pt-2 text-center text-[10px] text-[#3A6B74]">
              <div>{outlet.receiptFooter}</div>
              <div className="mt-1 font-bold text-[#0F4C5C]">H One POS • Sistem Kasir HORECA</div>
            </div>
          </div>
        </div>

        {/* Actions Footer */}
        <div className="p-4 bg-white border-t border-[#A8DADC]/50 space-y-2.5">
          <div className="flex gap-2">
            <input
              value={waPhone}
              onChange={(e) => setWaPhone(e.target.value)}
              placeholder="No. WA pelanggan (opsional, mis. 0811...)"
              className="flex-1 rounded-full border border-[#A8DADC] bg-[#F7FFFD] px-3.5 py-2 text-xs text-[#0F4C5C]"
            />
            <button
              type="button"
              onClick={() => openWhatsAppReceipt(order, outlet, waPhone)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#2A9D8F] text-white text-xs font-bold hover:bg-[#187C81] shrink-0 cursor-pointer"
            >
              <MessageCircle className="w-4 h-4" />
              Kirim WA
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => printThermalBrowser(order, outlet)}
              className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-full bg-[#187C81] text-white text-xs font-bold hover:bg-[#0F4C5C] cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              Cetak ({outlet.receiptPaperWidth}mm)
            </button>
            <button
              type="button"
              onClick={() => printViaRawBTAndroid(order, outlet)}
              className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-full border border-[#A8DADC] bg-[#E0F7F4]/60 text-[#0F4C5C] text-xs font-bold hover:bg-[#E0F7F4] cursor-pointer"
              title="Cetak langsung ke printer Bluetooth thermal via aplikasi RawBT (Android)"
            >
              <Bluetooth className="w-4 h-4 text-[#187C81]" />
              Bluetooth (RawBT)
            </button>
          </div>

          {onRequestVoid && order.status !== 'void' && (
            <button
              type="button"
              onClick={() => onRequestVoid(order)}
              className="w-full py-2 rounded-full border border-[#DC2626]/40 text-[#991B1B] bg-[#FEE2E2]/50 hover:bg-[#FEE2E2] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Ban className="w-3.5 h-3.5" />
              VOID / Batalkan Transaksi (PIN Supervisor)
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
