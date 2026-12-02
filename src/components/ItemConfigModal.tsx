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
    <div className="fixed inset-0 z-50 bg-[#0F4C5C]/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center sm:p-4">
      <div className="bg-[#F7FFFD] border border-[#A8DADC] rounded-t-[28px] sm:rounded-[28px] w-full max-w-md max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#A8DADC]/50 bg-[#E0F7F4]/60 flex items-start justify-between gap-3">
          <div>
            <h3 className="font-extrabold text-base text-[#0F4C5C]">{item.name}</h3>
            <p className="text-xs text-[#3A6B74] mt-0.5">{item.description}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup konfigurasi menu"
            className="p-1.5 rounded-full hover:bg-[#E0F7F4] text-[#0F4C5C] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Variants */}
          {item.variants.length > 0 && (
            <div>
              <div className="text-xs font-extrabold uppercase tracking-wider text-[#3A6B74] mb-2">
                Pilih Varian
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {item.variants.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setSelectedVariantId(v.id)}
                    className={`p-3 rounded-2xl border-2 text-left transition-all cursor-pointer ${
                      selectedVariantId === v.id
                        ? 'border-[#187C81] bg-[#E0F7F4]'
                        : 'border-[#A8DADC]/50 bg-white hover:border-[#2A9D8F]'
                    }`}
                  >
                    <div className="text-xs font-extrabold text-[#0F4C5C]">{v.name}</div>
                    <div className="text-[11px] text-[#3A6B74] tabular-nums">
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
                <span className="text-xs font-extrabold uppercase tracking-wider text-[#3A6B74]">
                  {group.name}
                </span>
                <span className="text-[10px] text-[#3A6B74]">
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
                      className={`px-3.5 py-2 rounded-full border text-xs font-bold transition-all cursor-pointer ${
                        active
                          ? 'border-[#187C81] bg-[#187C81] text-[#F7FFFD]'
                          : 'border-[#A8DADC] bg-white text-[#0F4C5C] hover:bg-[#E0F7F4]'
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
            <label className="text-xs font-extrabold uppercase tracking-wider text-[#3A6B74] block mb-1.5">
              Catatan Dapur / Bar (Opsional)
            </label>
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Contoh: Es sedikit, tanpa seledri..."
              className="w-full rounded-2xl border border-[#A8DADC] bg-white px-3.5 py-2.5 text-xs text-[#0F4C5C]"
            />
          </div>
        </div>

        {/* Bottom CTA */}
        <div className="p-4 border-t border-[#A8DADC]/50 bg-[#E0F7F4]/50 flex items-center gap-3">
          <div className="flex items-center gap-2 bg-white border border-[#A8DADC] rounded-full p-1">
            <button
              type="button"
              onClick={() => setQty((q) => Math.max(1, q - 1))}
              aria-label="Kurangi jumlah"
              className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-[#E0F7F4] text-[#0F4C5C] cursor-pointer"
            >
              <Minus className="w-4 h-4" />
            </button>
            <span className="w-7 text-center font-extrabold text-sm tabular-nums text-[#0F4C5C]">{qty}</span>
            <button
              type="button"
              onClick={() => setQty((q) => q + 1)}
              aria-label="Tambah jumlah"
              className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-[#E0F7F4] text-[#0F4C5C] cursor-pointer"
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
            className="flex-1 py-3 rounded-full bg-[#187C81] text-[#F7FFFD] text-sm font-extrabold hover:bg-[#0F4C5C] shadow-sm tabular-nums cursor-pointer transition-colors"
          >
            Tambah • {formatIDR(lineTotal)}
          </button>
        </div>
      </div>
    </div>
  );
};
