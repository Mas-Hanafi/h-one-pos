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
    badge: 'bg-[#E0F7F4] text-[#187C81]',
    btnLabel: 'Tandai Siap',
  },
  ready: {
    label: 'Siap Saji',
    badge: 'bg-[#2A9D8F]/20 text-[#0F4C5C]',
    btnLabel: 'Sudah Diantar',
  },
  served: {
    label: 'Selesai',
    badge: 'bg-[#E0F7F4] text-[#3A6B74]',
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
    <div className="bg-white border border-[#A8DADC]/70 rounded-[28px] p-4 sm:p-5 space-y-4 shadow-xs">
      <div className="flex items-center justify-between border-b border-[#E0F7F4] pb-3.5">
        <div className="flex items-center gap-3">
          <div
            className={`w-10 h-10 rounded-2xl flex items-center justify-center ${
              station === 'kitchen' ? 'bg-[#0F4C5C] text-[#A8DADC]' : 'bg-[#E0F7F4] text-[#187C81]'
            }`}
          >
            <Icon className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-extrabold text-base text-[#0F4C5C]">{title}</h3>
            <p className="text-[11px] text-[#3A6B74]">
              {tickets.length} tiket aktif • routing otomatis
            </p>
          </div>
        </div>
        <span className="px-3 py-1 rounded-full bg-[#0F4C5C] text-[#F7FFFD] text-xs font-extrabold tabular-nums">
          {tickets.reduce((sum, t) => sum + t.items.reduce((s, i) => s + i.qty, 0), 0)} porsi
        </span>
      </div>

      {tickets.length === 0 ? (
        <div className="py-12 text-center text-[#3A6B74]">
          <CheckCircle2 className="w-8 h-8 mx-auto text-[#2A9D8F] opacity-70 mb-2" />
          <div className="text-xs font-bold">Semua pesanan {title} sudah selesai!</div>
        </div>
      ) : (
        <div className="space-y-3">
          {tickets.map(({ order, items }) => (
            <div
              key={`${station}-${order.id}`}
              className="rounded-3xl border border-[#A8DADC] bg-[#F7FFFD] overflow-hidden"
            >
              {/* Ticket Header */}
              <div className="px-4 py-2.5 bg-[#E0F7F4] border-b border-[#A8DADC]/60 flex items-center justify-between gap-2">
                <div>
                  <span className="font-extrabold text-sm text-[#0F4C5C]">
                    {order.tableName ? order.tableName.toUpperCase() : 'TAKEAWAY'}
                  </span>
                  <span className="text-xs text-[#3A6B74] ml-2">• {order.customerName}</span>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0F4C5C] bg-white px-2.5 py-0.5 rounded-full tabular-nums border border-[#A8DADC]/70">
                  <Clock className="w-3 h-3 text-[#187C81]" />
                  {minutesSince(order.createdAt)} mnt
                </span>
              </div>

              {/* Ticket Items */}
              <div className="divide-y divide-[#E0F7F4]">
                {items.map((item) => {
                  const meta = STATUS_META[item.kdsStatus];
                  return (
                    <div
                      key={item.id}
                      className="px-4 py-3 flex items-center justify-between gap-3 bg-white"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-extrabold text-sm text-[#0F4C5C]">
                            {item.nameSnapshot}
                            {item.qty > 1 && (
                              <span className="text-[#187C81] ml-1">×{item.qty}</span>
                            )}
                          </span>
                          <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full ${meta.badge}`}>
                            {meta.label}
                          </span>
                        </div>
                        {(item.variantName || item.modifiers.length > 0) && (
                          <div className="text-[11px] text-[#3A6B74] mt-0.5">
                            {[item.variantName, ...item.modifiers.map((m) => m.optionName)]
                              .filter(Boolean)
                              .join(' • ')}
                          </div>
                        )}
                        {item.notes && (
                          <div className="text-[11px] font-bold text-[#B91C1C] mt-0.5">
                            Catatan: {item.notes}
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          void updateKdsItemStatus(
                            order.id,
                            item.id,
                            NEXT_STATUS[item.kdsStatus],
                            isOnline
                          )
                        }
                        className={`px-3.5 py-2 rounded-full text-xs font-extrabold shrink-0 transition-all cursor-pointer ${
                          item.kdsStatus === 'queued'
                            ? 'bg-[#187C81] text-[#F7FFFD] hover:bg-[#0F4C5C]'
                            : item.kdsStatus === 'preparing'
                            ? 'bg-[#2A9D8F] text-[#F7FFFD] hover:bg-[#187C81]'
                            : 'bg-[#0F4C5C] text-[#F7FFFD] hover:bg-[#187C81]'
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
          <h2 className="text-xl font-extrabold text-[#0F4C5C]">Kitchen & Bar Display System (KDS)</h2>
          <p className="text-xs text-[#3A6B74]">
            Order dari Kasir & Pelayan dipisah otomatis ke layar Dapur (makanan) dan Bar (minuman).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeOutletId && <NeonRealtimeBadge outletId={activeOutletId} />}
          <div className="inline-flex bg-white border border-[#A8DADC] rounded-full p-1">
            {(
              [
                { id: 'both', label: 'Split Dapur & Bar' },
                { id: 'kitchen', label: 'Dapur' },
                { id: 'bar', label: 'Bar' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStationFilter(opt.id)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-colors cursor-pointer ${
                  stationFilter === opt.id
                    ? 'bg-[#0F4C5C] text-[#F7FFFD]'
                    : 'text-[#3A6B74] hover:bg-[#E0F7F4]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => playOrderChime()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#E0F7F4] border border-[#A8DADC] text-[#0F4C5C] text-xs font-bold hover:bg-[#C9EFEA] cursor-pointer"
          >
            <BellRing className="w-3.5 h-3.5 text-[#187C81]" />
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
