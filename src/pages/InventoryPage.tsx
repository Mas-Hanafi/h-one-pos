import React, { useMemo, useState } from 'react';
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
import { scheduleCloudWorkspaceSync } from '../services/syncEngine';
import type { Ingredient, IngredientUnit, StockMovementType } from '../types/pos';

const MOVEMENT_TYPE_LABELS: Record<StockMovementType, { label: string; style: string }> = {
  restock: { label: 'Restock', style: 'bg-[#E0F7F4] text-[#0F4C5C]' },
  sale_deduction: { label: 'Potong Resep', style: 'bg-[#A8DADC]/45 text-[#0F4C5C]' },
  opname: { label: 'Stok Opname', style: 'bg-[#FEF3C7] text-[#92400E]' },
  waste: { label: 'Waste / Susut', style: 'bg-[#FEE2E2] text-[#991B1B]' },
  void_reversal: { label: 'Reversal VOID', style: 'bg-[#2A9D8F]/20 text-[#0F4C5C]' },
};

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

  const ingredientUnitMap = useMemo(
    () => new Map(ingredients.map((i) => [i.id, i.unit])),
    [ingredients]
  );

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
    scheduleCloudWorkspaceSync();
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
    scheduleCloudWorkspaceSync();
    setRecipeQty('15');
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-[#0F4C5C]">Inventori Bahan & Resep (HPP)</h2>
          <p className="text-xs text-[#3A6B74]">
            Setiap order otomatis memotong stok bahan baku berbasis resep secara idempotent + mengembalikan stok saat VOID.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowAddIng((v) => !v)}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-[#0F4C5C] text-[#F7FFFD] text-xs font-bold hover:bg-[#187C81] self-start sm:self-auto cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Tambah Bahan Baku
        </button>
      </div>

      {/* Low Stock Banner */}
      {lowStockItems.length > 0 && (
        <div className="p-4 rounded-3xl bg-[#FEE2E2] border border-[#DC2626]/30 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 text-xs text-[#991B1B]">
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
          className="p-4 rounded-3xl bg-white border border-[#A8DADC] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3"
        >
          <input
            required
            value={newIngName}
            onChange={(e) => setNewIngName(e.target.value)}
            placeholder="Nama bahan (mis. Sirup Vanilla)"
            className="lg:col-span-2 rounded-2xl border border-[#A8DADC] bg-[#F7FFFD] px-3.5 py-2 text-xs font-semibold text-[#0F4C5C]"
          />
          <select
            value={newIngUnit}
            onChange={(e) => setNewIngUnit(e.target.value as IngredientUnit)}
            className="rounded-2xl border border-[#A8DADC] bg-[#F7FFFD] px-3 py-2 text-xs font-semibold text-[#0F4C5C]"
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
            className="rounded-2xl border border-[#A8DADC] bg-[#F7FFFD] px-3 py-2 text-xs tabular-nums text-[#0F4C5C]"
          />
          <input
            type="number"
            value={newIngCost}
            onChange={(e) => setNewIngCost(e.target.value)}
            placeholder="Harga/unit (Rp)"
            className="rounded-2xl border border-[#A8DADC] bg-[#F7FFFD] px-3 py-2 text-xs tabular-nums text-[#0F4C5C]"
          />
          <button
            type="submit"
            className="rounded-full bg-[#187C81] text-[#F7FFFD] text-xs font-bold px-4 py-2 hover:bg-[#0F4C5C] cursor-pointer"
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
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold shrink-0 cursor-pointer transition-colors ${
                tab === t.id
                  ? 'bg-[#187C81] text-[#F7FFFD]'
                  : 'bg-white border border-[#A8DADC] text-[#0F4C5C] hover:bg-[#E0F7F4]'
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
                className={`p-5 rounded-3xl bg-white border-2 space-y-3 shadow-xs ${
                  isLow ? 'border-[#DC2626]/50' : 'border-[#A8DADC]/60'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-extrabold text-sm text-[#0F4C5C]">{ing.name}</div>
                    <div className="text-[11px] text-[#3A6B74] tabular-nums">
                      Modal: {formatIDR(ing.costPerUnit)} / {ing.unit}
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                      isLow ? 'bg-[#FEE2E2] text-[#991B1B]' : 'bg-[#E0F7F4] text-[#0F4C5C]'
                    }`}
                  >
                    {isLow ? 'Stok Menipis' : 'Aman'}
                  </span>
                </div>

                <div>
                  <div className="flex items-baseline justify-between mb-1.5">
                    <span className="text-xl font-extrabold tabular-nums text-[#0F4C5C]">
                      {formatNumber(ing.currentStock)}{' '}
                      <span className="text-xs font-semibold text-[#3A6B74]">{ing.unit}</span>
                    </span>
                    <span className="text-[11px] text-[#3A6B74] tabular-nums">
                      Alert: {formatNumber(ing.minStockAlert)} {ing.unit}
                    </span>
                  </div>
                  <div className="h-2.5 rounded-full bg-[#E0F7F4] overflow-hidden">
                    <div
                      className={`h-full rounded-full ${isLow ? 'bg-[#DC2626]' : 'bg-[#2A9D8F]'}`}
                      style={{ width: `${ratio}%` }}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setAdjustingIng({ ing, mode: 'restock' });
                      setAdjustQty('1000');
                    }}
                    className="inline-flex items-center justify-center gap-1 py-2 rounded-full bg-[#E0F7F4] text-[#0F4C5C] text-xs font-bold hover:bg-[#A8DADC]/60 cursor-pointer"
                  >
                    <ArrowUpCircle className="w-3.5 h-3.5 text-[#187C81]" />
                    Restock
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAdjustingIng({ ing, mode: 'opname' });
                      setAdjustQty(String(ing.currentStock));
                    }}
                    className="inline-flex items-center justify-center gap-1 py-2 rounded-full bg-white border border-[#A8DADC] text-[#0F4C5C] text-xs font-bold hover:bg-[#E0F7F4] cursor-pointer"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 text-[#187C81]" />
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
            className="p-4 rounded-3xl bg-white border border-[#A8DADC] flex flex-wrap gap-2 items-center"
          >
            <span className="text-xs font-bold text-[#3A6B74] mr-1">Tambah Komposisi Resep:</span>
            <select
              value={recipeMenuId || menuItems[0]?.id || ''}
              onChange={(e) => setRecipeMenuId(e.target.value)}
              className="rounded-2xl border border-[#A8DADC] bg-[#F7FFFD] px-3 py-2 text-xs font-semibold text-[#0F4C5C]"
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
              className="rounded-2xl border border-[#A8DADC] bg-[#F7FFFD] px-3 py-2 text-xs font-semibold text-[#0F4C5C]"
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
              className="w-24 rounded-2xl border border-[#A8DADC] bg-[#F7FFFD] px-3 py-2 text-xs font-bold tabular-nums text-[#0F4C5C]"
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-full bg-[#187C81] text-[#F7FFFD] text-xs font-bold hover:bg-[#0F4C5C] cursor-pointer"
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
                  className="p-5 rounded-3xl bg-white border border-[#A8DADC]/70 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-extrabold text-sm text-[#0F4C5C]">{menu.name}</div>
                      <div className="text-xs text-[#3A6B74] tabular-nums">
                        Harga Jual: <strong className="text-[#0F4C5C]">{formatIDR(menu.price)}</strong> • HPP:{' '}
                        <strong className="text-[#187C81]">{formatIDR(hpp)}</strong>
                      </div>
                    </div>
                    <span className="px-3 py-1 rounded-full bg-[#E0F7F4] text-[#0F4C5C] text-xs font-extrabold tabular-nums">
                      Margin {marginPct}%
                    </span>
                  </div>

                  {rows.length === 0 ? (
                    <div className="text-[11px] text-[#3A6B74] italic">Belum ada komposisi bahan baku.</div>
                  ) : (
                    <div className="space-y-1.5">
                      {rows.map((r) => {
                        const ing = ingredients.find((i) => i.id === r.ingredientId);
                        if (!ing) return null;
                        return (
                          <div
                            key={r.id}
                            className="flex items-center justify-between px-3.5 py-2 rounded-2xl bg-[#F7FFFD] border border-[#E0F7F4] text-xs"
                          >
                            <span className="text-[#0F4C5C]">
                              <strong>{ing.name}</strong> — {formatNumber(r.qtyPerServing)} {ing.unit}
                            </span>
                            <div className="flex items-center gap-2">
                              <span className="text-[#3A6B74] tabular-nums">
                                {formatIDR(r.qtyPerServing * ing.costPerUnit)}
                              </span>
                              <button
                                type="button"
                                aria-label={`Hapus bahan ${ing.name} dari resep`}
                                onClick={async () => {
                                  await db.recipes.delete(r.id);
                                  scheduleCloudWorkspaceSync();
                                }}
                                className="text-[#B91C1C] hover:bg-[#FEE2E2] p-1 rounded-full cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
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
        <div className="bg-white border border-[#A8DADC]/70 rounded-3xl p-5 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#A8DADC]/60 text-[#3A6B74]">
                <th className="py-2.5 pr-3">Waktu</th>
                <th className="py-2.5 px-3">Bahan</th>
                <th className="py-2.5 px-3">Jenis Mutasi</th>
                <th className="py-2.5 px-3 text-right">Perubahan</th>
                <th className="py-2.5 pl-3">Keterangan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E0F7F4]">
              {movements.slice(0, 50).map((m) => {
                const meta = MOVEMENT_TYPE_LABELS[m.type] ?? {
                  label: m.type,
                  style: 'bg-[#E0F7F4] text-[#0F4C5C]',
                };
                const unit = ingredientUnitMap.get(m.ingredientId) ?? '';
                return (
                  <tr key={m.id}>
                    <td className="py-2.5 pr-3 font-mono text-[11px] whitespace-nowrap text-[#3A6B74]">
                      {formatDateTime(m.createdAt)}
                    </td>
                    <td className="py-2.5 px-3 font-bold text-[#0F4C5C]">{m.ingredientName}</td>
                    <td className="py-2.5 px-3">
                      <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${meta.style}`}>
                        {meta.label}
                      </span>
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-extrabold tabular-nums whitespace-nowrap ${
                        m.qtyDelta >= 0 ? 'text-[#2A9D8F]' : 'text-[#B91C1C]'
                      }`}
                    >
                      {m.qtyDelta >= 0 ? '+' : ''}
                      {formatNumber(m.qtyDelta)} {unit}
                    </td>
                    <td className="py-2.5 pl-3 text-[#3A6B74]">{m.note}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Restock / Opname Modal */}
      {adjustingIng && (
        <div className="fixed inset-0 z-50 bg-[#0F4C5C]/50 backdrop-blur-[2px] flex items-center justify-center p-4">
          <form
            onSubmit={handleAdjustSubmit}
            className="bg-[#F7FFFD] border border-[#A8DADC] rounded-[28px] p-5 w-full max-w-md space-y-4 shadow-2xl"
          >
            <h3 className="font-extrabold text-base text-[#0F4C5C]">
              {adjustingIng.mode === 'restock' ? 'Restock Bahan Baku' : 'Stok Opname Fisik'} —{' '}
              {adjustingIng.ing.name}
            </h3>
            <div className="text-xs text-[#3A6B74]">
              Stok tercatat saat ini:{' '}
              <strong className="text-[#0F4C5C]">
                {formatNumber(adjustingIng.ing.currentStock)} {adjustingIng.ing.unit}
              </strong>
            </div>
            <div>
              <label className="text-xs font-bold text-[#0F4C5C] block mb-1">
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
                className="w-full rounded-2xl border border-[#A8DADC] bg-white px-3.5 py-2 text-sm font-bold tabular-nums text-[#0F4C5C]"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-[#0F4C5C] block mb-1">Catatan</label>
              <input
                value={adjustNote}
                onChange={(e) => setAdjustNote(e.target.value)}
                placeholder="Mis. Pengiriman supplier pagi / hitung ulang akhir hari"
                className="w-full rounded-2xl border border-[#A8DADC] bg-white px-3.5 py-2 text-xs text-[#0F4C5C]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAdjustingIng(null)}
                className="px-4 py-2 rounded-full border border-[#A8DADC] bg-white text-[#0F4C5C] text-xs font-bold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-full bg-[#187C81] text-[#F7FFFD] text-xs font-bold hover:bg-[#0F4C5C] cursor-pointer"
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
