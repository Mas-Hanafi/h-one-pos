import React, { useState } from 'react';
import { X, Printer, MessageCircle, Bluetooth, CheckCircle2, WifiOff } from 'lucide-react';
import { formatDateTime, formatIDR } from '../lib/format';
import {
  openWhatsAppReceipt,
  printThermalBrowser,
  printViaRawBTAndroid,
} from '../services/printerService';
import type { Order, Outlet } from '../types/pos';

interface ReceiptModalProps {
  order: Order;
  outlet: Outlet;
  onClose: () => void;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({ order, outlet, onClose }) => {
  const [waPhone, setWaPhone] = useState('');

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-2xl w-full max-w-md shadow-2xl overflow-hidden my-auto">
        {/* Modal Header */}
        <div className="px-5 py-3.5 bg-[#2B1D14] text-[#F7F3EC] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-[#4ADE80]" />
            <div>
              <div className="font-bold text-sm">Transaksi Berhasil</div>
              <div className="text-[11px] text-[#D8CBB8] font-mono">{order.invoiceNumber}</div>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/10">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Thermal Receipt Preview */}
        <div className="p-5 max-h-[58vh] overflow-y-auto bg-[#F7F3EC]">
          {order.createdOffline && (
            <div className="mb-3 px-3 py-2 rounded-xl bg-[#FEF3C7] border border-[#F59E0B]/40 text-[#92400E] text-[11px] font-semibold flex items-center gap-2">
              <WifiOff className="w-4 h-4 shrink-0" />
              <span>Disimpan lokal (Offline). Akan otomatis tersinkron ke Cloud saat internet aktif.</span>
            </div>
          )}

          <div className="bg-white border border-[#E5DBCC] rounded-xl p-4 font-mono text-[11px] text-[#2B1D14] shadow-sm space-y-2">
            <div className="text-center space-y-1">
              <img
                src="/logo-hone.png"
                alt="H ONE"
                className="h-5 w-auto mx-auto object-contain mb-1"
              />
              <div className="font-extrabold text-sm tracking-tight">{outlet.name}</div>
              <div className="text-[10px] text-[#6F5B4E]">{outlet.address}</div>
              <div className="text-[10px] text-[#6F5B4E]">{outlet.phone}</div>
            </div>

            <div className="border-t border-dashed border-[#CBBBA6] my-2" />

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
              {order.memberName && (
                <div className="flex justify-between">
                  <span>Member</span>
                  <span className="font-bold">{order.memberName}</span>
                </div>
              )}
            </div>

            <div className="border-t border-dashed border-[#CBBBA6] my-2" />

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
                    <div className="text-[10px] text-[#6F5B4E] pl-3">
                      + {item.modifiers.map((m) => m.optionName).join(', ')}
                    </div>
                  )}
                  {item.notes && (
                    <div className="text-[10px] text-[#6F5B4E] pl-3 italic">Catatan: {item.notes}</div>
                  )}
                </div>
              ))}
            </div>

            <div className="border-t border-dashed border-[#CBBBA6] my-2" />

            <div className="space-y-1 text-[11px]">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="tabular-nums">{formatIDR(order.subtotal)}</span>
              </div>
              {order.discountAmount > 0 && (
                <div className="flex justify-between text-[#2F7D4E]">
                  <span>Diskon {order.discountCode ? `(${order.discountCode})` : ''}</span>
                  <span className="tabular-nums">-{formatIDR(order.discountAmount)}</span>
                </div>
              )}
              {order.pointsDiscountAmount > 0 && (
                <div className="flex justify-between text-[#2F7D4E]">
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
                <div className="flex justify-between">
                  <span>PB1 / Pajak ({outlet.taxRate}%)</span>
                  <span className="tabular-nums">{formatIDR(order.taxAmount)}</span>
                </div>
              )}
              <div className="border-t border-dashed border-[#CBBBA6] pt-1.5 flex justify-between font-extrabold text-sm">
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
                <div className="flex justify-between font-bold text-[#D9632B]">
                  <span>Kembalian</span>
                  <span className="tabular-nums">{formatIDR(order.changeAmount)}</span>
                </div>
              )}
            </div>

            {order.pointsEarned > 0 && (
              <div className="mt-2 py-1.5 px-2 rounded-lg bg-[#FCECE3] text-[#BA4E1B] text-center font-bold text-[11px]">
                Member Poin Didapat: +{order.pointsEarned} poin
              </div>
            )}

            <div className="border-t border-dashed border-[#CBBBA6] pt-2 text-center text-[10px] text-[#6F5B4E]">
              <div>{outlet.receiptFooter}</div>
              <div className="mt-1 font-bold text-[#2B1D14]">H One POS • Cloud Cafe & Resto</div>
            </div>
          </div>
        </div>

        {/* Actions Footer */}
        <div className="p-4 bg-[#FFFDF9] border-t border-[#E5DBCC] space-y-3">
          <div className="flex gap-2">
            <input
              value={waPhone}
              onChange={(e) => setWaPhone(e.target.value)}
              placeholder="No. WA pelanggan (opsional, mis. 0812...)"
              className="flex-1 rounded-xl border border-[#E5DBCC] bg-[#FAF6F0] px-3 py-2 text-xs"
            />
            <button
              onClick={() => openWhatsAppReceipt(order, outlet, waPhone)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2F7D4E] text-white text-xs font-bold hover:bg-[#24633D] shrink-0"
            >
              <MessageCircle className="w-4 h-4" />
              Kirim WA
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => printThermalBrowser(order, outlet)}
              className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[#D9632B] text-white text-xs font-bold hover:bg-[#BA4E1B]"
            >
              <Printer className="w-4 h-4" />
              Cetak Thermal ({outlet.receiptPaperWidth}mm)
            </button>
            <button
              onClick={() => printViaRawBTAndroid(order, outlet)}
              className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl border border-[#E5DBCC] bg-[#FAF6F0] text-[#2B1D14] text-xs font-bold hover:bg-[#EDE5D8]"
              title="Cetak langsung ke printer Bluetooth thermal via aplikasi RawBT (Android)"
            >
              <Bluetooth className="w-4 h-4 text-[#D9632B]" />
              Bluetooth (RawBT)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
