import React, { useState } from 'react';
import { X, Plus, Minus } from 'lucide-react';
import { formatIDR } from '../lib/format';
import type { MenuItem, SelectedModifier } from '../types/pos';

interface ItemConfigModalProps {
  item: MenuItem;
  onClose: () => void;
  onConfirm: (config: {
    variantName?: string;
    variantPriceDelta: number;
    modifiers: SelectedModifier[];
    qty: number;
    notes: string;
  }) => void;
}

export const ItemConfigModal: React.FC<ItemConfigModalProps> = ({ item, onClose, onConfirm }) => {
  const [selectedVariantId, setSelectedVariantId] = useState<string>(item.variants[0]?.id ?? '');
  const [selectedMods, setSelectedMods] = useState<Record<string, string[]>>({});
  const [qty, setQty] = useState(1);
  const [notes, setNotes] = useState('');

  const activeVariant = item.variants.find((v) => v.id === selectedVariantId);
  const variantDelta = activeVariant?.priceDelta ?? 0;

  const toggleMod = (groupId: string, optionId: string, multiSelect: boolean) => {
    setSelectedMods((prev) => {
      const current = prev[groupId] ?? [];
      if (multiSelect) {
        const exists = current.includes(optionId);
        return {
          ...prev,
          [groupId]: exists ? current.filter((x) => x !== optionId) : [...current, optionId],
        };
      }
      return {
        ...prev,
        [groupId]: current.includes(optionId) ? [] : [optionId],
      };
    });
  };

  const resolvedModifiers: SelectedModifier[] = [];
  for (const group of item.modifierGroups) {
    const ids = selectedMods[group.id] ?? [];
    for (const optId of ids) {
      const opt = group.options.find((o) => o.id === optId);
      if (opt) {
        resolvedModifiers.push({
          groupName: group.name,
          optionName: opt.name,
          priceDelta: opt.priceDelta,
        });
      }
    }
  }

  const modsDelta = resolvedModifiers.reduce((sum, m) => sum + m.priceDelta, 0);
  const unitPrice = item.price + variantDelta + modsDelta;
  const lineTotal = unitPrice * qty;

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-end sm:items-center justify-center sm:p-4">
      <div className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-t-3xl sm:rounded-2xl w-full max-w-md max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5DBCC] flex items-start justify-between gap-3">
          <div>
            <h3 className="font-extrabold text-base text-[#2B1D14]">{item.name}</h3>
            <p className="text-xs text-[#6F5B4E] mt-0.5">{item.description}</p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-xl hover:bg-[#F3ECE1]">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Variants */}
          {item.variants.length > 0 && (
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-[#6F5B4E] mb-2">
                Pilih Varian
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {item.variants.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setSelectedVariantId(v.id)}
                    className={`p-2.5 rounded-xl border-2 text-left transition-all ${
                      selectedVariantId === v.id
                        ? 'border-[#D9632B] bg-[#FCECE3]'
                        : 'border-[#E5DBCC] bg-[#FAF6F0] hover:border-[#D9632B]/40'
                    }`}
                  >
                    <div className="text-xs font-bold">{v.name}</div>
                    <div className="text-[11px] text-[#6F5B4E] tabular-nums">
                      {v.priceDelta > 0 ? `+${formatIDR(v.priceDelta)}` : 'Standar'}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Modifiers */}
          {item.modifierGroups.map((group) => (
            <div key={group.id}>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold uppercase tracking-wider text-[#6F5B4E]">
                  {group.name}
                </span>
                <span className="text-[10px] text-[#6F5B4E]">
                  {group.multiSelect ? 'Bisa pilih lebih dari 1' : 'Pilih maks 1'}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {group.options.map((opt) => {
                  const active = (selectedMods[group.id] ?? []).includes(opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => toggleMod(group.id, opt.id, group.multiSelect)}
                      className={`px-3 py-2 rounded-xl border text-xs font-semibold transition-all ${
                        active
                          ? 'border-[#D9632B] bg-[#D9632B] text-white'
                          : 'border-[#E5DBCC] bg-[#FAF6F0] text-[#2B1D14] hover:bg-[#EDE5D8]'
                      }`}
                    >
                      {opt.name}
                      {opt.priceDelta > 0 && ` (+${formatIDR(opt.priceDelta)})`}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          {/* Notes */}
          <div>
            <label className="text-xs font-bold uppercase tracking-wider text-[#6F5B4E] block mb-1.5">
              Catatan Dapur / Bar (Opsional)
            </label>
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Contoh: Es sedikit, tanpa seledri..."
              className="w-full rounded-xl border border-[#E5DBCC] bg-[#FAF6F0] px-3 py-2.5 text-xs"
            />
          </div>
        </div>

        {/* Bottom CTA */}
        <div className="p-4 border-t border-[#E5DBCC] bg-[#FAF6F0] flex items-center gap-3">
          <div className="flex items-center gap-2 bg-[#FFFDF9] border border-[#E5DBCC] rounded-xl p-1">
            <button
              type="button"
              onClick={() => setQty((q) => Math.max(1, q - 1))}
              className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-[#F3ECE1]"
            >
              <Minus className="w-4 h-4" />
            </button>
            <span className="w-7 text-center font-extrabold text-sm tabular-nums">{qty}</span>
            <button
              type="button"
              onClick={() => setQty((q) => q + 1)}
              className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-[#F3ECE1]"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={() =>
              onConfirm({
                variantName: activeVariant?.name,
                variantPriceDelta: variantDelta,
                modifiers: resolvedModifiers,
                qty,
                notes: notes.trim(),
              })
            }
            className="flex-1 py-3 rounded-xl bg-[#D9632B] text-white text-sm font-extrabold hover:bg-[#BA4E1B] shadow-sm tabular-nums"
          >
            Tambah • {formatIDR(lineTotal)}
          </button>
        </div>
      </div>
    </div>
  );
};
