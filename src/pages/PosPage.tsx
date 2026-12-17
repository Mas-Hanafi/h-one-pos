import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router-dom';
import {
  Search,
  ShoppingBag,
  Plus,
  Minus,
  Trash2,
  Armchair,
  Send,
  CreditCard,
  ChefHat,
  Coffee,
  X,
  Receipt,
  Split,
} from 'lucide-react';
import { db } from '../db/dexie';
import { useAppStore, useIsEffectivelyOnline } from '../store/useAppStore';
import { formatIDR, generateId } from '../lib/format';
import {
  calculateMenuItemCogs,
  checkoutOrder,
  computeOrderTotals,
  saveOpenBillOrder,
} from '../services/posService';
import { playOrderChime } from '../lib/audio';
import { ItemConfigModal } from '../components/ItemConfigModal';
import { CheckoutModal } from '../components/CheckoutModal';
import { ReceiptModal } from '../components/ReceiptModal';
import { SplitBillModal } from '../components/SplitBillModal';
import { VoidOrderModal } from '../components/VoidOrderModal';
import type { MenuItem, Order, OrderItem, SelectedModifier } from '../types/pos';

export const PosPage: React.FC = () => {
  const navigate = useNavigate();
  const authUser = useAppStore((s) => s.authUser);
  const activeOutletId = useAppStore((s) => s.activeOutletId);
  const activeRole = authUser?.role ?? 'cashier';
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const isOnline = useIsEffectivelyOnline();

  const editingOrderId = useAppStore((s) => s.editingOrderId);
  const selectedTableId = useAppStore((s) => s.selectedTableId);
  const selectedTableName = useAppStore((s) => s.selectedTableName);
  const orderType = useAppStore((s) => s.orderType);
  const customerName = useAppStore((s) => s.customerName);
  const selectedMemberId = useAppStore((s) => s.selectedMemberId);
  const selectedMemberName = useAppStore((s) => s.selectedMemberName);
  const cartItems = useAppStore((s) => s.cartItems);

  const setOrderContext = useAppStore((s) => s.setOrderContext);
  const addCartItem = useAppStore((s) => s.addCartItem);
  const updateCartItemQty = useAppStore((s) => s.updateCartItemQty);
  const removeCartItem = useAppStore((s) => s.removeCartItem);
  const clearCart = useAppStore((s) => s.clearCart);

  const [search, setSearch] = useState('');
  const [activeCategoryId, setActiveCategoryId] = useState<string>('all');
  const [configuringItem, setConfiguringItem] = useState<MenuItem | null>(null);
  const [showCheckout, setShowCheckout] = useState(false);
  const [showSplitBill, setShowSplitBill] = useState(false);
  const [voidTarget, setVoidTarget] = useState<Order | null>(null);
  const [completedOrder, setCompletedOrder] = useState<Order | null>(null);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const outlet = useLiveQuery(
    () => (activeOutletId ? db.outlets.get(activeOutletId) : undefined),
    [activeOutletId]
  );
  const categories =
    useLiveQuery(
      () => (activeOutletId ? db.categories.where('outletId').equals(activeOutletId).sortBy('sortOrder') : []),
      [activeOutletId]
    ) ?? [];
  const menuItems =
    useLiveQuery(
      () => (activeOutletId ? db.menuItems.where('outletId').equals(activeOutletId).toArray() : []),
      [activeOutletId]
    ) ?? [];
  const openOrders =
    useLiveQuery(
      () => (activeOutletId ? db.orders.where({ outletId: activeOutletId, status: 'open' }).toArray() : []),
      [activeOutletId]
    ) ?? [];

  const activeEditingOrder = useMemo(
    () => (editingOrderId ? openOrders.find((o) => o.id === editingOrderId) ?? null : null),
    [editingOrderId, openOrders]
  );

  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const filteredMenu = useMemo(() => {
    const q = search.trim().toLowerCase();
    return menuItems.filter((m) => {
      if (!m.isAvailable) return false;
      if (activeCategoryId !== 'all' && m.categoryId !== activeCategoryId) return false;
      if (q && !m.name.toLowerCase().includes(q) && !m.sku.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [menuItems, activeCategoryId, search]);

  const totals = useMemo(() => {
    if (!outlet) {
      return {
        subtotal: 0,
        netSales: 0,
        discountAmount: 0,
        pointsRedeemed: 0,
        pointsDiscountAmount: 0,
        serviceChargeAmount: 0,
        dppAmount: 0,
        taxAmount: 0,
        grandTotal: 0,
        totalCogs: 0,
      };
    }
    return computeOrderTotals({ items: cartItems, outlet });
  }, [cartItems, outlet]);

  const totalQty = cartItems.reduce((sum, i) => sum + i.qty, 0);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2800);
  };

  const commitItemToCart = async (
    menu: MenuItem,
    config: {
      variantName?: string;
      variantPriceDelta: number;
      modifiers: SelectedModifier[];
      qty: number;
      notes: string;
    }
  ) => {
    const cat = categoryMap.get(menu.categoryId);
    const unitCogs = await calculateMenuItemCogs(menu.id);
    const modsDelta = config.modifiers.reduce((s, m) => s + m.priceDelta, 0);
    const unitPrice = menu.price + config.variantPriceDelta + modsDelta;

    const orderItem: OrderItem = {
      id: generateId(),
      orderId: '',
      menuItemId: menu.id,
      nameSnapshot: menu.name,
      variantName: config.variantName,
      modifiers: config.modifiers,
      qty: config.qty,
      unitPrice,
      unitCogs,
      lineTotal: unitPrice * config.qty,
      station: cat?.station ?? 'kitchen',
      kdsStatus: 'queued',
      notes: config.notes || undefined,
      createdAt: new Date().toISOString(),
    };
    addCartItem(orderItem);
    setConfiguringItem(null);
  };

  const handleMenuCardClick = (item: MenuItem) => {
    if (item.variants.length > 0 || item.modifierGroups.length > 0) {
      setConfiguringItem(item);
    } else {
      void commitItemToCart(item, {
        variantPriceDelta: 0,
        modifiers: [],
        qty: 1,
        notes: '',
      });
    }
  };

  const handleSaveOpenBill = async () => {
    if (!outlet || cartItems.length === 0) return;
    const saved = await saveOpenBillOrder({
      outlet,
      existingOrderId: editingOrderId,
      tableId: orderType === 'dine_in' ? selectedTableId : null,
      tableName: orderType === 'dine_in' ? selectedTableName : null,
      customerName: customerName.trim() || (selectedTableName ? `Tamu ${selectedTableName}` : 'Tamu'),
      memberId: selectedMemberId,
      memberName: selectedMemberName,
      orderType,
      items: cartItems,
      createdByRole: activeRole,
      isEffectivelyOnline: isOnline,
    });
    if (soundEnabled) playOrderChime();
    clearCart();
    setMobileCartOpen(false);
    showToast(`Order ${saved.tableName || saved.invoiceNumber} dikirim ke Dapur & Bar!`);
  };

  if (!outlet) return null;

  const CartPanelContent = (
    <div className="flex flex-col h-full">
      {/* Cart Header */}
      <div className="p-4 border-b border-[#A8DADC]/50 space-y-2.5 bg-[#E0F7F4]/55">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShoppingBag className="w-4 h-4 text-[#187C81]" />
            <span className="font-extrabold text-sm text-[#0F4C5C]">
              {editingOrderId ? `Open Bill • ${selectedTableName || 'Takeaway'}` : 'Order Baru'}
            </span>
          </div>
          {cartItems.length > 0 && (
            <button
              type="button"
              onClick={clearCart}
              className="text-[11px] font-bold text-[#B91C1C] hover:underline cursor-pointer"
            >
              Kosongkan
            </button>
          )}
        </div>

        {/* Order Type Toggle */}
        <div className="grid grid-cols-2 gap-1.5 bg-white p-1 rounded-full border border-[#A8DADC]/70">
          <button
            type="button"
            onClick={() => setOrderContext({ orderType: 'dine_in' })}
            className={`py-1.5 rounded-full text-xs font-bold transition-colors cursor-pointer ${
              orderType === 'dine_in'
                ? 'bg-[#0F4C5C] text-[#F7FFFD]'
                : 'text-[#3A6B74] hover:bg-[#E0F7F4]'
            }`}
          >
            Dine-in
          </button>
          <button
            type="button"
            onClick={() => setOrderContext({ orderType: 'takeaway', selectedTableId: null, selectedTableName: null })}
            className={`py-1.5 rounded-full text-xs font-bold transition-colors cursor-pointer ${
              orderType === 'takeaway'
                ? 'bg-[#0F4C5C] text-[#F7FFFD]'
                : 'text-[#3A6B74] hover:bg-[#E0F7F4]'
            }`}
          >
            Takeaway
          </button>
        </div>

        <div className="flex gap-2">
          {orderType === 'dine_in' && (
            <button
              type="button"
              onClick={() => navigate('/tables')}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#187C81] text-[#F7FFFD] text-xs font-bold shrink-0 hover:bg-[#0F4C5C] cursor-pointer"
            >
              <Armchair className="w-3.5 h-3.5" />
              {selectedTableName || 'Pilih Meja'}
            </button>
          )}
          <input
            value={customerName}
            onChange={(e) => setOrderContext({ customerName: e.target.value })}
            placeholder="Nama pelanggan..."
            className="flex-1 min-w-0 rounded-full border border-[#A8DADC] bg-white px-3.5 py-1.5 text-xs text-[#0F4C5C]"
          />
        </div>
      </div>

      {/* Cart Items */}
      <div className="flex-1 overflow-y-auto p-4 space-y-2.5 bg-[#F7FFFD]/60">
        {cartItems.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-10 text-[#3A6B74]">
            <ShoppingBag className="w-9 h-9 opacity-30 mb-2" />
            <div className="text-xs font-extrabold text-[#0F4C5C]">Keranjang masih kosong</div>
            <div className="text-[11px] mt-0.5">Pilih menu di sebelah kiri untuk mulai input order</div>
          </div>
        ) : (
          cartItems.map((item) => (
            <div
              key={item.id}
              className="p-3.5 rounded-2xl bg-white border border-[#A8DADC]/60 space-y-1.5 shadow-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-extrabold text-[#0F4C5C] leading-snug">
                    {item.nameSnapshot}
                    {item.variantName && (
                      <span className="text-[#3A6B74] font-medium"> ({item.variantName})</span>
                    )}
                  </div>
                  {item.modifiers.length > 0 && (
                    <div className="text-[10px] text-[#3A6B74]">
                      + {item.modifiers.map((m) => m.optionName).join(', ')}
                    </div>
                  )}
                  {item.notes && (
                    <div className="text-[10px] italic text-[#187C81]">"{item.notes}"</div>
                  )}
                </div>
                <span className="text-xs font-extrabold tabular-nums shrink-0 text-[#0F4C5C]">
                  {formatIDR(item.lineTotal)}
                </span>
              </div>

              <div className="flex items-center justify-between pt-1">
                <span
                  className={`inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-0.5 rounded-full ${
                    item.station === 'bar'
                      ? 'bg-[#E0F7F4] text-[#187C81]'
                      : 'bg-[#0F4C5C]/10 text-[#0F4C5C]'
                  }`}
                >
                  {item.station === 'bar' ? <Coffee className="w-2.5 h-2.5" /> : <ChefHat className="w-2.5 h-2.5" />}
                  {item.station === 'bar' ? 'Bar' : 'Dapur'}
                </span>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label={`Kurangi ${item.nameSnapshot}`}
                    onClick={() => updateCartItemQty(item.id, -1)}
                    className="w-7 h-7 rounded-full bg-[#E0F7F4] text-[#0F4C5C] flex items-center justify-center hover:bg-[#A8DADC] cursor-pointer"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <span className="w-6 text-center text-xs font-extrabold tabular-nums text-[#0F4C5C]">
                    {item.qty}
                  </span>
                  <button
                    type="button"
                    aria-label={`Tambah ${item.nameSnapshot}`}
                    onClick={() => updateCartItemQty(item.id, 1)}
                    className="w-7 h-7 rounded-full bg-[#E0F7F4] text-[#0F4C5C] flex items-center justify-center hover:bg-[#A8DADC] cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Hapus ${item.nameSnapshot}`}
                    onClick={() => removeCartItem(item.id)}
                    className="w-7 h-7 rounded-full text-[#B91C1C] hover:bg-[#FEE2E2] flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Totals & Actions */}
      <div className="p-4 border-t border-[#A8DADC]/50 bg-white space-y-3">
        <div className="space-y-1 text-xs">
          <div className="flex justify-between text-[#3A6B74]">
            <span>Subtotal ({totalQty} item)</span>
            <span className="tabular-nums font-bold text-[#0F4C5C]">{formatIDR(totals.subtotal)}</span>
          </div>
          {totals.serviceChargeAmount > 0 && (
            <div className="flex justify-between text-[#3A6B74]">
              <span>Service Charge ({outlet.serviceChargeRate}%)</span>
              <span className="tabular-nums">{formatIDR(totals.serviceChargeAmount)}</span>
            </div>
          )}
          {totals.taxAmount > 0 && (
            <div className="flex justify-between text-[#3A6B74]">
              <span>PBJT ({outlet.taxRate}% • DPP {formatIDR(totals.dppAmount)})</span>
              <span className="tabular-nums">{formatIDR(totals.taxAmount)}</span>
            </div>
          )}
          <div className="flex justify-between text-base font-extrabold pt-2 border-t border-[#E0F7F4]">
            <span className="text-[#0F4C5C]">Total</span>
            <span className="text-[#187C81] tabular-nums">{formatIDR(totals.grandTotal)}</span>
          </div>
        </div>

        {activeEditingOrder && activeEditingOrder.items.length > 1 && (
          <button
            type="button"
            onClick={() => setShowSplitBill(true)}
            className="w-full py-2 rounded-full border border-[#2A9D8F] bg-[#E0F7F4]/70 text-[#0F4C5C] text-xs font-extrabold hover:bg-[#E0F7F4] inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Split className="w-3.5 h-3.5 text-[#187C81]" />
            Split Bill / Bagi Tagihan Meja
          </button>
        )}

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={cartItems.length === 0}
            onClick={handleSaveOpenBill}
            className="inline-flex items-center justify-center gap-1.5 py-3 px-3 rounded-full border-2 border-[#0F4C5C] bg-white text-[#0F4C5C] text-xs font-extrabold hover:bg-[#E0F7F4] disabled:opacity-40 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            {editingOrderId ? 'Update Bill' : 'Open Bill / KDS'}
          </button>
          <button
            type="button"
            disabled={cartItems.length === 0}
            onClick={() => setShowCheckout(true)}
            className="inline-flex items-center justify-center gap-1.5 py-3 px-3 rounded-full bg-[#187C81] text-[#F7FFFD] text-xs font-extrabold hover:bg-[#0F4C5C] shadow-sm disabled:opacity-40 cursor-pointer transition-colors"
          >
            <CreditCard className="w-3.5 h-3.5" />
            Bayar Sekarang
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex flex-col lg:flex-row gap-5 lg:h-[calc(100vh-110px)]">
      {/* Left Column: Menu Catalog */}
      <div className="flex-1 flex flex-col min-w-0 space-y-4">
        {toast && (
          <div className="px-4 py-3 rounded-full bg-[#0F4C5C] text-[#F7FFFD] text-xs font-bold flex items-center justify-between shadow-md">
            <span>{toast}</span>
            <button type="button" onClick={() => setToast(null)} aria-label="Tutup notifikasi" className="cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Active Open Bills Quick Bar */}
        {openOrders.length > 0 && (
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            <span className="text-[11px] font-bold text-[#3A6B74] shrink-0 flex items-center gap-1">
              <Receipt className="w-3.5 h-3.5 text-[#187C81]" />
              Open Bill Aktif:
            </span>
            {openOrders.map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() =>
                  setOrderContext({
                    editingOrderId: o.id,
                    selectedTableId: o.tableId ?? null,
                    selectedTableName: o.tableName ?? null,
                    orderType: o.orderType,
                    customerName: o.customerName,
                    selectedMemberId: o.memberId ?? null,
                    selectedMemberName: o.memberName ?? null,
                    cartItems: o.items,
                  })
                }
                className={`px-3.5 py-1.5 rounded-full text-xs font-bold shrink-0 border transition-all cursor-pointer ${
                  editingOrderId === o.id
                    ? 'bg-[#187C81] text-[#F7FFFD] border-[#187C81]'
                    : 'bg-white border-[#A8DADC] text-[#0F4C5C] hover:border-[#187C81]'
                }`}
              >
                {o.tableName || o.customerName} • {formatIDR(o.grandTotal)}
              </button>
            ))}
          </div>
        )}

        {/* Search + Category Pills */}
        <div className="space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-[#187C81] absolute left-4 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari menu (Nasi goreng, Kopi susu, Matcha)..."
              className="w-full rounded-full border border-[#A8DADC] bg-white pl-11 pr-4 py-2.5 text-sm font-medium text-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#2A9D8F]"
            />
          </div>

          <div className="flex gap-2 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => setActiveCategoryId('all')}
              className={`px-4 py-2 rounded-full text-xs font-bold shrink-0 transition-all cursor-pointer ${
                activeCategoryId === 'all'
                  ? 'bg-[#0F4C5C] text-[#F7FFFD]'
                  : 'bg-white border border-[#A8DADC] text-[#0F4C5C] hover:bg-[#E0F7F4]'
              }`}
            >
              Semua Menu
            </button>
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setActiveCategoryId(cat.id)}
                className={`px-4 py-2 rounded-full text-xs font-bold shrink-0 inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                  activeCategoryId === cat.id
                    ? 'bg-[#187C81] text-[#F7FFFD]'
                    : 'bg-white border border-[#A8DADC] text-[#0F4C5C] hover:bg-[#E0F7F4]'
                }`}
              >
                {cat.station === 'bar' ? <Coffee className="w-3.5 h-3.5" /> : <ChefHat className="w-3.5 h-3.5" />}
                {cat.name}
              </button>
            ))}
          </div>
        </div>

        {/* Menu Grid */}
        <div className="flex-1 overflow-y-auto pr-0.5">
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-3 gap-3.5">
            {filteredMenu.map((item) => {
              const cat = categoryMap.get(item.categoryId);
              const lower = `${item.name} ${cat?.name ?? ''}`.toLowerCase();
              const thumb =
                lower.includes('kopi') || lower.includes('espresso') || lower.includes('latte') || lower.includes('americano')
                  ? '/menu/coffee.svg'
                  : lower.includes('kentang') || lower.includes('snack') || lower.includes('croissant') || lower.includes('pastry')
                  ? '/menu/snack.svg'
                  : cat?.station === 'bar'
                  ? '/menu/drink.svg'
                  : '/menu/food.svg';
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleMenuCardClick(item)}
                  className="text-left p-3.5 rounded-3xl bg-white border border-[#A8DADC]/60 hover:border-[#187C81] hover:shadow-md transition-all flex flex-col justify-between min-h-[210px] active:scale-[0.98] cursor-pointer"
                >
                  <div>
                    <img
                      src={thumb}
                      alt={item.name}
                      className="w-full aspect-[16/9] object-cover rounded-2xl mb-2.5"
                      loading="lazy"
                    />
                    <div className="flex items-center justify-between gap-1 mb-1.5">
                      <span
                        className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full ${
                          cat?.station === 'bar'
                            ? 'bg-[#E0F7F4] text-[#187C81]'
                            : 'bg-[#0F4C5C]/10 text-[#0F4C5C]'
                        }`}
                      >
                        {cat?.station === 'bar' ? 'Bar' : 'Dapur'}
                      </span>
                      <span className="text-[10px] font-mono text-[#3A6B74]">{item.sku}</span>
                    </div>
                    <div className="font-extrabold text-sm text-[#0F4C5C] leading-snug">
                      {item.name}
                    </div>
                    <div className="text-[11px] text-[#3A6B74] line-clamp-2 mt-1">
                      {item.description}
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-3 mt-2 border-t border-[#E0F7F4]">
                    <span className="font-extrabold text-sm text-[#187C81] tabular-nums">
                      {formatIDR(item.price)}
                    </span>
                    <span className="w-8 h-8 rounded-full bg-[#187C81] text-[#F7FFFD] flex items-center justify-center shadow-xs">
                      <Plus className="w-4 h-4" />
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Right Column: Desktop Cart Panel */}
      <div className="hidden lg:flex lg:flex-col lg:w-[375px] xl:w-[405px] bg-white border border-[#A8DADC]/70 rounded-[28px] overflow-hidden shadow-sm shrink-0">
        {CartPanelContent}
      </div>

      {/* Mobile Floating Cart Trigger Bar */}
      {totalQty > 0 && (
        <div className="lg:hidden fixed bottom-[68px] inset-x-3 z-20">
          <button
            type="button"
            onClick={() => setMobileCartOpen(true)}
            className="w-full py-3.5 px-5 rounded-full bg-[#0F4C5C] text-[#F7FFFD] shadow-xl flex items-center justify-between cursor-pointer"
          >
            <div className="flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-full bg-[#2A9D8F] text-white font-extrabold text-xs flex items-center justify-center tabular-nums">
                {totalQty}
              </span>
              <div className="text-left">
                <div className="text-xs font-extrabold">
                  {selectedTableName ? `${selectedTableName} • Open Bill` : 'Lihat Keranjang'}
                </div>
                <div className="text-[10px] text-[#A8DADC]">Ketuk untuk Open Bill atau Bayar</div>
              </div>
            </div>
            <span className="font-extrabold text-sm text-[#A8DADC] tabular-nums">
              {formatIDR(totals.grandTotal)}
            </span>
          </button>
        </div>
      )}

      {/* Mobile Slide-Up Cart Drawer */}
      {mobileCartOpen && (
        <div className="lg:hidden fixed inset-0 z-50 bg-[#0F4C5C]/50 flex items-end">
          <div className="bg-[#F7FFFD] w-full h-[85vh] rounded-t-[28px] overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b border-[#A8DADC]/50 flex items-center justify-between bg-[#E0F7F4]/60">
              <span className="font-extrabold text-sm text-[#0F4C5C]">Detail Pesanan</span>
              <button
                type="button"
                aria-label="Tutup keranjang"
                onClick={() => setMobileCartOpen(false)}
                className="p-1.5 rounded-full hover:bg-[#E0F7F4] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-hidden">{CartPanelContent}</div>
          </div>
        </div>
      )}

      {/* Modals */}
      {configuringItem && (
        <ItemConfigModal
          item={configuringItem}
          onClose={() => setConfiguringItem(null)}
          onConfirm={(cfg) => void commitItemToCart(configuringItem, cfg)}
        />
      )}

      {showCheckout && (
        <CheckoutModal
          outlet={outlet}
          items={cartItems}
          initialMemberId={selectedMemberId}
          onClose={() => setShowCheckout(false)}
          onConfirmPayment={async (pay) => {
            const paidOrder = await checkoutOrder({
              outlet,
              existingOrderId: editingOrderId,
              tableId: orderType === 'dine_in' ? selectedTableId : null,
              tableName: orderType === 'dine_in' ? selectedTableName : null,
              customerName: customerName.trim() || (selectedTableName ? `Tamu ${selectedTableName}` : 'Tamu'),
              memberId: pay.memberId,
              memberName: pay.memberName,
              orderType,
              items: cartItems,
              discountCode: pay.discountCode,
              discountAmount: pay.discountAmount,
              pointsRedeemed: pay.pointsRedeemed,
              paymentMethod: pay.paymentMethod,
              amountTendered: pay.amountTendered,
              createdByRole: activeRole,
              isEffectivelyOnline: isOnline,
            });
            if (soundEnabled) playOrderChime();
            clearCart();
            setShowCheckout(false);
            setMobileCartOpen(false);
            setCompletedOrder(paidOrder);
          }}
        />
      )}

      {showSplitBill && activeEditingOrder && (
        <SplitBillModal
          order={activeEditingOrder}
          outlet={outlet}
          actorRole={activeRole}
          actorName={authUser?.displayName || 'Kasir'}
          isOnline={isOnline}
          onClose={() => setShowSplitBill(false)}
          onCompleted={({ splitPaidOrder, remainingOrder }) => {
            setShowSplitBill(false);
            if (remainingOrder) {
              setOrderContext({
                editingOrderId: remainingOrder.id,
                cartItems: remainingOrder.items,
              });
            } else {
              clearCart();
            }
            setCompletedOrder(splitPaidOrder);
            showToast(`Split bill ${splitPaidOrder.invoiceNumber} lunas!`);
          }}
        />
      )}

      {completedOrder && (
        <ReceiptModal
          order={completedOrder}
          outlet={outlet}
          onClose={() => setCompletedOrder(null)}
          onRequestVoid={(ord) => {
            setCompletedOrder(null);
            setVoidTarget(ord);
          }}
        />
      )}

      {voidTarget && (
        <VoidOrderModal
          order={voidTarget}
          isOnline={isOnline}
          onClose={() => setVoidTarget(null)}
          onVoided={(voided) => {
            setVoidTarget(null);
            showToast(`Transaksi ${voided.invoiceNumber} berhasil di-VOID & stok dikembalikan.`);
          }}
        />
      )}
    </div>
  );
};
