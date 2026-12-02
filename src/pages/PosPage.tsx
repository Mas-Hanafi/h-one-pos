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
import type { MenuItem, Order, OrderItem, SelectedModifier } from '../types/pos';

export const PosPage: React.FC = () => {
  const navigate = useNavigate();
  const activeOutletId = useAppStore((s) => s.activeOutletId);
  const activeRole = useAppStore((s) => s.activeRole);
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
        discountAmount: 0,
        pointsRedeemed: 0,
        pointsDiscountAmount: 0,
        serviceChargeAmount: 0,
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
    setTimeout(() => setToast(null), 2600);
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
      <div className="p-4 border-b border-[#E5DBCC] space-y-2.5 bg-[#FAF6F0]">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShoppingBag className="w-4 h-4 text-[#D9632B]" />
            <span className="font-extrabold text-sm">
              {editingOrderId ? `Open Bill • ${selectedTableName || 'Takeaway'}` : 'Order Baru'}
            </span>
          </div>
          {cartItems.length > 0 && (
            <button
              onClick={clearCart}
              className="text-[11px] font-bold text-[#C23B2B] hover:underline"
            >
              Kosongkan
            </button>
          )}
        </div>

        {/* Order Type & Table Selector */}
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => setOrderContext({ orderType: 'dine_in' })}
            className={`py-1.5 rounded-lg text-xs font-bold border ${
              orderType === 'dine_in'
                ? 'bg-[#2B1D14] text-white border-[#2B1D14]'
                : 'bg-[#FFFDF9] text-[#5A4638] border-[#E5DBCC]'
            }`}
          >
            Dine-in
          </button>
          <button
            type="button"
            onClick={() => setOrderContext({ orderType: 'takeaway', selectedTableId: null, selectedTableName: null })}
            className={`py-1.5 rounded-lg text-xs font-bold border ${
              orderType === 'takeaway'
                ? 'bg-[#2B1D14] text-white border-[#2B1D14]'
                : 'bg-[#FFFDF9] text-[#5A4638] border-[#E5DBCC]'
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
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#FCECE3] text-[#BA4E1B] text-xs font-bold shrink-0 hover:bg-[#FADFD0]"
            >
              <Armchair className="w-3.5 h-3.5" />
              {selectedTableName || 'Pilih Meja'}
            </button>
          )}
          <input
            value={customerName}
            onChange={(e) => setOrderContext({ customerName: e.target.value })}
            placeholder="Nama pelanggan..."
            className="flex-1 min-w-0 rounded-xl border border-[#E5DBCC] bg-[#FFFDF9] px-3 py-1.5 text-xs"
          />
        </div>
      </div>

      {/* Cart Items */}
      <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
        {cartItems.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-10 text-[#6F5B4E]">
            <ShoppingBag className="w-9 h-9 opacity-30 mb-2" />
            <div className="text-xs font-bold">Keranjang masih kosong</div>
            <div className="text-[11px] mt-0.5">Pilih menu di sebelah kiri untuk mulai input order</div>
          </div>
        ) : (
          cartItems.map((item) => (
            <div
              key={item.id}
              className="p-3 rounded-xl bg-[#FAF6F0] border border-[#E5DBCC] space-y-1.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[#2B1D14] leading-snug">
                    {item.nameSnapshot}
                    {item.variantName && (
                      <span className="text-[#6F5B4E] font-medium"> ({item.variantName})</span>
                    )}
                  </div>
                  {item.modifiers.length > 0 && (
                    <div className="text-[10px] text-[#6F5B4E]">
                      + {item.modifiers.map((m) => m.optionName).join(', ')}
                    </div>
                  )}
                  {item.notes && (
                    <div className="text-[10px] italic text-[#BA4E1B]">"{item.notes}"</div>
                  )}
                </div>
                <span className="text-xs font-extrabold tabular-nums shrink-0">
                  {formatIDR(item.lineTotal)}
                </span>
              </div>

              <div className="flex items-center justify-between pt-1">
                <span
                  className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full ${
                    item.station === 'bar'
                      ? 'bg-[#E8F5ED] text-[#2F7D4E]'
                      : 'bg-[#FCECE3] text-[#BA4E1B]'
                  }`}
                >
                  {item.station === 'bar' ? <Coffee className="w-2.5 h-2.5" /> : <ChefHat className="w-2.5 h-2.5" />}
                  {item.station === 'bar' ? 'Bar' : 'Dapur'}
                </span>

                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => updateCartItemQty(item.id, -1)}
                    className="w-7 h-7 rounded-lg bg-white border border-[#E5DBCC] flex items-center justify-center hover:bg-[#EDE5D8]"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <span className="w-6 text-center text-xs font-extrabold tabular-nums">{item.qty}</span>
                  <button
                    onClick={() => updateCartItemQty(item.id, 1)}
                    className="w-7 h-7 rounded-lg bg-white border border-[#E5DBCC] flex items-center justify-center hover:bg-[#EDE5D8]"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                  <button
                    onClick={() => removeCartItem(item.id)}
                    className="w-7 h-7 rounded-lg text-[#C23B2B] hover:bg-[#FDECEB] flex items-center justify-center"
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
      <div className="p-4 border-t border-[#E5DBCC] bg-[#FFFDF9] space-y-3">
        <div className="space-y-1 text-xs">
          <div className="flex justify-between text-[#6F5B4E]">
            <span>Subtotal ({totalQty} item)</span>
            <span className="tabular-nums font-semibold">{formatIDR(totals.subtotal)}</span>
          </div>
          {totals.serviceChargeAmount > 0 && (
            <div className="flex justify-between text-[#6F5B4E]">
              <span>Service ({outlet.serviceChargeRate}%)</span>
              <span className="tabular-nums">{formatIDR(totals.serviceChargeAmount)}</span>
            </div>
          )}
          {totals.taxAmount > 0 && (
            <div className="flex justify-between text-[#6F5B4E]">
              <span>PB1 ({outlet.taxRate}%)</span>
              <span className="tabular-nums">{formatIDR(totals.taxAmount)}</span>
            </div>
          )}
          <div className="flex justify-between text-base font-extrabold pt-1.5 border-t border-[#EDE5D8]">
            <span>Total</span>
            <span className="text-[#D9632B] tabular-nums">{formatIDR(totals.grandTotal)}</span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={cartItems.length === 0}
            onClick={handleSaveOpenBill}
            className="inline-flex items-center justify-center gap-1.5 py-3 px-3 rounded-xl border-2 border-[#2B1D14] bg-[#FFFDF9] text-[#2B1D14] text-xs font-extrabold hover:bg-[#F3ECE1] disabled:opacity-40"
          >
            <Send className="w-3.5 h-3.5" />
            {editingOrderId ? 'Update Bill' : 'Open Bill / KDS'}
          </button>
          <button
            type="button"
            disabled={cartItems.length === 0}
            onClick={() => setShowCheckout(true)}
            className="inline-flex items-center justify-center gap-1.5 py-3 px-3 rounded-xl bg-[#D9632B] text-white text-xs font-extrabold hover:bg-[#BA4E1B] shadow-sm disabled:opacity-40"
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
          <div className="px-4 py-2.5 rounded-xl bg-[#2B1D14] text-[#F7F3EC] text-xs font-bold flex items-center justify-between shadow-md">
            <span>{toast}</span>
            <button onClick={() => setToast(null)}>
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Active Open Bills Quick Bar */}
        {openOrders.length > 0 && (
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            <span className="text-[11px] font-bold text-[#6F5B4E] shrink-0 flex items-center gap-1">
              <Receipt className="w-3.5 h-3.5 text-[#D9632B]" />
              Open Bill Aktif:
            </span>
            {openOrders.map((o) => (
              <button
                key={o.id}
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
                className={`px-3 py-1.5 rounded-full text-xs font-bold shrink-0 border transition-all ${
                  editingOrderId === o.id
                    ? 'bg-[#D9632B] text-white border-[#D9632B]'
                    : 'bg-[#FFFDF9] border-[#E5DBCC] text-[#2B1D14] hover:border-[#D9632B]'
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
            <Search className="w-4 h-4 text-[#6F5B4E] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari menu (Nasi goreng, Kopi susu, Matcha)..."
              className="w-full rounded-2xl border border-[#E5DBCC] bg-[#FFFDF9] pl-10 pr-4 py-2.5 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[#D9632B]/40"
            />
          </div>

          <div className="flex gap-2 overflow-x-auto pb-1">
            <button
              onClick={() => setActiveCategoryId('all')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold shrink-0 transition-all ${
                activeCategoryId === 'all'
                  ? 'bg-[#2B1D14] text-white'
                  : 'bg-[#FFFDF9] border border-[#E5DBCC] text-[#5A4638] hover:bg-[#EDE5D8]'
              }`}
            >
              Semua Menu
            </button>
            {categories.map((cat) => (
              <button
                key={cat.id}
                onClick={() => setActiveCategoryId(cat.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold shrink-0 inline-flex items-center gap-1.5 transition-all ${
                  activeCategoryId === cat.id
                    ? 'bg-[#D9632B] text-white'
                    : 'bg-[#FFFDF9] border border-[#E5DBCC] text-[#5A4638] hover:bg-[#EDE5D8]'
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
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-3 gap-3">
            {filteredMenu.map((item) => {
              const cat = categoryMap.get(item.categoryId);
              return (
                <button
                  key={item.id}
                  onClick={() => handleMenuCardClick(item)}
                  className="text-left p-3.5 sm:p-4 rounded-2xl bg-[#FFFDF9] border border-[#E5DBCC] hover:border-[#D9632B] hover:shadow-md transition-all flex flex-col justify-between min-h-[138px] active:scale-[0.98]"
                >
                  <div>
                    <div className="flex items-center justify-between gap-1 mb-1.5">
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          cat?.station === 'bar'
                            ? 'bg-[#E8F5ED] text-[#2F7D4E]'
                            : 'bg-[#FCECE3] text-[#BA4E1B]'
                        }`}
                      >
                        {cat?.station === 'bar' ? 'Bar' : 'Dapur'}
                      </span>
                      <span className="text-[10px] font-mono text-[#6F5B4E]">{item.sku}</span>
                    </div>
                    <div className="font-extrabold text-sm text-[#2B1D14] leading-snug">
                      {item.name}
                    </div>
                    <div className="text-[11px] text-[#6F5B4E] line-clamp-2 mt-1">
                      {item.description}
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-3 mt-2 border-t border-[#F1E9DC]">
                    <span className="font-extrabold text-sm text-[#D9632B] tabular-nums">
                      {formatIDR(item.price)}
                    </span>
                    <span className="w-7 h-7 rounded-xl bg-[#2B1D14] text-white flex items-center justify-center">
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
      <div className="hidden lg:flex lg:flex-col lg:w-[370px] xl:w-[400px] bg-[#FFFDF9] border border-[#E5DBCC] rounded-2xl overflow-hidden shadow-sm shrink-0">
        {CartPanelContent}
      </div>

      {/* Mobile Floating Cart Trigger Bar */}
      {totalQty > 0 && (
        <div className="lg:hidden fixed bottom-[68px] inset-x-3 z-20">
          <button
            onClick={() => setMobileCartOpen(true)}
            className="w-full py-3.5 px-4 rounded-2xl bg-[#2B1D14] text-[#FFFDF9] shadow-xl flex items-center justify-between"
          >
            <div className="flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-lg bg-[#D9632B] text-white font-extrabold text-xs flex items-center justify-center tabular-nums">
                {totalQty}
              </span>
              <div className="text-left">
                <div className="text-xs font-extrabold">
                  {selectedTableName ? `${selectedTableName} • Open Bill` : 'Lihat Keranjang'}
                </div>
                <div className="text-[10px] text-[#D8CBB8]">Ketuk untuk Open Bill atau Bayar</div>
              </div>
            </div>
            <span className="font-extrabold text-sm text-[#FDBA74] tabular-nums">
              {formatIDR(totals.grandTotal)}
            </span>
          </button>
        </div>
      )}

      {/* Mobile Slide-Up Cart Drawer */}
      {mobileCartOpen && (
        <div className="lg:hidden fixed inset-0 z-50 bg-black/50 flex items-end">
          <div className="bg-[#FFFDF9] w-full h-[85vh] rounded-t-3xl overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b border-[#E5DBCC] flex items-center justify-between">
              <span className="font-extrabold text-sm">Detail Pesanan</span>
              <button onClick={() => setMobileCartOpen(false)} className="p-1.5 rounded-xl hover:bg-[#F3ECE1]">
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

      {completedOrder && (
        <ReceiptModal
          order={completedOrder}
          outlet={outlet}
          onClose={() => setCompletedOrder(null)}
        />
      )}
    </div>
  );
};
