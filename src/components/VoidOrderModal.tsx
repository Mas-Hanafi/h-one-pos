import React, { useState } from 'react';
import { X, ShieldAlert, KeyRound, RotateCcw, AlertCircle } from 'lucide-react';
import { formatIDR } from '../lib/format';
import { verifySupervisorPin } from '../lib/neonClient';
import { voidOrderWithAudit } from '../services/posService';
import type { Order } from '../types/pos';

interface VoidOrderModalProps {
  order: Order;
  isOnline: boolean;
  onClose: () => void;
  onVoided: (voidedOrder: Order) => void;
}

const PRESET_REASONS = [
  'Kesalahan input menu / jumlah',
  'Pelanggan membatalkan pesanan',
  'Duplikasi transaksi kasir',
  'Kompensasi kualitas penyajian',
];

export const VoidOrderModal: React.FC<VoidOrderModalProps> = ({
  order,
  isOnline,
  onClose,
  onVoided,
}) => {
  const [reason, setReason] = useState(PRESET_REASONS[0]);
  const [supervisorPin, setSupervisorPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirmVoid = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!reason.trim()) {
      setError('Alasan pembatalan wajib diisi untuk audit trail.');
      return;
    }
    if (!/^\d{4,8}$/.test(supervisorPin.trim())) {
      setError('Masukkan PIN Owner atau Manager (4-8 digit).');
      return;
    }

    setSubmitting(true);
    try {
      const approved = await verifySupervisorPin(supervisorPin.trim());
      const voided = await voidOrderWithAudit({
        orderId: order.id,
        reason: reason.trim(),
        approvedByName: approved.displayName,
        approvedByRole: approved.role,
        isEffectivelyOnline: isOnline,
      });
      onVoided(voided);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses pembatalan transaksi.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#0F4C5C]/50 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-[#F7FFFD] border border-[#A8DADC] rounded-[28px] w-full max-w-md shadow-2xl overflow-hidden">
        <div className="px-5 py-4 bg-[#991B1B] text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="w-5 h-5" />
            <div>
              <h3 className="font-extrabold text-sm">Otorisasi VOID / Pembatalan</h3>
              <div className="text-[11px] opacity-90 font-mono">{order.invoiceNumber}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal void"
            className="p-1.5 rounded-full hover:bg-white/15 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleConfirmVoid} className="p-5 space-y-4">
          <div className="p-3.5 rounded-2xl bg-[#E0F7F4] border border-[#A8DADC]/70 text-xs space-y-1">
            <div className="flex justify-between">
              <span className="text-[#3A6B74]">Pelanggan / Meja</span>
              <span className="font-bold text-[#0F4C5C]">
                {order.customerName} ({order.tableName || 'Takeaway'})
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#3A6B74]">Nilai Tagihan</span>
              <span className="font-extrabold text-[#0F4C5C] tabular-nums">{formatIDR(order.grandTotal)}</span>
            </div>
            <div className="pt-1.5 text-[11px] text-[#187C81] flex items-center gap-1.5 font-semibold">
              <RotateCcw className="w-3.5 h-3.5 shrink-0" />
              <span>Stok resep BOM, poin member & kas shift akan dibalik otomatis + dicatat di Audit Trail.</span>
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-bold text-[#0F4C5C] block">Alasan Pembatalan (Wajib)</label>
            <div className="flex flex-wrap gap-1.5">
              {PRESET_REASONS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setReason(preset)}
                  className={`px-2.5 py-1 rounded-full text-[10px] font-bold border transition-all cursor-pointer ${
                    reason === preset
                      ? 'bg-[#187C81] text-white border-[#187C81]'
                      : 'bg-white text-[#0F4C5C] border-[#A8DADC] hover:bg-[#E0F7F4]'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
            <input
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Tulis alasan pembatalan..."
              className="w-full rounded-2xl border border-[#A8DADC] bg-white px-3.5 py-2 text-xs text-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#2A9D8F]"
            />
          </div>

          <div>
            <label className="text-xs font-bold text-[#0F4C5C] block mb-1.5">
              PIN Otorisasi Owner / Manager
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-[#187C81] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                required
                type="password"
                inputMode="numeric"
                maxLength={8}
                value={supervisorPin}
                onChange={(e) => setSupervisorPin(e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="PIN Owner (1111) atau Manager (2222)"
                className="w-full rounded-2xl border border-[#A8DADC] bg-white pl-10 pr-4 py-2.5 text-sm font-extrabold tracking-[0.2em] text-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#2A9D8F]"
              />
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-2xl bg-[#FEE2E2] text-[#991B1B] text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-full border border-[#A8DADC] bg-white text-[#0F4C5C] text-xs font-bold cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 py-2.5 rounded-full bg-[#B91C1C] text-white text-xs font-extrabold hover:bg-[#991B1B] disabled:opacity-60 cursor-pointer"
            >
              {submitting ? 'Memverifikasi PIN...' : 'Konfirmasi VOID Transaksi'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
