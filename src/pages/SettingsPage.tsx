import React, { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Store,
  Plus,
  Save,
  QrCode,
  Printer,
  UtensilsCrossed,
  CheckCircle2,
  Trash2,
  Database,
  RotateCcw,
} from 'lucide-react';
import { db } from '../db/dexie';
import { seedDatabaseIfEmpty } from '../db/seed';
import { useAppStore, useIsEffectivelyOnline } from '../store/useAppStore';
import { formatIDR, generateId } from '../lib/format';
import {
  checkNeonHealth,
  isNeonApiConfigured,
  uploadQrisToNeonStorage,
  type NeonHealthResponse,
} from '../lib/neonClient';
import type { Category, MenuItem, OperationMode, Outlet, StationType } from '../types/pos';

export const SettingsPage: React.FC = () => {
  const activeOutletId = useAppStore((s) => s.activeOutletId);
  const setActiveOutletId = useAppStore((s) => s.setActiveOutletId);
  const isOnline = useIsEffectivelyOnline();
  const [tab, setTab] = useState<'outlet' | 'menu' | 'sync'>('outlet');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [uploadingQris, setUploadingQris] = useState(false);
  const [neonHealth, setNeonHealth] = useState<NeonHealthResponse | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);

  const outlets = useLiveQuery(() => db.outlets.toArray(), []) ?? [];
  const outlet = outlets.find((o) => o.id === activeOutletId) ?? outlets[0];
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
  const outboxList = useLiveQuery(() => db.outbox.orderBy('createdAt').reverse().limit(25).toArray(), []) ?? [];

  // New Outlet Modal state
  const [showNewOutlet, setShowNewOutlet] = useState(false);
  const [newOutletName, setNewOutletName] = useState('');
  const [newOutletCode, setNewOutletCode] = useState('');
  const [newOutletMode, setNewOutletMode] = useState<OperationMode>('cafe');

  // New Menu Form state
  const [showNewMenu, setShowNewMenu] = useState(false);
  const [menuName, setMenuName] = useState('');
  const [menuPrice, setMenuPrice] = useState('28000');
  const [menuCategoryId, setMenuCategoryId] = useState('');
  const [menuDesc, setMenuDesc] = useState('');

  // New Category state
  const [catName, setCatName] = useState('');
  const [catStation, setCatStation] = useState<StationType>('kitchen');

  const flashNotice = (msg: string) => {
    setSavedNotice(msg);
    setTimeout(() => setSavedNotice(null), 2600);
  };

  const updateOutletField = async (patch: Partial<Outlet>) => {
    if (!outlet) return;
    await db.outlets.update(outlet.id, patch);
    flashNotice('Pengaturan outlet tersimpan');
  };

  const handleQrisUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !outlet) return;
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result !== 'string') return;
      const dataUrl = reader.result;
      if (isNeonApiConfigured && isOnline) {
        setUploadingQris(true);
        try {
          const uploaded = await uploadQrisToNeonStorage({
            tenantId: outlet.tenantId,
            outletId: outlet.id,
            dataUrl,
          });
          await updateOutletField({ qrisImageUrl: uploaded.url });
          flashNotice(`QRIS tersimpan di Neon Object Storage (${uploaded.key})`);
          return;
        } catch (err) {
          console.error('Neon Object Storage upload fallback to local:', err);
        } finally {
          setUploadingQris(false);
        }
      }
      await updateOutletField({ qrisImageUrl: dataUrl });
    };
    reader.readAsDataURL(file);
  };

  const handleCheckNeonHealth = async () => {
    if (!isNeonApiConfigured) return;
    setCheckingHealth(true);
    try {
      const data = await checkNeonHealth();
      setNeonHealth(data);
    } finally {
      setCheckingHealth(false);
    }
  };

  const handleCreateOutlet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newOutletName.trim() || !outlet) return;
    const id = generateId();
    const code = (newOutletCode.trim() || newOutletName.slice(0, 3)).toUpperCase();
    const created: Outlet = {
      ...outlet,
      id,
      code,
      name: newOutletName.trim(),
      operationMode: newOutletMode,
      createdAt: new Date().toISOString(),
    };
    await db.outlets.put(created);
    await db.categories.bulkPut([
      { id: generateId(), tenantId: outlet.tenantId, outletId: id, name: 'Makanan', station: 'kitchen', sortOrder: 1 },
      { id: generateId(), tenantId: outlet.tenantId, outletId: id, name: 'Minuman & Kopi', station: 'bar', sortOrder: 2 },
    ]);
    await db.diningTables.bulkPut(
      Array.from({ length: 6 }, (_, i) => ({
        id: generateId(),
        tenantId: outlet.tenantId,
        outletId: id,
        name: `Meja ${i + 1}`,
        zone: 'Indoor',
        capacity: 4,
        status: 'available' as const,
        activeOrderId: null,
      }))
    );
    setActiveOutletId(id);
    setShowNewOutlet(false);
    setNewOutletName('');
    setNewOutletCode('');
    flashNotice(`Cabang "${created.name}" berhasil dibuat`);
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catName.trim() || !outlet) return;
    const cat: Category = {
      id: generateId(),
      tenantId: outlet.tenantId,
      outletId: outlet.id,
      name: catName.trim(),
      station: catStation,
      sortOrder: categories.length + 1,
    };
    await db.categories.put(cat);
    setCatName('');
    flashNotice(`Kategori "${cat.name}" ditambahkan`);
  };

  const handleAddMenu = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!menuName.trim() || !outlet) return;
    const targetCatId = menuCategoryId || categories[0]?.id;
    if (!targetCatId) return;

    const item: MenuItem = {
      id: generateId(),
      tenantId: outlet.tenantId,
      outletId: outlet.id,
      categoryId: targetCatId,
      name: menuName.trim(),
      sku: `MN-${Math.floor(100 + Math.random() * 899)}`,
      description: menuDesc.trim() || 'Menu spesial H One',
      price: Number(menuPrice) || 0,
      isAvailable: true,
      variants: [
        { id: generateId(), name: 'Regular', priceDelta: 0 },
        { id: generateId(), name: 'Large', priceDelta: 6000 },
      ],
      modifierGroups: [],
      createdAt: new Date().toISOString(),
    };
    await db.menuItems.put(item);
    setMenuName('');
    setMenuDesc('');
    setShowNewMenu(false);
    flashNotice(`Menu "${item.name}" berhasil ditambahkan`);
  };

  const handleResetDemoData = async () => {
    if (!window.confirm('Reset seluruh data demo lokal ke kondisi awal?')) return;
    await db.delete();
    await db.open();
    await seedDatabaseIfEmpty();
    window.location.reload();
  };

  if (!outlet) return null;

  return (
    <div className="space-y-5">
      {/* Header + Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-[#2B1D14]">Pengaturan SaaS & Master Menu</h2>
          <p className="text-xs text-[#6F5B4E]">
            Kelola cabang multi-outlet, pajak PB1, QRIS statis, menu, dan monitor antrean sinkronisasi offline.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {savedNotice && (
            <span className="inline-flex items-center gap-1 text-xs font-bold text-[#2F7D4E] bg-[#E8F5ED] px-3 py-1.5 rounded-full">
              <CheckCircle2 className="w-3.5 h-3.5" />
              {savedNotice}
            </span>
          )}
          <button
            onClick={() => setShowNewOutlet(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2B1D14] text-[#FFFDF9] text-xs font-bold hover:bg-[#3E2B1E]"
          >
            <Plus className="w-4 h-4" />
            Tambah Cabang
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 border-b border-[#E5DBCC] pb-2 overflow-x-auto">
        {[
          { id: 'outlet', label: 'Outlet, Pajak & QRIS', icon: Store },
          { id: 'menu', label: `Katalog Menu (${menuItems.length})`, icon: UtensilsCrossed },
          { id: 'sync', label: `Outbox Sync Log (${outboxList.length})`, icon: Database },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id as typeof tab)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-colors ${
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

      {/* TAB 1: OUTLET SETTINGS */}
      {tab === 'outlet' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Profil & Mode Operasional */}
          <div className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-2xl p-5 space-y-4">
            <h3 className="font-bold text-sm flex items-center gap-2">
              <Store className="w-4 h-4 text-[#D9632B]" />
              Profil & Mode Operasional Outlet
            </h3>

            <div className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-[#6F5B4E] block mb-1">Nama Cabang</label>
                <input
                  value={outlet.name}
                  onChange={(e) => updateOutletField({ name: e.target.value })}
                  className="w-full rounded-xl border border-[#E5DBCC] bg-[#FAF6F0] px-3 py-2 text-sm font-semibold"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-[#6F5B4E] block mb-1">Kode Cabang (Invoice)</label>
                  <input
                    value={outlet.code}
                    onChange={(e) => updateOutletField({ code: e.target.value.toUpperCase() })}
                    className="w-full rounded-xl border border-[#E5DBCC] bg-[#FAF6F0] px-3 py-2 text-sm font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-[#6F5B4E] block mb-1">Telepon</label>
                  <input
                    value={outlet.phone}
                    onChange={(e) => updateOutletField({ phone: e.target.value })}
                    className="w-full rounded-xl border border-[#E5DBCC] bg-[#FAF6F0] px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="text-xs font-semibold text-[#6F5B4E] block mb-1">Alamat</label>
                <input
                  value={outlet.address}
                  onChange={(e) => updateOutletField({ address: e.target.value })}
                  className="w-full rounded-xl border border-[#E5DBCC] bg-[#FAF6F0] px-3 py-2 text-sm"
                />
              </div>

              {/* Operation Mode Toggle */}
              <div className="pt-2">
                <label className="text-xs font-semibold text-[#6F5B4E] block mb-2">
                  Mode Operasional Cabang
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  {(
                    [
                      {
                        mode: 'resto',
                        title: 'Mode Resto (Dine-in)',
                        desc: 'Pelayan input ke meja, Open Bill, bayar di akhir',
                      },
                      {
                        mode: 'cafe',
                        title: 'Mode Cafe (Quick-Service)',
                        desc: 'Order langsung bayar di depan, cepat untuk antrean',
                      },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.mode}
                      type="button"
                      onClick={() => updateOutletField({ operationMode: opt.mode })}
                      className={`text-left p-3 rounded-xl border-2 transition-all ${
                        outlet.operationMode === opt.mode
                          ? 'border-[#D9632B] bg-[#FCECE3]'
                          : 'border-[#E5DBCC] bg-[#FAF6F0] hover:border-[#D9632B]/40'
                      }`}
                    >
                      <div className="text-xs font-extrabold">{opt.title}</div>
                      <div className="text-[11px] text-[#6F5B4E] mt-0.5">{opt.desc}</div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Pajak PB1, Service Charge, & Poin Member */}
          <div className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-2xl p-5 space-y-4">
            <h3 className="font-bold text-sm flex items-center gap-2">
              <Save className="w-4 h-4 text-[#D9632B]" />
              Pajak (PB1/PPN), Service Charge & Aturan Poin
            </h3>

            <div className="space-y-3">
              <div className="flex items-center justify-between p-3 rounded-xl bg-[#FAF6F0] border border-[#E5DBCC]">
                <div>
                  <div className="text-xs font-bold">Pajak Restoran (PB1 / PPN)</div>
                  <div className="text-[11px] text-[#6F5B4E]">Otomatis dihitung pada total tagihan</div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    max={30}
                    value={outlet.taxRate}
                    onChange={(e) => updateOutletField({ taxRate: Number(e.target.value) })}
                    className="w-16 text-right rounded-lg border border-[#E5DBCC] bg-white px-2 py-1 text-xs font-bold tabular-nums"
                  />
                  <span className="text-xs font-bold">%</span>
                  <input
                    type="checkbox"
                    checked={outlet.taxEnabled}
                    onChange={(e) => updateOutletField({ taxEnabled: e.target.checked })}
                    className="w-4 h-4 accent-[#D9632B]"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between p-3 rounded-xl bg-[#FAF6F0] border border-[#E5DBCC]">
                <div>
                  <div className="text-xs font-bold">Service Charge</div>
                  <div className="text-[11px] text-[#6F5B4E]">Umumnya aktif di Mode Resto dine-in</div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    max={20}
                    value={outlet.serviceChargeRate}
                    onChange={(e) => updateOutletField({ serviceChargeRate: Number(e.target.value) })}
                    className="w-16 text-right rounded-lg border border-[#E5DBCC] bg-white px-2 py-1 text-xs font-bold tabular-nums"
                  />
                  <span className="text-xs font-bold">%</span>
                  <input
                    type="checkbox"
                    checked={outlet.serviceChargeEnabled}
                    onChange={(e) => updateOutletField({ serviceChargeEnabled: e.target.checked })}
                    className="w-4 h-4 accent-[#D9632B]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div className="p-3 rounded-xl bg-[#FAF6F0] border border-[#E5DBCC]">
                  <label className="text-[11px] font-bold text-[#6F5B4E] block mb-1">
                    Dapat 1 Poin setiap (Rp)
                  </label>
                  <input
                    type="number"
                    step={1000}
                    value={outlet.pointEarnUnit}
                    onChange={(e) => updateOutletField({ pointEarnUnit: Number(e.target.value) || 10000 })}
                    className="w-full rounded-lg border border-[#E5DBCC] bg-white px-2.5 py-1.5 text-xs font-bold tabular-nums"
                  />
                </div>
                <div className="p-3 rounded-xl bg-[#FAF6F0] border border-[#E5DBCC]">
                  <label className="text-[11px] font-bold text-[#6F5B4E] block mb-1">
                    Nilai Tukar 1 Poin (Rp)
                  </label>
                  <input
                    type="number"
                    step={500}
                    value={outlet.pointRedeemValue}
                    onChange={(e) => updateOutletField({ pointRedeemValue: Number(e.target.value) || 1000 })}
                    className="w-full rounded-lg border border-[#E5DBCC] bg-white px-2.5 py-1.5 text-xs font-bold tabular-nums"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* QRIS Statis */}
          <div className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-2xl p-5 space-y-4">
            <h3 className="font-bold text-sm flex items-center gap-2">
              <QrCode className="w-4 h-4 text-[#D9632B]" />
              QRIS Statis Outlet
            </h3>
            <div className="flex flex-col sm:flex-row gap-4 items-center">
              <img
                src={outlet.qrisImageUrl}
                alt="QRIS Outlet"
                className="w-32 h-32 rounded-xl border border-[#E5DBCC] bg-white p-1.5 object-contain shrink-0"
              />
              <div className="space-y-2.5 w-full">
                <div>
                  <label className="text-xs font-semibold text-[#6F5B4E] block mb-1">Label / NMID QRIS</label>
                  <input
                    value={outlet.qrisLabel}
                    onChange={(e) => updateOutletField({ qrisLabel: e.target.value })}
                    className="w-full rounded-xl border border-[#E5DBCC] bg-[#FAF6F0] px-3 py-2 text-xs font-semibold"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-[#6F5B4E] block mb-1">
                    Upload Gambar QRIS ke Neon Object Storage (PNG/JPG)
                  </label>
                  <input
                    type="file"
                    accept="image/*"
                    disabled={uploadingQris}
                    onChange={handleQrisUpload}
                    className="block w-full text-xs text-[#6F5B4E] file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-[#FCECE3] file:text-[#BA4E1B]"
                  />
                  {uploadingQris && (
                    <div className="text-[11px] font-bold text-[#D9632B] mt-1">
                      Mengunggah ke bucket Neon Object Storage...
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Printer Thermal & Struk */}
          <div className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-2xl p-5 space-y-4">
            <h3 className="font-bold text-sm flex items-center gap-2">
              <Printer className="w-4 h-4 text-[#D9632B]" />
              Pengaturan Struk Thermal
            </h3>
            <div className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-[#6F5B4E] block mb-1.5">Ukuran Kertas Thermal</label>
                <div className="flex gap-2">
                  {([58, 80] as const).map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => updateOutletField({ receiptPaperWidth: w })}
                      className={`flex-1 py-2 rounded-xl text-xs font-bold border-2 ${
                        outlet.receiptPaperWidth === w
                          ? 'border-[#D9632B] bg-[#FCECE3] text-[#BA4E1B]'
                          : 'border-[#E5DBCC] bg-[#FAF6F0] text-[#5A4638]'
                      }`}
                    >
                      {w}mm Thermal
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="text-xs font-semibold text-[#6F5B4E] block mb-1">Footer Struk</label>
                <textarea
                  rows={2}
                  value={outlet.receiptFooter}
                  onChange={(e) => updateOutletField({ receiptFooter: e.target.value })}
                  className="w-full rounded-xl border border-[#E5DBCC] bg-[#FAF6F0] px-3 py-2 text-xs"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: MASTER MENU & CATEGORIES */}
      {tab === 'menu' && (
        <div className="space-y-5">
          {/* Categories & Station Routing */}
          <div className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-2xl p-5">
            <h3 className="font-bold text-sm mb-3">Kategori & Routing Station (Dapur / Bar)</h3>
            <div className="flex flex-wrap gap-2 mb-4">
              {categories.map((c) => (
                <span
                  key={c.id}
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#FAF6F0] border border-[#E5DBCC] text-xs font-semibold"
                >
                  <span>{c.name}</span>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase ${
                      c.station === 'kitchen'
                        ? 'bg-[#FCECE3] text-[#BA4E1B]'
                        : 'bg-[#E8F5ED] text-[#2F7D4E]'
                    }`}
                  >
                    {c.station === 'kitchen' ? 'Dapur' : c.station === 'bar' ? 'Bar' : 'Umum'}
                  </span>
                </span>
              ))}
            </div>
            <form onSubmit={handleAddCategory} className="flex flex-wrap gap-2">
              <input
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
                placeholder="Nama kategori baru (mis. Dessert)"
                className="flex-1 min-w-[200px] rounded-xl border border-[#E5DBCC] bg-[#FAF6F0] px-3 py-2 text-xs"
              />
              <select
                value={catStation}
                onChange={(e) => setCatStation(e.target.value as StationType)}
                className="rounded-xl border border-[#E5DBCC] bg-[#FAF6F0] px-3 py-2 text-xs font-semibold"
              >
                <option value="kitchen">Routing → Dapur</option>
                <option value="bar">Routing → Bar</option>
                <option value="none">Tanpa KDS</option>
              </select>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#2B1D14] text-white text-xs font-bold hover:bg-[#3E2B1E]"
              >
                + Kategori
              </button>
            </form>
          </div>

          {/* Menu Items Table */}
          <div className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-2xl p-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-sm">Daftar Menu ({menuItems.length})</h3>
              <button
                onClick={() => setShowNewMenu((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#D9632B] text-white text-xs font-bold hover:bg-[#BA4E1B]"
              >
                <Plus className="w-3.5 h-3.5" />
                Tambah Menu
              </button>
            </div>

            {showNewMenu && (
              <form
                onSubmit={handleAddMenu}
                className="mb-4 p-4 rounded-xl bg-[#FAF6F0] border border-[#E5DBCC] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
              >
                <input
                  required
                  value={menuName}
                  onChange={(e) => setMenuName(e.target.value)}
                  placeholder="Nama menu (mis. Mie Goreng Jawa)"
                  className="rounded-xl border border-[#E5DBCC] bg-white px-3 py-2 text-xs font-semibold"
                />
                <input
                  required
                  type="number"
                  value={menuPrice}
                  onChange={(e) => setMenuPrice(e.target.value)}
                  placeholder="Harga (Rp)"
                  className="rounded-xl border border-[#E5DBCC] bg-white px-3 py-2 text-xs font-semibold tabular-nums"
                />
                <select
                  value={menuCategoryId || categories[0]?.id || ''}
                  onChange={(e) => setMenuCategoryId(e.target.value)}
                  className="rounded-xl border border-[#E5DBCC] bg-white px-3 py-2 text-xs font-semibold"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="rounded-xl bg-[#2B1D14] text-white text-xs font-bold px-4 py-2 hover:bg-[#3E2B1E]"
                >
                  Simpan Menu
                </button>
              </form>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E5DBCC] text-[#6F5B4E]">
                    <th className="py-2 pr-3">Menu</th>
                    <th className="py-2 px-3">Kategori</th>
                    <th className="py-2 px-3 text-right">Harga</th>
                    <th className="py-2 px-3 text-center">Tersedia</th>
                    <th className="py-2 pl-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDE5D8]">
                  {menuItems.map((m) => {
                    const cat = categories.find((c) => c.id === m.categoryId);
                    return (
                      <tr key={m.id}>
                        <td className="py-2.5 pr-3">
                          <div className="font-bold text-[#2B1D14]">{m.name}</div>
                          <div className="text-[11px] text-[#6F5B4E]">{m.sku} • {m.variants.length} varian</div>
                        </td>
                        <td className="py-2.5 px-3">{cat?.name ?? '-'}</td>
                        <td className="py-2.5 px-3 text-right font-bold tabular-nums">{formatIDR(m.price)}</td>
                        <td className="py-2.5 px-3 text-center">
                          <button
                            onClick={() => db.menuItems.update(m.id, { isAvailable: !m.isAvailable })}
                            className={`px-2.5 py-1 rounded-full text-[10px] font-bold ${
                              m.isAvailable
                                ? 'bg-[#E8F5ED] text-[#2F7D4E]'
                                : 'bg-[#FDECEB] text-[#C23B2B]'
                            }`}
                          >
                            {m.isAvailable ? 'Aktif' : 'Habis'}
                          </button>
                        </td>
                        <td className="py-2.5 pl-3 text-right">
                          <button
                            onClick={() => db.menuItems.delete(m.id)}
                            className="p-1.5 rounded-lg text-[#C23B2B] hover:bg-[#FDECEB]"
                            title="Hapus menu"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: OFFLINE OUTBOX LOG & RESET */}
      {tab === 'sync' && (
        <div className="space-y-4">
          {isNeonApiConfigured && (
            <div className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-sm">Koneksi Neon Cloud Backend</h3>
                <p className="text-xs text-[#6F5B4E]">
                  Lakebase Postgres • Neon Functions (`posapi`) • Object Storage (`uploads`) • AI Gateway • Realtime
                </p>
                {neonHealth && (
                  <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] font-bold">
                    <span className="px-2 py-0.5 rounded-full bg-[#E8F5ED] text-[#2F7D4E]">
                      Postgres: {neonHealth.postgres.database} ({neonHealth.branch})
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-[#E8F5ED] text-[#2F7D4E]">
                      Storage: {neonHealth.services.objectStorage ? 'Aktif' : 'Off'}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-[#E8F5ED] text-[#2F7D4E]">
                      AI Gateway: {neonHealth.services.aiGateway ? 'Aktif' : 'Off'}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-[#E8F5ED] text-[#2F7D4E]">
                      Realtime: {neonHealth.services.realtime ? 'Aktif' : 'Off'}
                    </span>
                  </div>
                )}
              </div>
              <button
                onClick={handleCheckNeonHealth}
                disabled={checkingHealth}
                className="px-4 py-2 rounded-xl bg-[#2B1D14] text-white text-xs font-bold hover:bg-[#3E2B1E] shrink-0"
              >
                {checkingHealth ? 'Memeriksa...' : 'Tes Koneksi Neon'}
              </button>
            </div>
          )}

          <div className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-sm">Offline-First Outbox Queue (Dexie.js → Cloud)</h3>
              <p className="text-xs text-[#6F5B4E]">
                Setiap mutasi offline disimpan dengan <code className="font-mono">idempotencyKey</code> unik agar tidak pernah terduplikasi saat sync ulang.
              </p>
            </div>
            <button
              onClick={handleResetDemoData}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#C23B2B]/40 text-[#C23B2B] text-xs font-bold hover:bg-[#FDECEB]"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Data Demo
            </button>
          </div>

          {outboxList.length === 0 ? (
            <div className="text-center py-8 text-xs text-[#6F5B4E]">
              Belum ada catatan antrean sync. Buat transaksi di menu Kasir (bisa coba nyalakan tombol Offline di kanan atas!) untuk melihat antrean Outbox bekerja.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E5DBCC] text-[#6F5B4E]">
                    <th className="py-2 pr-3">Entitas</th>
                    <th className="py-2 px-3">Idempotency Key</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 pl-3 text-right">Waktu</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDE5D8]">
                  {outboxList.map((row) => (
                    <tr key={row.id}>
                      <td className="py-2 pr-3 font-bold uppercase text-[11px]">{row.entityType}</td>
                      <td className="py-2 px-3 font-mono text-[11px] text-[#6F5B4E]">{row.idempotencyKey}</td>
                      <td className="py-2 px-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            row.status === 'synced'
                              ? 'bg-[#E8F5ED] text-[#2F7D4E]'
                              : row.status === 'failed'
                              ? 'bg-[#FDECEB] text-[#C23B2B]'
                              : 'bg-[#FEF3C7] text-[#92400E]'
                          }`}
                        >
                          {row.status}
                        </span>
                      </td>
                      <td className="py-2 pl-3 text-right font-mono text-[11px]">
                        {new Date(row.createdAt).toLocaleTimeString('id-ID')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          </div>
        </div>
      )}

      {/* New Outlet Modal */}
      {showNewOutlet && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateOutlet}
            className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-2xl p-5 w-full max-w-md space-y-4 shadow-xl"
          >
            <h3 className="font-extrabold text-base">Tambah Cabang Baru (Multi-Outlet)</h3>
            <div className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-[#6F5B4E] block mb-1">Nama Outlet</label>
                <input
                  required
                  value={newOutletName}
                  onChange={(e) => setNewOutletName(e.target.value)}
                  placeholder="Contoh: H One Coffee — Senopati"
                  className="w-full rounded-xl border border-[#E5DBCC] bg-[#FAF6F0] px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-[#6F5B4E] block mb-1">Kode Cabang</label>
                  <input
                    value={newOutletCode}
                    onChange={(e) => setNewOutletCode(e.target.value)}
                    placeholder="SNP"
                    maxLength={4}
                    className="w-full rounded-xl border border-[#E5DBCC] bg-[#FAF6F0] px-3 py-2 text-sm font-mono uppercase"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-[#6F5B4E] block mb-1">Mode Awal</label>
                  <select
                    value={newOutletMode}
                    onChange={(e) => setNewOutletMode(e.target.value as OperationMode)}
                    className="w-full rounded-xl border border-[#E5DBCC] bg-[#FAF6F0] px-3 py-2 text-sm font-semibold"
                  >
                    <option value="resto">Mode Resto</option>
                    <option value="cafe">Mode Cafe</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowNewOutlet(false)}
                className="px-4 py-2 rounded-xl border border-[#E5DBCC] text-xs font-bold"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#D9632B] text-white text-xs font-bold hover:bg-[#BA4E1B]"
              >
                Buat Cabang
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
