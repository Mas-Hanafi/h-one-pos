import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Armchair, Users, Clock, Receipt, PlusCircle } from 'lucide-react';
import { db } from '../db/dexie';
import { useAppStore } from '../store/useAppStore';
import { formatIDR, minutesSince } from '../lib/format';
import { getOrderTotalItemQty } from '../services/posService';
import type { DiningTable, Order } from '../types/pos';

export const TablesPage: React.FC = () => {
  const navigate = useNavigate();
  const activeOutletId = useAppStore((s) => s.activeOutletId);
  const setOrderContext = useAppStore((s) => s.setOrderContext);

  const outlet = useLiveQuery(
    () => (activeOutletId ? db.outlets.get(activeOutletId) : undefined),
    [activeOutletId]
  );
  const rawTables =
    useLiveQuery(
      () => (activeOutletId ? db.diningTables.where('outletId').equals(activeOutletId).toArray() : []),
      [activeOutletId]
    ) ?? [];
  const openOrders =
    useLiveQuery(
      () => (activeOutletId ? db.orders.where({ outletId: activeOutletId, status: 'open' }).toArray() : []),
      [activeOutletId]
    ) ?? [];

  // Natural numeric sort so Meja 9 always precedes Meja 10
  const tables = [...rawTables].sort((a, b) =>
    a.name.localeCompare(b.name, 'id', { numeric: true, sensitivity: 'base' })
  );

  const orderByTable = new Map<string, Order>();
  for (const o of openOrders) {
    if (o.tableId) orderByTable.set(o.tableId, o);
  }

  const zones = Array.from(new Set(tables.map((t) => t.zone)));

  const handleSelectTable = (table: DiningTable) => {
    const existingOrder = orderByTable.get(table.id);
    if (existingOrder) {
      setOrderContext({
        editingOrderId: existingOrder.id,
        selectedTableId: table.id,
        selectedTableName: table.name,
        orderType: 'dine_in',
        customerName: existingOrder.customerName,
        selectedMemberId: existingOrder.memberId ?? null,
        selectedMemberName: existingOrder.memberName ?? null,
        cartItems: existingOrder.items,
      });
    } else {
      setOrderContext({
        editingOrderId: null,
        selectedTableId: table.id,
        selectedTableName: table.name,
        orderType: 'dine_in',
        customerName: `Tamu ${table.name}`,
        selectedMemberId: null,
        selectedMemberName: null,
        cartItems: [],
      });
    }
    navigate('/pos');
  };

  const occupiedCount = tables.filter((t) => orderByTable.has(t.id)).length;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-[#0F4C5C]">Meja & Open Bill</h2>
          <p className="text-xs text-[#3A6B74]">
            Klik meja kosong untuk input order pelayan, atau klik meja terisi untuk tambah item, Split Bill, atau bayar Open Bill.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs font-bold">
          <span className="px-3.5 py-1.5 rounded-full bg-[#187C81] text-[#F7FFFD]">
            Terisi: {occupiedCount}
          </span>
          <span className="px-3.5 py-1.5 rounded-full bg-[#E0F7F4] text-[#0F4C5C] border border-[#A8DADC]">
            Kosong: {tables.length - occupiedCount}
          </span>
        </div>
      </div>

      {outlet?.operationMode === 'cafe' && (
        <div className="p-4 rounded-3xl bg-[#E0F7F4]/70 border border-[#A8DADC] text-xs text-[#0F4C5C]">
          Cabang ini sedang dalam <strong>Mode Cafe (Bayar di Depan)</strong>. Anda tetap dapat memilih nomor meja untuk pengantaran pesanan atau beralih ke Mode Resto di menu Pengaturan.
        </div>
      )}

      {/* Zones */}
      {zones.map((zone) => {
        const zoneTables = tables.filter((t) => t.zone === zone);
        return (
          <div key={zone} className="space-y-3">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#3A6B74]">
              Area {zone}
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5">
              {zoneTables.map((table) => {
                const openOrder = orderByTable.get(table.id);
                const isOccupied = Boolean(openOrder);
                return (
                  <button
                    key={table.id}
                    type="button"
                    onClick={() => handleSelectTable(table)}
                    className={`text-left p-4 rounded-3xl border-2 transition-all cursor-pointer flex flex-col justify-between min-h-[150px] ${
                      isOccupied
                        ? 'bg-[#E0F7F4]/75 border-[#187C81] shadow-md hover:shadow-lg'
                        : 'bg-white border-[#A8DADC]/60 hover:border-[#2A9D8F]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-extrabold text-base text-[#0F4C5C]">{table.name}</div>
                        <div className="text-[11px] text-[#3A6B74] flex items-center gap-1 mt-0.5">
                          <Users className="w-3 h-3" />
                          {table.capacity} kursi
                        </div>
                      </div>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          isOccupied
                            ? 'bg-[#187C81] text-[#F7FFFD]'
                            : 'bg-[#E0F7F4] text-[#0F4C5C]'
                        }`}
                      >
                        {isOccupied ? 'Open Bill' : 'Kosong'}
                      </span>
                    </div>

                    {openOrder ? (
                      <div className="mt-3 pt-2.5 border-t border-[#A8DADC]/70 space-y-1">
                        <div className="flex items-center justify-between text-[11px] text-[#3A6B74]">
                          <span className="flex items-center gap-1">
                            <Receipt className="w-3 h-3 text-[#187C81]" />
                            {getOrderTotalItemQty(openOrder)} item
                          </span>
                          <span className="flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            {minutesSince(openOrder.createdAt)}m
                          </span>
                        </div>
                        <div className="font-extrabold text-sm text-[#0F4C5C] tabular-nums">
                          {formatIDR(openOrder.grandTotal)}
                        </div>
                      </div>
                    ) : (
                      <div className="mt-3 pt-2.5 border-t border-[#E0F7F4] flex items-center gap-1.5 text-xs font-bold text-[#3A6B74]">
                        <PlusCircle className="w-3.5 h-3.5 text-[#2A9D8F]" />
                        Buat Order Baru
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}

      {/* Open Takeaway Bills */}
      {openOrders.filter((o) => !o.tableId).length > 0 && (
        <div className="space-y-3 pt-2">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#3A6B74]">
            Open Bill Takeaway
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {openOrders
              .filter((o) => !o.tableId)
              .map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => {
                    setOrderContext({
                      editingOrderId: o.id,
                      selectedTableId: null,
                      selectedTableName: null,
                      orderType: 'takeaway',
                      customerName: o.customerName,
                      selectedMemberId: o.memberId ?? null,
                      selectedMemberName: o.memberName ?? null,
                      cartItems: o.items,
                    });
                    navigate('/pos');
                  }}
                  className="p-4 rounded-3xl bg-[#E0F7F4]/60 border-2 border-[#187C81] text-left flex items-center justify-between cursor-pointer"
                >
                  <div>
                    <div className="font-extrabold text-sm text-[#0F4C5C]">{o.customerName}</div>
                    <div className="text-[11px] text-[#3A6B74] font-mono">{o.invoiceNumber}</div>
                  </div>
                  <div className="font-extrabold text-sm text-[#187C81] tabular-nums">
                    {formatIDR(o.grandTotal)}
                  </div>
                </button>
              ))}
          </div>
        </div>
      )}

      {tables.length === 0 && (
        <div className="p-10 text-center bg-white rounded-3xl border border-[#A8DADC]/60">
          <Armchair className="w-8 h-8 mx-auto text-[#3A6B74] mb-2" />
          <div className="text-sm font-bold text-[#0F4C5C]">Belum ada meja di cabang ini</div>
        </div>
      )}
    </div>
  );
};
