import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Armchair, Users, Clock, Receipt, PlusCircle } from 'lucide-react';
import { db } from '../db/dexie';
import { useAppStore } from '../store/useAppStore';
import { formatIDR, minutesSince } from '../lib/format';
import type { DiningTable, Order } from '../types/pos';

export const TablesPage: React.FC = () => {
  const navigate = useNavigate();
  const activeOutletId = useAppStore((s) => s.activeOutletId);
  const setOrderContext = useAppStore((s) => s.setOrderContext);

  const outlet = useLiveQuery(
    () => (activeOutletId ? db.outlets.get(activeOutletId) : undefined),
    [activeOutletId]
  );
  const tables =
    useLiveQuery(
      () => (activeOutletId ? db.diningTables.where('outletId').equals(activeOutletId).toArray() : []),
      [activeOutletId]
    ) ?? [];
  const openOrders =
    useLiveQuery(
      () => (activeOutletId ? db.orders.where({ outletId: activeOutletId, status: 'open' }).toArray() : []),
      [activeOutletId]
    ) ?? [];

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
          <h2 className="text-xl font-extrabold text-[#2B1D14]">Meja & Open Bill</h2>
          <p className="text-xs text-[#6F5B4E]">
            Klik meja kosong untuk input order pelayan, atau klik meja terisi untuk tambah item / bayar Open Bill.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs font-bold">
          <span className="px-3 py-1.5 rounded-full bg-[#FCECE3] text-[#BA4E1B]">
            Terisi: {occupiedCount}
          </span>
          <span className="px-3 py-1.5 rounded-full bg-[#E8F5ED] text-[#2F7D4E]">
            Kosong: {tables.length - occupiedCount}
          </span>
        </div>
      </div>

      {outlet?.operationMode === 'cafe' && (
        <div className="p-3.5 rounded-2xl bg-[#FAF6F0] border border-[#E5DBCC] text-xs text-[#6F5B4E]">
          Cabang ini sedang dalam <strong>Mode Cafe (Bayar di Depan)</strong>. Anda tetap dapat memilih nomor meja untuk pengiriman pesanan ke pelanggan atau beralih ke Mode Resto di menu Pengaturan.
        </div>
      )}

      {/* Zones */}
      {zones.map((zone) => {
        const zoneTables = tables.filter((t) => t.zone === zone);
        return (
          <div key={zone} className="space-y-3">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#6F5B4E]">
              Area {zone}
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
              {zoneTables.map((table) => {
                const openOrder = orderByTable.get(table.id);
                const isOccupied = Boolean(openOrder);
                return (
                  <button
                    key={table.id}
                    onClick={() => handleSelectTable(table)}
                    className={`text-left p-4 rounded-2xl border-2 transition-all cursor-pointer flex flex-col justify-between min-h-[146px] ${
                      isOccupied
                        ? 'bg-[#FFFDF9] border-[#D9632B] shadow-md hover:shadow-lg'
                        : 'bg-[#FFFDF9] border-[#E5DBCC] hover:border-[#2B1D14]/40'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-extrabold text-base text-[#2B1D14]">{table.name}</div>
                        <div className="text-[11px] text-[#6F5B4E] flex items-center gap-1 mt-0.5">
                          <Users className="w-3 h-3" />
                          {table.capacity} kursi
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          isOccupied
                            ? 'bg-[#D9632B] text-white'
                            : 'bg-[#E8F5ED] text-[#2F7D4E]'
                        }`}
                      >
                        {isOccupied ? 'Open Bill' : 'Kosong'}
                      </span>
                    </div>

                    {openOrder ? (
                      <div className="mt-3 pt-2.5 border-t border-[#EDE5D8] space-y-1">
                        <div className="flex items-center justify-between text-[11px] text-[#6F5B4E]">
                          <span className="flex items-center gap-1">
                            <Receipt className="w-3 h-3 text-[#D9632B]" />
                            {openOrder.items.reduce((s, i) => s + i.qty, 0)} item
                          </span>
                          <span className="flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            {minutesSince(openOrder.createdAt)}m
                          </span>
                        </div>
                        <div className="font-extrabold text-sm text-[#D9632B] tabular-nums">
                          {formatIDR(openOrder.grandTotal)}
                        </div>
                      </div>
                    ) : (
                      <div className="mt-3 pt-2.5 border-t border-[#EDE5D8] flex items-center gap-1.5 text-xs font-bold text-[#6F5B4E]">
                        <PlusCircle className="w-3.5 h-3.5 text-[#2F7D4E]" />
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

      {/* Open Takeaway Bills (if any) */}
      {openOrders.filter((o) => !o.tableId).length > 0 && (
        <div className="space-y-3 pt-2">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#6F5B4E]">
            Open Bill Takeaway
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {openOrders
              .filter((o) => !o.tableId)
              .map((o) => (
                <button
                  key={o.id}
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
                  className="p-4 rounded-2xl bg-[#FFFDF9] border-2 border-[#D9632B] text-left flex items-center justify-between"
                >
                  <div>
                    <div className="font-bold text-sm">{o.customerName}</div>
                    <div className="text-[11px] text-[#6F5B4E] font-mono">{o.invoiceNumber}</div>
                  </div>
                  <div className="font-extrabold text-sm text-[#D9632B] tabular-nums">
                    {formatIDR(o.grandTotal)}
                  </div>
                </button>
              ))}
          </div>
        </div>
      )}

      {tables.length === 0 && (
        <div className="p-10 text-center bg-[#FFFDF9] rounded-2xl border border-[#E5DBCC]">
          <Armchair className="w-8 h-8 mx-auto text-[#6F5B4E] mb-2" />
          <div className="text-sm font-bold">Belum ada meja di cabang ini</div>
        </div>
      )}
    </div>
  );
};
