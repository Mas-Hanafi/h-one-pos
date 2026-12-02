import React, { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ChefHat, Coffee, Clock, CheckCircle2, Flame, BellRing } from 'lucide-react';
import { db } from '../db/dexie';
import { useAppStore, useIsEffectivelyOnline } from '../store/useAppStore';
import { minutesSince } from '../lib/format';
import { updateKdsItemStatus } from '../services/posService';
import { playOrderChime } from '../lib/audio';
import { NeonRealtimeBadge } from '../components/NeonRealtimeBadge';
import type { KdsStatus, Order, OrderItem, StationType } from '../types/pos';

const NEXT_STATUS: Record<KdsStatus, KdsStatus> = {
  queued: 'preparing',
  preparing: 'ready',
  ready: 'served',
  served: 'served',
};

const STATUS_META: Record<KdsStatus, { label: string; badge: string; btnLabel: string }> = {
  queued: {
    label: 'Antre',
    badge: 'bg-[#FEF3C7] text-[#92400E]',
    btnLabel: 'Mulai Buat',
  },
  preparing: {
    label: 'Diproses',
    badge: 'bg-[#FCECE3] text-[#BA4E1B]',
    btnLabel: 'Tandai Siap',
  },
  ready: {
    label: 'Siap Saji',
    badge: 'bg-[#E8F5ED] text-[#2F7D4E]',
    btnLabel: 'Sudah Diantar',
  },
  served: {
    label: 'Selesai',
    badge: 'bg-[#EDE5D8] text-[#6F5B4E]',
    btnLabel: 'Selesai',
  },
};

export const KdsPage: React.FC = () => {
  const activeOutletId = useAppStore((s) => s.activeOutletId);
  const isOnline = useIsEffectivelyOnline();
  const [stationFilter, setStationFilter] = useState<'both' | 'kitchen' | 'bar'>('both');

  const orders =
    useLiveQuery(
      () => (activeOutletId ? db.orders.where('outletId').equals(activeOutletId).toArray() : []),
      [activeOutletId]
    ) ?? [];

  const getTicketsForStation = (station: StationType) => {
    const grouped: Array<{ order: Order; items: OrderItem[] }> = [];
    for (const order of orders) {
      if (order.status === 'void') continue;
      const stationItems = order.items.filter(
        (i) => i.station === station && i.kdsStatus !== 'served'
      );
      if (stationItems.length > 0) {
        grouped.push({ order, items: stationItems });
      }
    }
    return grouped.sort(
      (a, b) => new Date(a.order.createdAt).getTime() - new Date(b.order.createdAt).getTime()
    );
  };

  const kitchenTickets = getTicketsForStation('kitchen');
  const barTickets = getTicketsForStation('bar');

  const renderStationColumn = (
    title: string,
    station: StationType,
    tickets: Array<{ order: Order; items: OrderItem[] }>,
    Icon: React.FC<{ className?: string }>
  ) => (
    <div className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex items-center justify-between border-b border-[#EDE5D8] pb-3">
        <div className="flex items-center gap-2.5">
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center ${
              station === 'kitchen' ? 'bg-[#FCECE3] text-[#BA4E1B]' : 'bg-[#E8F5ED] text-[#2F7D4E]'
            }`}
          >
            <Icon className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-extrabold text-base text-[#2B1D14]">{title}</h3>
            <p className="text-[11px] text-[#6F5B4E]">
              {tickets.length} tiket aktif • routing otomatis
            </p>
          </div>
        </div>
        <span className="px-2.5 py-1 rounded-full bg-[#2B1D14] text-[#FFFDF9] text-xs font-extrabold tabular-nums">
          {tickets.reduce((sum, t) => sum + t.items.length, 0)} item
        </span>
      </div>

      {tickets.length === 0 ? (
        <div className="py-12 text-center text-[#6F5B4E]">
          <CheckCircle2 className="w-8 h-8 mx-auto text-[#2F7D4E] opacity-60 mb-2" />
          <div className="text-xs font-bold">Semua pesanan {title} sudah selesai!</div>
        </div>
      ) : (
        <div className="space-y-3">
          {tickets.map(({ order, items }) => (
            <div
              key={`${station}-${order.id}`}
              className="rounded-2xl border-2 border-[#E5DBCC] bg-[#FAF6F0] overflow-hidden"
            >
              {/* Ticket Header */}
              <div className="px-4 py-2.5 bg-[#F2EAE0] border-b border-[#E5DBCC] flex items-center justify-between gap-2">
                <div>
                  <span className="font-extrabold text-sm text-[#2B1D14]">
                    {order.tableName ? order.tableName.toUpperCase() : 'TAKEAWAY'}
                  </span>
                  <span className="text-xs text-[#6F5B4E] ml-2">• {order.customerName}</span>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#BA4E1B] bg-[#FCECE3] px-2 py-0.5 rounded-full tabular-nums">
                  <Clock className="w-3 h-3" />
                  {minutesSince(order.createdAt)} mnt
                </span>
              </div>

              {/* Ticket Items */}
              <div className="divide-y divide-[#E5DBCC]">
                {items.map((item) => {
                  const meta = STATUS_META[item.kdsStatus];
                  return (
                    <div
                      key={item.id}
                      className="px-4 py-3 flex items-center justify-between gap-3 bg-[#FFFDF9]"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-extrabold text-sm text-[#2B1D14]">
                            {item.nameSnapshot}
                            {item.qty > 1 && (
                              <span className="text-[#D9632B] ml-1">×{item.qty}</span>
                            )}
                          </span>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${meta.badge}`}>
                            {meta.label}
                          </span>
                        </div>
                        {(item.variantName || item.modifiers.length > 0) && (
                          <div className="text-[11px] text-[#6F5B4E] mt-0.5">
                            {[item.variantName, ...item.modifiers.map((m) => m.optionName)]
                              .filter(Boolean)
                              .join(' • ')}
                          </div>
                        )}
                        {item.notes && (
                          <div className="text-[11px] font-semibold text-[#C23B2B] mt-0.5">
                            Catatan: {item.notes}
                          </div>
                        )}
                      </div>

                      <button
                        onClick={() =>
                          void updateKdsItemStatus(
                            order.id,
                            item.id,
                            NEXT_STATUS[item.kdsStatus],
                            isOnline
                          )
                        }
                        className={`px-3 py-2 rounded-xl text-xs font-extrabold shrink-0 transition-all cursor-pointer ${
                          item.kdsStatus === 'queued'
                            ? 'bg-[#D9632B] text-white hover:bg-[#BA4E1B]'
                            : item.kdsStatus === 'preparing'
                            ? 'bg-[#2F7D4E] text-white hover:bg-[#23633D]'
                            : 'bg-[#2B1D14] text-white hover:bg-[#3F2C1F]'
                        }`}
                      >
                        {item.kdsStatus === 'preparing' && (
                          <Flame className="w-3.5 h-3.5 inline mr-1" />
                        )}
                        {meta.btnLabel}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-[#2B1D14]">Kitchen & Bar Display System (KDS)</h2>
          <p className="text-xs text-[#6F5B4E]">
            Order dari Pelayan & Kasir dipisah otomatis ke layar Dapur (makanan) dan Bar (minuman).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeOutletId && <NeonRealtimeBadge outletId={activeOutletId} />}
          <div className="inline-flex bg-[#FFFDF9] border border-[#E5DBCC] rounded-xl p-1">
            {(
              [
                { id: 'both', label: 'Split Dapur & Bar' },
                { id: 'kitchen', label: 'Dapur' },
                { id: 'bar', label: 'Bar' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                onClick={() => setStationFilter(opt.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                  stationFilter === opt.id
                    ? 'bg-[#2B1D14] text-white'
                    : 'text-[#5A4638] hover:bg-[#F3ECE1]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <button
            onClick={() => playOrderChime()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#FCECE3] text-[#BA4E1B] text-xs font-bold hover:bg-[#FADFD0]"
          >
            <BellRing className="w-3.5 h-3.5" />
            Tes Bell
          </button>
        </div>
      </div>

      <div
        className={`grid gap-5 ${
          stationFilter === 'both' ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1 max-w-3xl'
        }`}
      >
        {(stationFilter === 'both' || stationFilter === 'kitchen') &&
          renderStationColumn('Dapur', 'kitchen', kitchenTickets, ChefHat)}
        {(stationFilter === 'both' || stationFilter === 'bar') &&
          renderStationColumn('Bar', 'bar', barTickets, Coffee)}
      </div>
    </div>
  );
};
