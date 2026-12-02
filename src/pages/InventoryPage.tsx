import React, { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Package,
  AlertTriangle,
  Plus,
  BookOpen,
  History,
  ArrowUpCircle,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { db } from '../db/dexie';
import { useAppStore, useIsEffectivelyOnline } from '../store/useAppStore';
import { formatDateTime, formatIDR, formatNumber, generateId } from '../lib/format';
import { recordManualStockAdjustment } from '../services/posService';
import type { Ingredient, IngredientUnit } from '../types/pos';

export const InventoryPage: React.FC = () => {
  const activeOutletId = useAppStore((s) => s.activeOutletId);
  const isOnline = useIsEffectivelyOnline();
  const [tab, setTab] = useState<'stock' | 'recipes' | 'ledger'>('stock');

  const outlet = useLiveQuery(
    () => (activeOutletId ? db.outlets.get(activeOutletId) : undefined),
    [activeOutletId]
  );
  const ingredients =
    useLiveQuery(
      () => (activeOutletId ? db.ingredients.where('outletId').equals(activeOutletId).toArray() : []),
      [activeOutletId]
    ) ?? [];
  const menuItems =
    useLiveQuery(
      () => (activeOutletId ? db.menuItems.where('outletId').equals(activeOutletId).toArray() : []),
      [activeOutletId]
    ) ?? [];
  const recipes =
    useLiveQuery(
      () => (activeOutletId ? db.recipes.where('outletId').equals(activeOutletId).toArray() : []),
      [activeOutletId]
    ) ?? [];
  const movements =
    useLiveQuery(
      () =>
        activeOutletId
          ? db.stockMovements.where('outletId').equals(activeOutletId).reverse().sortBy('createdAt')
          : [],
      [activeOutletId]
    ) ?? [];

  // Modals / Forms
  const [adjustingIng, setAdjustingIng] = useState<{ ing: Ingredient; mode: 'restock' | 'opname' } | null>(null);
  const [adjustQty, setAdjustQty] = useState('');
  const [adjustNote, setAdjustNote] = useState('');

  const [showAddIng, setShowAddIng] = useState(false);
  const [newIngName, setNewIngName] = useState('');
  const [newIngUnit, setNewIngUnit] = useState<IngredientUnit>('gr');
  const [newIngStock, setNewIngStock] = useState('1000');
  const [newIngAlert, setNewIngAlert] = useState('300');
  const [newIngCost, setNewIngCost] = useState('50');

  const [recipeMenuId, setRecipeMenuId] = useState('');
  const [recipeIngId, setRecipeIngId] = useState('');
  const [recipeQty, setRecipeQty] = useState('15');

  const lowStockItems = ingredients.filter((i) => i.currentStock <= i.minStockAlert);

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustingIng || !outlet) return;
    const num = Number(adjustQty);
    if (!Number.isFinite(num)) return;

    const qtyDelta =
      adjustingIng.mode === 'restock'
        ? Math.abs(num)
        : num - adjustingIng.ing.currentStock;

    await recordManualStockAdjustment({
      tenantId: outlet.tenantId,
      outletId: outlet.id,
      ingredientId: adjustingIng.ing.id,
      type: adjustingIng.mode,
      qtyDelta,
      note: adjustNote.trim() || (adjustingIng.mode === 'restock' ? 'Restock bahan baku' : 'Stok opname fisik'),
      isEffectivelyOnline: isOnline,
    });
    setAdjustingIng(null);
    setAdjustQty('');
    setAdjustNote('');
  };

  const handleAddIngredient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newIngName.trim() || !outlet) return;
    await db.ingredients.put({
      id: generateId(),
      tenantId: outlet.tenantId,
      outletId: outlet.id,
      name: newIngName.trim(),
      unit: newIngUnit,
      currentStock: Number(newIngStock) || 0,
      minStockAlert: Number(newIngAlert) || 0,
      costPerUnit: Number(newIngCost) || 0,
      updatedAt: new Date().toISOString(),
    });
    setNewIngName('');
    setShowAddIng(false);
  };

  const handleAddRecipeRow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!outlet) return;
    const mId = recipeMenuId || menuItems[0]?.id;
    const iId = recipeIngId || ingredients[0]?.id;
    if (!mId || !iId) return;
    await db.recipes.put({
      id: generateId(),
      tenantId: outlet.tenantId,
      outletId: outlet.id,
      menuItemId: mId,
      ingredientId: iId,
      qtyPerServing: Math.max(0.1, Number(recipeQty) || 1),
    });
    setRecipeQty('15');
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-[#2B1D14]">Inventori Bahan & Resep (HPP)</h2>
          <p className="text-xs text-[#6F5B4E]">
            Setiap order otomatis memotong stok bahan baku berbasis resep secara idempotent + menghitung HPP & margin kotor.
          </p>
        </div>

        <button
          onClick={() => setShowAddIng((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2B1D14] text-white text-xs font-bold hover:bg-[#3E2B1E] self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          Tambah Bahan Baku
        </button>
      </div>

      {/* Low Stock Banner */}
      {lowStockItems.length > 0 && (
        <div className="p-3.5 rounded-2xl bg-[#FDECEB] border border-[#C23B2B]/30 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 text-xs text-[#C23B2B]">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              <strong>{lowStockItems.length} bahan baku menipis:</strong>{' '}
              {lowStockItems.map((i) => `${i.name} (${formatNumber(i.currentStock)} ${i.unit})`).join(', ')}
            </span>
          </div>
        </div>
      )}

      {/* Add Ingredient Inline Form */}
      {showAddIng && (
        <form
          onSubmit={handleAddIngredient}
          className="p-4 rounded-2xl bg-[#FFFDF9] border border-[#E5DBCC] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3"
        >
          <input
            required
            value={newIngName}
            onChange={(e) => setNewIngName(e.target.value)}
            placeholder="Nama bahan (mis. Sirup Vanilla)"
            className="lg:col-span-2 rounded-xl border border-[#E5DBCC] bg-[#FAF6F0] px-3 py-2 text-xs font-semibold"
          />
          <select
            value={newIngUnit}
            onChange={(e) => setNewIngUnit(e.target.value as IngredientUnit)}
            className="rounded-xl border border-[#E5DBCC] bg-[#FAF6F0] px-3 py-2 text-xs font-semibold"
          >
            <option value="gr">Gram (gr)</option>
            <option value="ml">Mililiter (ml)</option>
            <option value="pcs">Pcs</option>
          </select>
          <input
            type="number"
            value={newIngStock}
            onChange={(e) => setNewIngStock(e.target.value)}
            placeholder="Stok awal"
            className="rounded-xl border border-[#E5DBCC] bg-[#FAF6F0] px-3 py-2 text-xs tabular-nums"
          />
          <input
            type="number"
            value={newIngCost}
            onChange={(e) => setNewIngCost(e.target.value)}
            placeholder="Harga/unit (Rp)"
            className="rounded-xl border border-[#E5DBCC] bg-[#FAF6F0] px-3 py-2 text-xs tabular-nums"
          />
          <button
            type="submit"
            className="rounded-xl bg-[#D9632B] text-white text-xs font-bold px-4 py-2 hover:bg-[#BA4E1B]"
          >
            Simpan Bahan
          </button>
        </form>
      )}

      {/* Tabs */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {[
          { id: 'stock', label: `Stok Bahan (${ingredients.length})`, icon: Package },
          { id: 'recipes', label: 'Resep & HPP Menu', icon: BookOpen },
          { id: 'ledger', label: `Mutasi Ledger (${movements.length})`, icon: History },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id as typeof tab)}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold shrink-0 ${
                tab === t.id
                  ? 'bg-[#D9632B] text-white'
                  : 'bg-[#FFFDF9] border border-[#E5DBCC] text-[#5A4638] hover:bg-[#EDE5D8]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: RAW INGREDIENTS */}
      {tab === 'stock' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {ingredients.map((ing) => {
            const isLow = ing.currentStock <= ing.minStockAlert;
            const ratio = Math.min(100, Math.round((ing.currentStock / Math.max(1, ing.minStockAlert * 2.5)) * 100));
            return (
              <div
                key={ing.id}
                className={`p-4 rounded-2xl bg-[#FFFDF9] border-2 space-y-3 ${
                  isLow ? 'border-[#C23B2B]/60' : 'border-[#E5DBCC]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-extrabold text-sm text-[#2B1D14]">{ing.name}</div>
                    <div className="text-[11px] text-[#6F5B4E] tabular-nums">
                      Modal: {formatIDR(ing.costPerUnit)} / {ing.unit}
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      isLow ? 'bg-[#FDECEB] text-[#C23B2B]' : 'bg-[#E8F5ED] text-[#2F7D4E]'
                    }`}
                  >
                    {isLow ? 'Stok Menipis' : 'Aman'}
                  </span>
                </div>

                <div>
                  <div className="flex items-baseline justify-between mb-1">
                    <span className="text-xl font-extrabold tabular-nums">
                      {formatNumber(ing.currentStock)}{' '}
                      <span className="text-xs font-semibold text-[#6F5B4E]">{ing.unit}</span>
                    </span>
                    <span className="text-[11px] text-[#6F5B4E] tabular-nums">
                      Batas alert: {formatNumber(ing.minStockAlert)} {ing.unit}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[#EDE5D8] overflow-hidden">
                    <div
                      className={`h-full rounded-full ${isLow ? 'bg-[#C23B2B]' : 'bg-[#2F7D4E]'}`}
                      style={{ width: `${ratio}%` }}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    onClick={() => {
                      setAdjustingIng({ ing, mode: 'restock' });
                      setAdjustQty('1000');
                    }}
                    className="inline-flex items-center justify-center gap-1 py-2 rounded-xl bg-[#E8F5ED] text-[#2F7D4E] text-xs font-bold hover:bg-[#D7EEDF]"
                  >
                    <ArrowUpCircle className="w-3.5 h-3.5" />
                    Restock
                  </button>
                  <button
                    onClick={() => {
                      setAdjustingIng({ ing, mode: 'opname' });
                      setAdjustQty(String(ing.currentStock));
                    }}
                    className="inline-flex items-center justify-center gap-1 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DBCC] text-[#2B1D14] text-xs font-bold hover:bg-[#EDE5D8]"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    Opname
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* TAB 2: RECIPES & HPP */}
      {tab === 'recipes' && (
        <div className="space-y-4">
          <form
            onSubmit={handleAddRecipeRow}
            className="p-4 rounded-2xl bg-[#FFFDF9] border border-[#E5DBCC] flex flex-wrap gap-2 items-center"
          >
            <span className="text-xs font-bold text-[#6F5B4E] mr-1">Tambah Komposisi Resep:</span>
            <select
              value={recipeMenuId || menuItems[0]?.id || ''}
              onChange={(e) => setRecipeMenuId(e.target.value)}
              className="rounded-xl border border-[#E5DBCC] bg-[#FAF6F0] px-3 py-2 text-xs font-semibold"
            >
              {menuItems.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <select
              value={recipeIngId || ingredients[0]?.id || ''}
              onChange={(e) => setRecipeIngId(e.target.value)}
              className="rounded-xl border border-[#E5DBCC] bg-[#FAF6F0] px-3 py-2 text-xs font-semibold"
            >
              {ingredients.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} ({i.unit})
                </option>
              ))}
            </select>
            <input
              type="number"
              step="0.5"
              value={recipeQty}
              onChange={(e) => setRecipeQty(e.target.value)}
              placeholder="Takaran"
              className="w-24 rounded-xl border border-[#E5DBCC] bg-[#FAF6F0] px-3 py-2 text-xs font-bold tabular-nums"
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-[#D9632B] text-white text-xs font-bold hover:bg-[#BA4E1B]"
            >
              + Tambah ke Resep
            </button>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {menuItems.map((menu) => {
              const rows = recipes.filter((r) => r.menuItemId === menu.id);
              const hpp = rows.reduce((sum, r) => {
                const ing = ingredients.find((i) => i.id === r.ingredientId);
                return sum + (ing ? r.qtyPerServing * ing.costPerUnit : 0);
              }, 0);
              const grossProfit = menu.price - hpp;
              const marginPct = menu.price > 0 ? Math.round((grossProfit / menu.price) * 100) : 0;

              return (
                <div
                  key={menu.id}
                  className="p-4 rounded-2xl bg-[#FFFDF9] border border-[#E5DBCC] space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-extrabold text-sm">{menu.name}</div>
                      <div className="text-xs text-[#6F5B4E] tabular-nums">
                        Harga Jual: <strong>{formatIDR(menu.price)}</strong> • HPP:{' '}
                        <strong className="text-[#BA4E1B]">{formatIDR(hpp)}</strong>
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-full bg-[#E8F5ED] text-[#2F7D4E] text-xs font-extrabold tabular-nums">
                      Margin {marginPct}%
                    </span>
                  </div>

                  {rows.length === 0 ? (
                    <div className="text-[11px] text-[#6F5B4E] italic">Belum ada komposisi bahan baku.</div>
                  ) : (
                    <div className="space-y-1.5">
                      {rows.map((r) => {
                        const ing = ingredients.find((i) => i.id === r.ingredientId);
                        if (!ing) return null;
                        return (
                          <div
                            key={r.id}
                            className="flex items-center justify-between px-3 py-1.5 rounded-xl bg-[#FAF6F0] text-xs"
                          >
                            <span>
                              <strong>{ing.name}</strong> — {formatNumber(r.qtyPerServing)} {ing.unit}
                            </span>
                            <div className="flex items-center gap-2">
                              <span className="text-[#6F5B4E] tabular-nums">
                                {formatIDR(r.qtyPerServing * ing.costPerUnit)}
                              </span>
                              <button
                                onClick={() => db.recipes.delete(r.id)}
                                className="text-[#C23B2B] hover:bg-[#FDECEB] p-1 rounded"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: LEDGER MOVEMENTS */}
      {tab === 'ledger' && (
        <div className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-2xl p-5 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#E5DBCC] text-[#6F5B4E]">
                <th className="py-2 pr-3">Waktu</th>
                <th className="py-2 px-3">Bahan</th>
                <th className="py-2 px-3">Tipe</th>
                <th className="py-2 px-3 text-right">Delta</th>
                <th className="py-2 pl-3">Keterangan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EDE5D8]">
              {movements.slice(0, 40).map((m) => (
                <tr key={m.id}>
                  <td className="py-2.5 pr-3 font-mono text-[11px] whitespace-nowrap">
                    {formatDateTime(m.createdAt)}
                  </td>
                  <td className="py-2.5 px-3 font-bold">{m.ingredientName}</td>
                  <td className="py-2.5 px-3">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                        m.type === 'restock'
                          ? 'bg-[#E8F5ED] text-[#2F7D4E]'
                          : m.type === 'sale_deduction'
                          ? 'bg-[#FCECE3] text-[#BA4E1B]'
                          : 'bg-[#EDE5D8] text-[#2B1D14]'
                      }`}
                    >
                      {m.type.replace('_', ' ')}
                    </span>
                  </td>
                  <td
                    className={`py-2.5 px-3 text-right font-extrabold tabular-nums ${
                      m.qtyDelta >= 0 ? 'text-[#2F7D4E]' : 'text-[#C23B2B]'
                    }`}
                  >
                    {m.qtyDelta >= 0 ? '+' : ''}
                    {formatNumber(m.qtyDelta)}
                  </td>
                  <td className="py-2.5 pl-3 text-[#6F5B4E]">{m.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Restock / Opname Modal */}
      {adjustingIng && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleAdjustSubmit}
            className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-2xl p-5 w-full max-w-md space-y-4 shadow-xl"
          >
            <h3 className="font-extrabold text-base">
              {adjustingIng.mode === 'restock' ? 'Restock Bahan Baku' : 'Stok Opname Fisik'} —{' '}
              {adjustingIng.ing.name}
            </h3>
            <div className="text-xs text-[#6F5B4E]">
              Stok tercatat saat ini:{' '}
              <strong>
                {formatNumber(adjustingIng.ing.currentStock)} {adjustingIng.ing.unit}
              </strong>
            </div>
            <div>
              <label className="text-xs font-bold text-[#6F5B4E] block mb-1">
                {adjustingIng.mode === 'restock'
                  ? `Jumlah Tambahan (${adjustingIng.ing.unit})`
                  : `Jumlah Stok Fisik Sebenarnya (${adjustingIng.ing.unit})`}
              </label>
              <input
                required
                type="number"
                step="any"
                value={adjustQty}
                onChange={(e) => setAdjustQty(e.target.value)}
                className="w-full rounded-xl border border-[#E5DBCC] bg-[#FAF6F0] px-3 py-2 text-sm font-bold tabular-nums"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-[#6F5B4E] block mb-1">Catatan</label>
              <input
                value={adjustNote}
                onChange={(e) => setAdjustNote(e.target.value)}
                placeholder="Mis. Pengiriman supplier pagi / hitung ulang akhir hari"
                className="w-full rounded-xl border border-[#E5DBCC] bg-[#FAF6F0] px-3 py-2 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAdjustingIng(null)}
                className="px-4 py-2 rounded-xl border border-[#E5DBCC] text-xs font-bold"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#D9632B] text-white text-xs font-bold hover:bg-[#BA4E1B]"
              >
                Simpan Mutasi
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
