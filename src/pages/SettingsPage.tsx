import React, { useEffect, useState } from 'react';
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
  Users,
  ShieldCheck,
  AlertCircle,
} from 'lucide-react';
import { db } from '../db/dexie';
import { seedDatabaseIfEmpty } from '../db/seed';
import { useAppStore, useIsEffectivelyOnline } from '../store/useAppStore';
import { formatIDR, generateId } from '../lib/format';
import {
  checkNeonHealth,
  createStaffAccount,
  isNeonApiConfigured,
  listStaffAccounts,
  uploadQrisToNeonStorage,
  type NeonHealthResponse,
  type StaffAccountRow,
} from '../lib/neonClient';
import { scheduleCloudWorkspaceSync } from '../services/syncEngine';
import type { Category, MenuItem, OperationMode, Outlet, StationType, UserRole } from '../types/pos';

const ALLOWED_QRIS_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

export const SettingsPage: React.FC = () => {
  const authUser = useAppStore((s) => s.authUser);
  const activeOutletId = useAppStore((s) => s.activeOutletId);
  const setActiveOutletId = useAppStore((s) => s.setActiveOutletId);
  const isOnline = useIsEffectivelyOnline();
  const [tab, setTab] = useState<'outlet' | 'menu' | 'staff' | 'sync'>('outlet');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);
  const [uploadingQris, setUploadingQris] = useState(false);
  const [neonHealth, setNeonHealth] = useState<NeonHealthResponse | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);

  // Staff accounts (Lakebase Postgres)
  const [staffAccounts, setStaffAccounts] = useState<StaffAccountRow[]>([]);
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffRole, setStaffRole] = useState<UserRole>('cashier');
  const [staffPin, setStaffPin] = useState('');
  const [savingStaff, setSavingStaff] = useState(false);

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

  const [showNewOutlet, setShowNewOutlet] = useState(false);
  const [newOutletName, setNewOutletName] = useState('');
  const [newOutletCode, setNewOutletCode] = useState('');
  const [newOutletMode, setNewOutletMode] = useState<OperationMode>('cafe');

  const [showNewMenu, setShowNewMenu] = useState(false);
  const [menuName, setMenuName] = useState('');
  const [menuPrice, setMenuPrice] = useState('28000');
  const [menuCategoryId, setMenuCategoryId] = useState('');
  const [menuDesc, setMenuDesc] = useState('');

  const [catName, setCatName] = useState('');
  const [catStation, setCatStation] = useState<StationType>('kitchen');

  const flashNotice = (msg: string) => {
    setErrorNotice(null);
    setSavedNotice(msg);
    setTimeout(() => setSavedNotice(null), 2800);
  };

  const flashError = (msg: string) => {
    setErrorNotice(msg);
    setTimeout(() => setErrorNotice(null), 3800);
  };

  useEffect(() => {
    if (tab !== 'staff' || !isNeonApiConfigured) return;
    listStaffAccounts()
      .then(setStaffAccounts)
      .catch(() => setStaffAccounts([]));
  }, [tab]);

  const updateOutletField = async (patch: Partial<Outlet>) => {
    if (!outlet) return;
    await db.outlets.update(outlet.id, patch);
    scheduleCloudWorkspaceSync();
    flashNotice('Pengaturan outlet tersimpan');
  };

  const handleQrisUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !outlet) return;
    if (!ALLOWED_QRIS_TYPES.has(file.type)) {
      flashError('Format QRIS harus PNG, JPG, atau WEBP (SVG tidak diizinkan demi keamanan).');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      flashError('Ukuran file QRIS maksimal 2 MB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result !== 'string') return;
      const dataUrl = reader.result;
      if (isNeonApiConfigured && isOnline) {
        setUploadingQris(true);
        try {
          const uploaded = await uploadQrisToNeonStorage({
            outletId: outlet.id,
            dataUrl,
          });
          await updateOutletField({ qrisImageUrl: uploaded.url });
          flashNotice(`QRIS tersimpan aman di Neon Object Storage (${uploaded.key})`);
          return;
        } catch (err) {
          flashError(err instanceof Error ? err.message : 'Upload gagal, menggunakan penyimpanan lokal.');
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

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isNeonApiConfigured) {
      flashError('Mode lokal tidak terhubung ke Postgres cloud.');
      return;
    }
    setSavingStaff(true);
    try {
      const created = await createStaffAccount({
        displayName: staffName.trim(),
        email: staffEmail.trim(),
        role: staffRole,
        pin: staffPin.trim(),
        outletId: staffRole === 'owner' ? null : outlet?.id ?? null,
      });
      setStaffAccounts((prev) => [
        ...prev.filter((a) => a.email !== created.email),
        created,
      ]);
      setStaffName('');
      setStaffEmail('');
      setStaffPin('');
      flashNotice(`Akun staf ${created.display_name} (${created.email}) aktif di Lakebase Postgres`);
    } catch (err) {
      flashError(err instanceof Error ? err.message : 'Gagal membuat akun staf.');
    } finally {
      setSavingStaff(false);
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
      npwpd: `P.1.000${Math.floor(1000 + Math.random() * 8999)}.02.11`,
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
    scheduleCloudWorkspaceSync();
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
    scheduleCloudWorkspaceSync();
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
    scheduleCloudWorkspaceSync();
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
      {/* Header + Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-[#0F4C5C]">Pengaturan HORECA, PBJT & Staf</h2>
          <p className="text-xs text-[#3A6B74]">
            Kelola cabang multi-outlet, NPWPD & PBJT (UU HKPD No. 1/2022), QRIS statis, menu, akun staf, dan sinkronisasi cloud.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {savedNotice && (
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0F4C5C] bg-[#E0F7F4] border border-[#2A9D8F]/50 px-3.5 py-1.5 rounded-full">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#2A9D8F]" />
              {savedNotice}
            </span>
          )}
          {errorNotice && (
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#991B1B] bg-[#FEE2E2] px-3.5 py-1.5 rounded-full">
              <AlertCircle className="w-3.5 h-3.5" />
              {errorNotice}
            </span>
          )}
          <button
            type="button"
            onClick={() => setShowNewOutlet(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#0F4C5C] text-[#F7FFFD] text-xs font-bold hover:bg-[#187C81] cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Tambah Cabang
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 border-b border-[#A8DADC]/50 pb-2.5 overflow-x-auto">
        {[
          { id: 'outlet', label: 'Outlet, PBJT & QRIS', icon: Store },
          { id: 'menu', label: `Katalog Menu (${menuItems.length})`, icon: UtensilsCrossed },
          { id: 'staff', label: 'Akun Staf & PIN', icon: Users },
          { id: 'sync', label: `Cloud & Outbox (${outboxList.length})`, icon: Database },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-bold whitespace-nowrap transition-colors cursor-pointer ${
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

      {/* TAB 1: OUTLET SETTINGS */}
      {tab === 'outlet' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Profil & Mode Operasional */}
          <div className="bg-white border border-[#A8DADC]/70 rounded-[28px] p-5 space-y-4">
            <h3 className="font-extrabold text-sm text-[#0F4C5C] flex items-center gap-2">
              <Store className="w-4 h-4 text-[#187C81]" />
              Profil, Identitas Fiskal (NPWPD) & Mode Outlet
            </h3>

            <div className="space-y-3">
              <div>
                <label className="text-xs font-bold text-[#3A6B74] block mb-1">Nama Cabang</label>
                <input
                  value={outlet.name}
                  onChange={(e) => updateOutletField({ name: e.target.value })}
                  className="w-full rounded-2xl border border-[#A8DADC] bg-[#F7FFFD] px-3.5 py-2 text-sm font-semibold text-[#0F4C5C]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-[#3A6B74] block mb-1">Kode Cabang (Invoice)</label>
                  <input
                    value={outlet.code}
                    onChange={(e) => updateOutletField({ code: e.target.value.toUpperCase() })}
                    className="w-full rounded-2xl border border-[#A8DADC] bg-[#F7FFFD] px-3.5 py-2 text-sm font-mono font-bold text-[#0F4C5C]"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-[#3A6B74] block mb-1">NPWPD (Tampil di Struk)</label>
                  <input
                    value={outlet.npwpd || ''}
                    onChange={(e) => updateOutletField({ npwpd: e.target.value })}
                    placeholder="P.1.0004821.02.11"
                    className="w-full rounded-2xl border border-[#A8DADC] bg-[#F7FFFD] px-3.5 py-2 text-sm font-mono font-bold text-[#0F4C5C]"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-[#3A6B74] block mb-1">Telepon</label>
                  <input
                    value={outlet.phone}
                    onChange={(e) => updateOutletField({ phone: e.target.value })}
                    className="w-full rounded-2xl border border-[#A8DADC] bg-[#F7FFFD] px-3.5 py-2 text-sm text-[#0F4C5C]"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-[#3A6B74] block mb-1">Alamat</label>
                  <input
                    value={outlet.address}
                    onChange={(e) => updateOutletField({ address: e.target.value })}
                    className="w-full rounded-2xl border border-[#A8DADC] bg-[#F7FFFD] px-3.5 py-2 text-sm text-[#0F4C5C]"
                  />
                </div>
              </div>

              <div className="pt-2">
                <label className="text-xs font-bold text-[#3A6B74] block mb-2">
                  Mode Operasional Cabang
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  {(
                    [
                      {
                        mode: 'resto',
                        title: 'Mode Resto (Dine-in)',
                        desc: 'Pelayan input ke meja, Open Bill, Split Bill, bayar di akhir',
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
                      className={`text-left p-3.5 rounded-2xl border-2 transition-all cursor-pointer ${
                        outlet.operationMode === opt.mode
                          ? 'border-[#187C81] bg-[#E0F7F4]'
                          : 'border-[#A8DADC]/60 bg-[#F7FFFD] hover:border-[#2A9D8F]'
                      }`}
                    >
                      <div className="text-xs font-extrabold text-[#0F4C5C]">{opt.title}</div>
                      <div className="text-[11px] text-[#3A6B74] mt-0.5">{opt.desc}</div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Pajak PBJT, Service Charge & Poin */}
          <div className="bg-white border border-[#A8DADC]/70 rounded-[28px] p-5 space-y-4">
            <h3 className="font-extrabold text-sm text-[#0F4C5C] flex items-center gap-2">
              <Save className="w-4 h-4 text-[#187C81]" />
              PBJT (UU HKPD No. 1/2022), Service Charge & Poin
            </h3>

            <div className="space-y-3">
              <div className="flex items-center justify-between p-3.5 rounded-2xl bg-[#E0F7F4]/60 border border-[#A8DADC]">
                <div>
                  <div className="text-xs font-extrabold text-[#0F4C5C]">PBJT Makanan & Minuman (Maks 10%)</div>
                  <div className="text-[11px] text-[#3A6B74]">Dihitung dari DPP = (Subtotal − Diskon) + Service Charge</div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    max={10}
                    value={outlet.taxRate}
                    onChange={(e) => updateOutletField({ taxRate: Math.min(10, Math.max(0, Number(e.target.value))) })}
                    className="w-16 text-right rounded-xl border border-[#A8DADC] bg-white px-2 py-1 text-xs font-bold tabular-nums text-[#0F4C5C]"
                  />
                  <span className="text-xs font-bold text-[#0F4C5C]">%</span>
                  <input
                    type="checkbox"
                    checked={outlet.taxEnabled}
                    onChange={(e) => updateOutletField({ taxEnabled: e.target.checked })}
                    className="w-4 h-4 accent-[#187C81]"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between p-3.5 rounded-2xl bg-[#F7FFFD] border border-[#A8DADC]/70">
                <div>
                  <div className="text-xs font-extrabold text-[#0F4C5C]">Service Charge (Permenaker 7/2016)</div>
                  <div className="text-[11px] text-[#3A6B74]">Dihitung sebelum PBJT; terpisah dari omzet bersih</div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    max={15}
                    value={outlet.serviceChargeRate}
                    onChange={(e) => updateOutletField({ serviceChargeRate: Math.min(15, Math.max(0, Number(e.target.value))) })}
                    className="w-16 text-right rounded-xl border border-[#A8DADC] bg-white px-2 py-1 text-xs font-bold tabular-nums text-[#0F4C5C]"
                  />
                  <span className="text-xs font-bold text-[#0F4C5C]">%</span>
                  <input
                    type="checkbox"
                    checked={outlet.serviceChargeEnabled}
                    onChange={(e) => updateOutletField({ serviceChargeEnabled: e.target.checked })}
                    className="w-4 h-4 accent-[#187C81]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div className="p-3.5 rounded-2xl bg-[#F7FFFD] border border-[#A8DADC]/70">
                  <label className="text-[11px] font-bold text-[#3A6B74] block mb-1">
                    Dapat 1 Poin setiap (Rp)
                  </label>
                  <input
                    type="number"
                    step={1000}
                    value={outlet.pointEarnUnit}
                    onChange={(e) => updateOutletField({ pointEarnUnit: Number(e.target.value) || 10000 })}
                    className="w-full rounded-xl border border-[#A8DADC] bg-white px-2.5 py-1.5 text-xs font-bold tabular-nums text-[#0F4C5C]"
                  />
                </div>
                <div className="p-3.5 rounded-2xl bg-[#F7FFFD] border border-[#A8DADC]/70">
                  <label className="text-[11px] font-bold text-[#3A6B74] block mb-1">
                    Nilai Tukar 1 Poin (Rp)
                  </label>
                  <input
                    type="number"
                    step={500}
                    value={outlet.pointRedeemValue}
                    onChange={(e) => updateOutletField({ pointRedeemValue: Number(e.target.value) || 1000 })}
                    className="w-full rounded-xl border border-[#A8DADC] bg-white px-2.5 py-1.5 text-xs font-bold tabular-nums text-[#0F4C5C]"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* QRIS Statis */}
          <div className="bg-white border border-[#A8DADC]/70 rounded-[28px] p-5 space-y-4">
            <h3 className="font-extrabold text-sm text-[#0F4C5C] flex items-center gap-2">
              <QrCode className="w-4 h-4 text-[#187C81]" />
              QRIS Statis Outlet
            </h3>
            <div className="flex flex-col sm:flex-row gap-4 items-center">
              <img
                src={outlet.qrisImageUrl}
                alt="QRIS Outlet"
                className="w-32 h-32 rounded-2xl border border-[#A8DADC] bg-[#F7FFFD] p-1.5 object-contain shrink-0"
              />
              <div className="space-y-2.5 w-full">
                <div>
                  <label className="text-xs font-bold text-[#3A6B74] block mb-1">Label / NMID QRIS</label>
                  <input
                    value={outlet.qrisLabel}
                    onChange={(e) => updateOutletField({ qrisLabel: e.target.value })}
                    className="w-full rounded-2xl border border-[#A8DADC] bg-[#F7FFFD] px-3.5 py-2 text-xs font-semibold text-[#0F4C5C]"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-[#3A6B74] block mb-1">
                    Upload QRIS ke Neon Object Storage (PNG/JPG/WEBP, maks 2 MB)
                  </label>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    disabled={uploadingQris}
                    onChange={handleQrisUpload}
                    className="block w-full text-xs text-[#3A6B74] file:mr-3 file:py-1.5 file:px-3.5 file:rounded-full file:border-0 file:text-xs file:font-bold file:bg-[#E0F7F4] file:text-[#0F4C5C]"
                  />
                  {uploadingQris && (
                    <div className="text-[11px] font-bold text-[#187C81] mt-1">
                      Mengunggah aman ke Neon Object Storage...
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Printer Thermal & Struk */}
          <div className="bg-white border border-[#A8DADC]/70 rounded-[28px] p-5 space-y-4">
            <h3 className="font-extrabold text-sm text-[#0F4C5C] flex items-center gap-2">
              <Printer className="w-4 h-4 text-[#187C81]" />
              Pengaturan Struk Thermal
            </h3>
            <div className="space-y-3">
              <div>
                <label className="text-xs font-bold text-[#3A6B74] block mb-1.5">Ukuran Kertas Thermal</label>
                <div className="flex gap-2">
                  {([58, 80] as const).map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => updateOutletField({ receiptPaperWidth: w })}
                      className={`flex-1 py-2.5 rounded-full text-xs font-bold border-2 cursor-pointer ${
                        outlet.receiptPaperWidth === w
                          ? 'border-[#187C81] bg-[#E0F7F4] text-[#0F4C5C]'
                          : 'border-[#A8DADC]/60 bg-[#F7FFFD] text-[#3A6B74]'
                      }`}
                    >
                      {w}mm Thermal
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="text-xs font-bold text-[#3A6B74] block mb-1">Footer Struk</label>
                <textarea
                  rows={2}
                  value={outlet.receiptFooter}
                  onChange={(e) => updateOutletField({ receiptFooter: e.target.value })}
                  className="w-full rounded-2xl border border-[#A8DADC] bg-[#F7FFFD] px-3.5 py-2 text-xs text-[#0F4C5C]"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: MASTER MENU & CATEGORIES */}
      {tab === 'menu' && (
        <div className="space-y-5">
          <div className="bg-white border border-[#A8DADC]/70 rounded-[28px] p-5">
            <h3 className="font-extrabold text-sm text-[#0F4C5C] mb-3">Kategori & Routing Station (Dapur / Bar)</h3>
            <div className="flex flex-wrap gap-2 mb-4">
              {categories.map((c) => (
                <span
                  key={c.id}
                  className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#F7FFFD] border border-[#A8DADC] text-xs font-bold text-[#0F4C5C]"
                >
                  <span>{c.name}</span>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase ${
                      c.station === 'kitchen'
                        ? 'bg-[#0F4C5C] text-[#A8DADC]'
                        : 'bg-[#E0F7F4] text-[#187C81]'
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
                className="flex-1 min-w-[200px] rounded-full border border-[#A8DADC] bg-[#F7FFFD] px-4 py-2 text-xs text-[#0F4C5C]"
              />
              <select
                value={catStation}
                onChange={(e) => setCatStation(e.target.value as StationType)}
                className="rounded-full border border-[#A8DADC] bg-[#F7FFFD] px-3.5 py-2 text-xs font-bold text-[#0F4C5C]"
              >
                <option value="kitchen">Routing → Dapur</option>
                <option value="bar">Routing → Bar</option>
                <option value="none">Tanpa KDS</option>
              </select>
              <button
                type="submit"
                className="px-4 py-2 rounded-full bg-[#0F4C5C] text-[#F7FFFD] text-xs font-bold hover:bg-[#187C81] cursor-pointer"
              >
                + Kategori
              </button>
            </form>
          </div>

          <div className="bg-white border border-[#A8DADC]/70 rounded-[28px] p-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-extrabold text-sm text-[#0F4C5C]">Daftar Menu ({menuItems.length})</h3>
              <button
                type="button"
                onClick={() => setShowNewMenu((v) => !v)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#187C81] text-[#F7FFFD] text-xs font-bold hover:bg-[#0F4C5C] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Tambah Menu
              </button>
            </div>

            {showNewMenu && (
              <form
                onSubmit={handleAddMenu}
                className="mb-4 p-4 rounded-3xl bg-[#E0F7F4]/50 border border-[#A8DADC] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
              >
                <input
                  required
                  value={menuName}
                  onChange={(e) => setMenuName(e.target.value)}
                  placeholder="Nama menu (mis. Mie Goreng Jawa)"
                  className="rounded-2xl border border-[#A8DADC] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F4C5C]"
                />
                <input
                  required
                  type="number"
                  value={menuPrice}
                  onChange={(e) => setMenuPrice(e.target.value)}
                  placeholder="Harga (Rp)"
                  className="rounded-2xl border border-[#A8DADC] bg-white px-3.5 py-2 text-xs font-semibold tabular-nums text-[#0F4C5C]"
                />
                <select
                  value={menuCategoryId || categories[0]?.id || ''}
                  onChange={(e) => setMenuCategoryId(e.target.value)}
                  className="rounded-2xl border border-[#A8DADC] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F4C5C]"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="rounded-full bg-[#0F4C5C] text-[#F7FFFD] text-xs font-bold px-4 py-2 hover:bg-[#187C81] cursor-pointer"
                >
                  Simpan Menu
                </button>
              </form>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#A8DADC]/60 text-[#3A6B74]">
                    <th className="py-2.5 pr-3">Menu</th>
                    <th className="py-2.5 px-3">Kategori</th>
                    <th className="py-2.5 px-3 text-right">Harga</th>
                    <th className="py-2.5 px-3 text-center">Tersedia</th>
                    <th className="py-2.5 pl-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E0F7F4]">
                  {menuItems.map((m) => {
                    const cat = categories.find((c) => c.id === m.categoryId);
                    return (
                      <tr key={m.id}>
                        <td className="py-2.5 pr-3">
                          <div className="font-bold text-[#0F4C5C]">{m.name}</div>
                          <div className="text-[11px] text-[#3A6B74]">
                            {m.sku} • {m.variants.length} varian
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-[#3A6B74]">{cat?.name ?? '-'}</td>
                        <td className="py-2.5 px-3 text-right font-extrabold tabular-nums text-[#0F4C5C]">
                          {formatIDR(m.price)}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <button
                            type="button"
                            onClick={async () => {
                              await db.menuItems.update(m.id, { isAvailable: !m.isAvailable });
                              scheduleCloudWorkspaceSync();
                            }}
                            className={`px-3 py-1 rounded-full text-[10px] font-bold cursor-pointer ${
                              m.isAvailable
                                ? 'bg-[#E0F7F4] text-[#0F4C5C]'
                                : 'bg-[#FEE2E2] text-[#991B1B]'
                            }`}
                          >
                            {m.isAvailable ? 'Aktif' : 'Habis'}
                          </button>
                        </td>
                        <td className="py-2.5 pl-3 text-right">
                          <button
                            type="button"
                            aria-label={`Hapus menu ${m.name}`}
                            onClick={async () => {
                              await db.menuItems.delete(m.id);
                              scheduleCloudWorkspaceSync();
                            }}
                            className="p-1.5 rounded-full text-[#B91C1C] hover:bg-[#FEE2E2] cursor-pointer"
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

      {/* TAB 3: MULTI-USER STAFF ACCOUNTS (Lakebase Postgres) */}
      {tab === 'staff' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <form
            onSubmit={handleCreateStaff}
            className="bg-white border border-[#A8DADC]/70 rounded-[28px] p-5 space-y-4"
          >
            <div className="flex items-center gap-2 font-extrabold text-sm text-[#0F4C5C]">
              <ShieldCheck className="w-4 h-4 text-[#187C81]" />
              Tambah / Reset Akun Staf POS (Lakebase Postgres)
            </div>
            <div className="space-y-3">
              <div>
                <label className="text-xs font-bold text-[#3A6B74] block mb-1">Nama Lengkap Staf</label>
                <input
                  required
                  value={staffName}
                  onChange={(e) => setStaffName(e.target.value)}
                  placeholder="Contoh: Reza Gunawan"
                  className="w-full rounded-2xl border border-[#A8DADC] bg-[#F7FFFD] px-3.5 py-2 text-xs font-semibold text-[#0F4C5C]"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-[#3A6B74] block mb-1">Email Login</label>
                <input
                  required
                  type="email"
                  value={staffEmail}
                  onChange={(e) => setStaffEmail(e.target.value)}
                  placeholder="reza@hone-demo.id"
                  className="w-full rounded-2xl border border-[#A8DADC] bg-[#F7FFFD] px-3.5 py-2 text-xs text-[#0F4C5C]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-[#3A6B74] block mb-1">Peran RBAC</label>
                  <select
                    value={staffRole}
                    onChange={(e) => setStaffRole(e.target.value as UserRole)}
                    className="w-full rounded-2xl border border-[#A8DADC] bg-[#F7FFFD] px-3 py-2 text-xs font-bold text-[#0F4C5C]"
                  >
                    {authUser?.role === 'owner' && <option value="owner">Owner</option>}
                    <option value="manager">Manager Outlet</option>
                    <option value="cashier">Kasir & Pelayan</option>
                    <option value="kitchen">Dapur & Bar (KDS)</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-bold text-[#3A6B74] block mb-1">PIN Akses (4–8 Digit)</label>
                  <input
                    required
                    type="password"
                    inputMode="numeric"
                    maxLength={8}
                    value={staffPin}
                    onChange={(e) => setStaffPin(e.target.value.replace(/[^0-9]/g, ''))}
                    placeholder="Contoh: 5678"
                    className="w-full rounded-2xl border border-[#A8DADC] bg-[#F7FFFD] px-3.5 py-2 text-xs font-extrabold tracking-widest text-[#0F4C5C]"
                  />
                </div>
              </div>
            </div>
            <button
              type="submit"
              disabled={savingStaff}
              className="w-full py-2.5 rounded-full bg-[#187C81] text-[#F7FFFD] text-xs font-extrabold hover:bg-[#0F4C5C] disabled:opacity-60 cursor-pointer"
            >
              {savingStaff ? 'Menyimpan ke Postgres...' : 'Simpan Akun Staf'}
            </button>
          </form>

          <div className="bg-white border border-[#A8DADC]/70 rounded-[28px] p-5 space-y-3">
            <h3 className="font-extrabold text-sm text-[#0F4C5C]">Daftar Akun Aktif ({staffAccounts.length})</h3>
            <div className="space-y-2">
              {staffAccounts.map((acc) => (
                <div
                  key={acc.id}
                  className="p-3.5 rounded-2xl bg-[#F7FFFD] border border-[#A8DADC]/60 flex items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <div className="font-extrabold text-[#0F4C5C]">{acc.display_name}</div>
                    <div className="text-[11px] font-mono text-[#3A6B74]">{acc.email}</div>
                  </div>
                  <span className="px-3 py-1 rounded-full bg-[#E0F7F4] text-[#187C81] text-[10px] font-extrabold uppercase">
                    {acc.role}
                  </span>
                </div>
              ))}
              {staffAccounts.length === 0 && (
                <div className="text-xs text-[#3A6B74] py-6 text-center">
                  Memuat daftar akun staf dari Lakebase Postgres...
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: OFFLINE OUTBOX LOG & CLOUD STATUS */}
      {tab === 'sync' && (
        <div className="space-y-4">
          {isNeonApiConfigured && (
            <div className="bg-white border border-[#A8DADC]/70 rounded-[28px] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="font-extrabold text-sm text-[#0F4C5C]">Koneksi Neon Cloud Backend</h3>
                <p className="text-xs text-[#3A6B74]">
                  Lakebase Postgres • Neon Functions (posapi) • Object Storage (uploads) • AI Gateway • Realtime
                </p>
                {neonHealth && (
                  <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] font-bold">
                    <span className="px-2.5 py-0.5 rounded-full bg-[#E0F7F4] text-[#0F4C5C]">
                      Postgres: {neonHealth.postgres.database} ({neonHealth.branch})
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-[#E0F7F4] text-[#0F4C5C]">
                      Storage: {neonHealth.services.objectStorage ? 'Aktif' : 'Off'}
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-[#E0F7F4] text-[#0F4C5C]">
                      Analytics: {neonHealth.services.aiGateway ? 'Aktif' : 'Off'}
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-[#E0F7F4] text-[#0F4C5C]">
                      Realtime: {neonHealth.services.realtime ? 'Aktif' : 'Off'}
                    </span>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={handleCheckNeonHealth}
                disabled={checkingHealth}
                className="px-5 py-2.5 rounded-full bg-[#0F4C5C] text-[#F7FFFD] text-xs font-bold hover:bg-[#187C81] shrink-0 cursor-pointer"
              >
                {checkingHealth ? 'Memeriksa...' : 'Tes Koneksi Neon'}
              </button>
            </div>
          )}

          <div className="bg-white border border-[#A8DADC]/70 rounded-[28px] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-extrabold text-sm text-[#0F4C5C]">Offline-First Outbox Queue (Dexie.js → Cloud)</h3>
                <p className="text-xs text-[#3A6B74]">
                  Setiap mutasi offline disimpan dengan kunci idempotensi unik agar tidak terduplikasi saat sinkronisasi ulang.
                </p>
              </div>
              <button
                type="button"
                onClick={handleResetDemoData}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-[#DC2626]/40 text-[#991B1B] text-xs font-bold hover:bg-[#FEE2E2] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Data Demo
              </button>
            </div>

            {outboxList.length === 0 ? (
              <div className="text-center py-8 text-xs text-[#3A6B74]">
                Belum ada catatan antrean sync. Buat transaksi di menu Kasir untuk melihat antrean Outbox bekerja.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#A8DADC]/60 text-[#3A6B74]">
                      <th className="py-2 pr-3">Entitas</th>
                      <th className="py-2 px-3">Idempotency Key</th>
                      <th className="py-2 px-3">Status</th>
                      <th className="py-2 pl-3 text-right">Waktu</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E0F7F4]">
                    {outboxList.map((row) => (
                      <tr key={row.id}>
                        <td className="py-2 pr-3 font-bold uppercase text-[11px] text-[#0F4C5C]">{row.entityType}</td>
                        <td className="py-2 px-3 font-mono text-[11px] text-[#3A6B74]">{row.idempotencyKey}</td>
                        <td className="py-2 px-3">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                              row.status === 'synced'
                                ? 'bg-[#E0F7F4] text-[#0F4C5C]'
                                : row.status === 'failed'
                                ? 'bg-[#FEE2E2] text-[#991B1B]'
                                : 'bg-[#FEF3C7] text-[#92400E]'
                            }`}
                          >
                            {row.status}
                          </span>
                        </td>
                        <td className="py-2 pl-3 text-right font-mono text-[11px] text-[#3A6B74]">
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
        <div className="fixed inset-0 z-50 bg-[#0F4C5C]/50 backdrop-blur-[2px] flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateOutlet}
            className="bg-[#F7FFFD] border border-[#A8DADC] rounded-[28px] p-5 w-full max-w-md space-y-4 shadow-2xl"
          >
            <h3 className="font-extrabold text-base text-[#0F4C5C]">Tambah Cabang Baru (Multi-Outlet)</h3>
            <div className="space-y-3">
              <div>
                <label className="text-xs font-bold text-[#3A6B74] block mb-1">Nama Outlet</label>
                <input
                  required
                  value={newOutletName}
                  onChange={(e) => setNewOutletName(e.target.value)}
                  placeholder="Contoh: H One Coffee — Senopati"
                  className="w-full rounded-2xl border border-[#A8DADC] bg-white px-3.5 py-2 text-sm text-[#0F4C5C]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-[#3A6B74] block mb-1">Kode Cabang</label>
                  <input
                    value={newOutletCode}
                    onChange={(e) => setNewOutletCode(e.target.value)}
                    placeholder="SNP"
                    maxLength={4}
                    className="w-full rounded-2xl border border-[#A8DADC] bg-white px-3.5 py-2 text-sm font-mono uppercase text-[#0F4C5C]"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-[#3A6B74] block mb-1">Mode Awal</label>
                  <select
                    value={newOutletMode}
                    onChange={(e) => setNewOutletMode(e.target.value as OperationMode)}
                    className="w-full rounded-2xl border border-[#A8DADC] bg-white px-3 py-2 text-xs font-bold text-[#0F4C5C]"
                  >
                    <option value="resto">Mode Resto</option>
                    <option value="cafe">Mode Cafe</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNewOutlet(false)}
                className="px-4 py-2 rounded-full border border-[#A8DADC] bg-white text-[#0F4C5C] text-xs font-bold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-full bg-[#187C81] text-[#F7FFFD] text-xs font-bold hover:bg-[#0F4C5C] cursor-pointer"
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
