import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import {
  TrendingUp,
  Wallet,
  Receipt,
  AlertTriangle,
  Award,
  Printer,
  Cloud,
  WifiOff,
  Sparkles,
  Download,
  Landmark,
  ShieldCheck,
  Ban,
} from 'lucide-react';
import { db } from '../db/dexie';
import { useAppStore, useIsEffectivelyOnline } from '../store/useAppStore';
import { downloadCsvFile, formatDateTime, formatIDR, formatTime } from '../lib/format';
import {
  fetchNeonAiInsights,
  isNeonApiConfigured,
  type NeonAiInsightsResponse,
} from '../lib/neonClient';
import { getOrderNetSales, getOrderTotalItemQty } from '../services/posService';
import { ReceiptModal } from '../components/ReceiptModal';
import { VoidOrderModal } from '../components/VoidOrderModal';
import type { Order } from '../types/pos';

export const DashboardPage: React.FC = () => {
  const activeOutletId = useAppStore((s) => s.activeOutletId);
  const isOnline = useIsEffectivelyOnline();
  const [scope, setScope] = useState<'outlet' | 'all'>('outlet');
  const [previewOrder, setPreviewOrder] = useState<Order | null>(null);
  const [voidTarget, setVoidTarget] = useState<Order | null>(null);
  const [aiResult, setAiResult] = useState<NeonAiInsightsResponse | null>(null);
  const [aiLoading, setAiLoading] = useState(false);

  const outlets = useLiveQuery(() => db.outlets.toArray(), []) ?? [];
  const allOrders = useLiveQuery(() => db.orders.orderBy('createdAt').reverse().toArray(), []) ?? [];
  const allIngredients = useLiveQuery(() => db.ingredients.toArray(), []) ?? [];
  const auditLogs = useLiveQuery(() => db.auditLogs.orderBy('createdAt').reverse().limit(20).toArray(), []) ?? [];

  const scopedOrders = useMemo(
    () => (scope === 'all' ? allOrders : allOrders.filter((o) => o.outletId === activeOutletId)),
    [allOrders, scope, activeOutletId]
  );

  const paidOrders = useMemo(() => scopedOrders.filter((o) => o.status === 'paid'), [scopedOrders]);
  const openOrders = useMemo(() => scopedOrders.filter((o) => o.status === 'open'), [scopedOrders]);
  const voidOrders = useMemo(() => scopedOrders.filter((o) => o.status === 'void'), [scopedOrders]);

  const scopedIngredients = useMemo(
    () => (scope === 'all' ? allIngredients : allIngredients.filter((i) => i.outletId === activeOutletId)),
    [allIngredients, scope, activeOutletId]
  );
  const lowStockCount = scopedIngredients.filter((i) => i.currentStock <= i.minStockAlert).length;

  // Standar Akuntansi HORECA Indonesia: pisahkan Net Sales, Service Charge, PBJT & Laba Kotor (Net - HPP)
  const netSalesTotal = paidOrders.reduce((s, o) => s + getOrderNetSales(o), 0);
  const serviceChargeTotal = paidOrders.reduce((s, o) => s + o.serviceChargeAmount, 0);
  const pbjtTaxTotal = paidOrders.reduce((s, o) => s + o.taxAmount, 0);
  const grossBillTotal = paidOrders.reduce((s, o) => s + o.grandTotal, 0);
  const totalCogs = paidOrders.reduce((s, o) => s + o.totalCogs, 0);
  const grossProfit = Math.max(0, netSalesTotal - totalCogs);
  const grossMarginPct = netSalesTotal > 0 ? Math.round((grossProfit / netSalesTotal) * 100) : 0;
  const avgOrder = paidOrders.length > 0 ? Math.round(grossBillTotal / paidOrders.length) : 0;

  const chartData = useMemo(() => {
    return [...paidOrders]
      .reverse()
      .slice(-8)
      .map((o) => {
        const net = getOrderNetSales(o);
        return {
          label: formatTime(o.paidAt || o.createdAt),
          'Penjualan Bersih': net,
          'Laba Kotor': Math.max(0, net - o.totalCogs),
        };
      });
  }, [paidOrders]);

  const topMenus = useMemo(() => {
    const map = new Map<string, { name: string; qty: number; revenue: number }>();
    for (const o of paidOrders) {
      for (const item of o.items) {
        const cur = map.get(item.nameSnapshot) ?? { name: item.nameSnapshot, qty: 0, revenue: 0 };
        cur.qty += item.qty;
        cur.revenue += item.lineTotal;
        map.set(item.nameSnapshot, cur);
      }
    }
    return Array.from(map.values())
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 6);
  }, [paidOrders]);

  const paymentSummary = useMemo(() => {
    const methods = ['qris', 'cash', 'card', 'transfer'] as const;
    return methods.map((m) => ({
      method: m.toUpperCase(),
      total: paidOrders.filter((o) => o.paymentMethod === m).reduce((s, o) => s + o.grandTotal, 0),
      count: paidOrders.filter((o) => o.paymentMethod === m).length,
    }));
  }, [paidOrders]);

  const previewOutlet = previewOrder
    ? outlets.find((o) => o.id === previewOrder.outletId) ?? outlets[0]
    : undefined;

  const activeOutlet = outlets.find((o) => o.id === activeOutletId) ?? outlets[0];

  const handleRunInsights = async () => {
    if (!isNeonApiConfigured || aiLoading) return;
    setAiLoading(true);
    try {
      const res = await fetchNeonAiInsights({
        outletName: scope === 'all' ? 'Seluruh Cabang H One' : activeOutlet?.name ?? 'H One POS',
        netSales: netSalesTotal,
        totalRevenue: grossBillTotal,
        grossProfit,
        grossMarginPct,
        orderCount: paidOrders.length,
        topMenus,
        lowStockNames: scopedIngredients
          .filter((i) => i.currentStock <= i.minStockAlert)
          .map((i) => i.name),
      });
      setAiResult(res);
    } catch (err) {
      setAiResult({
        ok: false,
        status: 'gateway_error',
        message: err instanceof Error ? err.message : 'Gagal memuat analisa operasional.',
      });
    } finally {
      setAiLoading(false);
    }
  };

  const handleExportSptpdCsv = () => {
    const outletMap = new Map(outlets.map((o) => [o.id, o]));
    const headers = [
      'No Invoice',
      'Tanggal',
      'Outlet',
      'NPWPD',
      'Status',
      'Pelanggan',
      'Metode Bayar',
      'Subtotal',
      'Diskon & Poin',
      'Penjualan Bersih (Net)',
      'Service Charge',
      'DPP PBJT',
      'PBJT (UU HKPD)',
      'Total Tagihan (Gross)',
      'HPP (COGS)',
      'Laba Kotor',
      'Alasan Void',
    ];
    const rows = scopedOrders.map((o) => {
      const out = outletMap.get(o.outletId);
      const net = getOrderNetSales(o);
      const dpp = o.dppAmount || net + o.serviceChargeAmount;
      return [
        o.invoiceNumber,
        formatDateTime(o.paidAt || o.createdAt),
        out?.name || o.outletId,
        out?.npwpd || '-',
        o.status.toUpperCase(),
        o.customerName,
        o.paymentMethod ? o.paymentMethod.toUpperCase() : '-',
        o.subtotal,
        o.discountAmount + o.pointsDiscountAmount,
        net,
        o.serviceChargeAmount,
        dpp,
        o.taxAmount,
        o.grandTotal,
        o.totalCogs,
        Math.max(0, net - o.totalCogs),
        o.voidReason || '',
      ];
    });
    const tag = scope === 'all' ? 'semua-cabang' : activeOutlet?.code?.toLowerCase() || 'outlet';
    downloadCsvFile(`h-one-pos-sptpd-pbjt-${tag}.csv`, headers, rows);
  };

  return (
    <div className="space-y-5">
      {/* Header + Scope Toggle + SPTPD Export */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-[#0F4C5C]">Dashboard Owner, HPP & Rekap PBJT</h2>
          <p className="text-xs text-[#3A6B74]">
            Pemisahan akuntansi HORECA: Penjualan Bersih, Liabilitas Service Charge, PBJT 10% (SPTPD), dan margin laba kotor.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportSptpdCsv}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#E0F7F4] border border-[#2A9D8F]/50 text-[#0F4C5C] text-xs font-extrabold hover:bg-[#C9EFEA] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#187C81]" />
            Ekspor CSV SPTPD PBJT
          </button>

          <div className="inline-flex bg-white border border-[#A8DADC] rounded-full p-1">
            <button
              type="button"
              onClick={() => setScope('outlet')}
              className={`px-3.5 py-1.5 rounded-full text-xs font-bold cursor-pointer ${
                scope === 'outlet' ? 'bg-[#0F4C5C] text-[#F7FFFD]' : 'text-[#3A6B74]'
              }`}
            >
              Cabang Aktif
            </button>
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`px-3.5 py-1.5 rounded-full text-xs font-bold cursor-pointer ${
                scope === 'all' ? 'bg-[#187C81] text-[#F7FFFD]' : 'text-[#3A6B74]'
              }`}
            >
              Semua Cabang ({outlets.length})
            </button>
          </div>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="p-5 rounded-3xl bg-white border border-[#A8DADC]/70 shadow-xs">
          <div className="flex items-center justify-between text-xs text-[#3A6B74] font-bold">
            <span>Penjualan Bersih (Net)</span>
            <TrendingUp className="w-4 h-4 text-[#187C81]" />
          </div>
          <div className="text-xl sm:text-2xl font-extrabold mt-2 tabular-nums text-[#0F4C5C]">
            {formatIDR(netSalesTotal)}
          </div>
          <div className="text-[11px] text-[#2A9D8F] font-bold mt-1">
            {paidOrders.length} lunas • Bruto {formatIDR(grossBillTotal)}
          </div>
        </div>

        <div className="p-5 rounded-3xl bg-white border border-[#A8DADC]/70 shadow-xs">
          <div className="flex items-center justify-between text-xs text-[#3A6B74] font-bold">
            <span>Laba Kotor (Net − HPP)</span>
            <Wallet className="w-4 h-4 text-[#2A9D8F]" />
          </div>
          <div className="text-xl sm:text-2xl font-extrabold mt-2 tabular-nums text-[#187C81]">
            {formatIDR(grossProfit)}
          </div>
          <div className="text-[11px] text-[#3A6B74] mt-1 tabular-nums">
            Margin {grossMarginPct}% • HPP {formatIDR(totalCogs)}
          </div>
        </div>

        <div className="p-5 rounded-3xl bg-[#E0F7F4]/70 border border-[#A8DADC] shadow-xs">
          <div className="flex items-center justify-between text-xs text-[#0F4C5C] font-bold">
            <span>Liabilitas PBJT & Service</span>
            <Landmark className="w-4 h-4 text-[#187C81]" />
          </div>
          <div className="text-xl sm:text-2xl font-extrabold mt-2 tabular-nums text-[#0F4C5C]">
            {formatIDR(pbjtTaxTotal)}
          </div>
          <div className="text-[11px] text-[#3A6B74] font-semibold mt-1 tabular-nums">
            PBJT (SPTPD) • Service {formatIDR(serviceChargeTotal)}
          </div>
        </div>

        <div className="p-5 rounded-3xl bg-white border border-[#A8DADC]/70 shadow-xs">
          <div className="flex items-center justify-between text-xs text-[#3A6B74] font-bold">
            <span>Rata-Rata & Kesehatan Stok</span>
            <AlertTriangle className={`w-4 h-4 ${lowStockCount > 0 ? 'text-[#B91C1C]' : 'text-[#2A9D8F]'}`} />
          </div>
          <div className="text-xl sm:text-2xl font-extrabold mt-2 tabular-nums text-[#0F4C5C]">
            {formatIDR(avgOrder)}
          </div>
          <div className="text-[11px] mt-1 font-bold">
            <span className="text-[#187C81]">{openOrders.length} Open Bill</span>
            {voidOrders.length > 0 && <span className="text-[#B91C1C]"> • {voidOrders.length} VOID</span>}
            {lowStockCount > 0 && <span className="text-[#B91C1C]"> • {lowStockCount} stok menipis</span>}
          </div>
        </div>
      </div>

      {/* Operational Insights Banner — Deep Petroleum Teal */}
      {isNeonApiConfigured && (
        <div className="p-5 rounded-[28px] bg-gradient-to-r from-[#0F4C5C] to-[#187C81] text-[#F7FFFD] space-y-3 shadow-md">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-white/15 text-[#A8DADC] flex items-center justify-center shrink-0">
                <Sparkles className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-extrabold text-sm">Analisa Operasional & Margin HORECA</h3>
                <p className="text-[11px] text-[#E0F7F4]/85">
                  Rekomendasi taktis otomatis berbasis penjualan bersih, margin HPP, menu terlaris, dan stok kritis.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleRunInsights}
              disabled={aiLoading}
              className="px-5 py-2.5 rounded-full bg-[#F7FFFD] text-[#0F4C5C] text-xs font-extrabold hover:bg-[#E0F7F4] disabled:opacity-60 self-start sm:self-auto shrink-0 cursor-pointer"
            >
              {aiLoading ? 'Menganalisa...' : 'Jalankan Analisa Outlet'}
            </button>
          </div>

          {aiResult && (
            <div className="p-4 rounded-2xl bg-white/10 border border-white/15 text-xs space-y-1.5">
              {aiResult.status === 'completed' ? (
                <>
                  <div className="text-[10px] font-mono text-[#A8DADC]">Engine: {aiResult.model}</div>
                  <div className="whitespace-pre-line leading-relaxed text-[#F7FFFD]">{aiResult.insight}</div>
                </>
              ) : (
                <div className="text-[#FCA5A5]">{aiResult.message || 'Gagal memuat analisa operasional.'}</div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Charts + Top Menu */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 p-5 rounded-[28px] bg-white border border-[#A8DADC]/70 space-y-4">
          <div>
            <h3 className="font-extrabold text-sm text-[#0F4C5C]">Grafik Penjualan Bersih vs Laba Kotor</h3>
            <p className="text-[11px] text-[#3A6B74]">Perbandingan transaksi lunas terbaru (di luar titipan PBJT & Service)</p>
          </div>
          <div className="h-64 w-full">
            {chartData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-[#3A6B74]">
                Belum ada transaksi lunas pada filter ini.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E0F7F4" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#3A6B74' }} />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#3A6B74' }}
                    tickFormatter={(v: number) => `${Math.round(v / 1000)}k`}
                  />
                  <Tooltip
                    formatter={(val: number) => formatIDR(val)}
                    contentStyle={{
                      backgroundColor: '#F7FFFD',
                      borderColor: '#A8DADC',
                      borderRadius: '16px',
                      fontSize: '12px',
                      color: '#0F4C5C',
                    }}
                  />
                  <Bar dataKey="Penjualan Bersih" fill="#187C81" radius={[8, 8, 0, 0]} />
                  <Bar dataKey="Laba Kotor" fill="#2A9D8F" radius={[8, 8, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Top Menu & Payment Breakdown */}
        <div className="space-y-5">
          <div className="p-5 rounded-[28px] bg-white border border-[#A8DADC]/70 space-y-3">
            <div>
              <h3 className="font-extrabold text-sm text-[#0F4C5C] flex items-center gap-1.5">
                <Award className="w-4 h-4 text-[#187C81]" />
                Menu Terlaris
              </h3>
              <p className="text-[10px] text-[#3A6B74]">Nominal termasuk varian & add-on terpilih</p>
            </div>
            {topMenus.length === 0 ? (
              <div className="text-xs text-[#3A6B74]">Belum ada data penjualan.</div>
            ) : (
              <div className="space-y-2.5">
                {topMenus.map((m, idx) => (
                  <div key={m.name} className="flex items-center justify-between text-xs gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-6 h-6 rounded-full bg-[#E0F7F4] text-[#0F4C5C] font-extrabold text-[10px] flex items-center justify-center shrink-0">
                        {idx + 1}
                      </span>
                      <span className="font-bold text-[#0F4C5C] truncate">{m.name}</span>
                    </div>
                    <div className="text-right shrink-0 tabular-nums">
                      <div className="font-extrabold text-[#0F4C5C]">{m.qty}x</div>
                      <div className="text-[10px] text-[#3A6B74]">{formatIDR(m.revenue)}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="p-5 rounded-[28px] bg-white border border-[#A8DADC]/70 space-y-2.5">
            <h3 className="font-extrabold text-sm text-[#0F4C5C] flex items-center gap-1.5">
              <Receipt className="w-4 h-4 text-[#187C81]" />
              Rekap Metode Pembayaran
            </h3>
            {paymentSummary.map((p) => (
              <div key={p.method} className="flex items-center justify-between text-xs">
                <span className="font-bold text-[#3A6B74]">
                  {p.method} ({p.count})
                </span>
                <span className="font-extrabold tabular-nums text-[#0F4C5C]">{formatIDR(p.total)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Recent Transactions Table */}
      <div className="p-5 rounded-[28px] bg-white border border-[#A8DADC]/70 space-y-3">
        <h3 className="font-extrabold text-sm text-[#0F4C5C]">Riwayat Transaksi & Kontrol VOID</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#A8DADC]/60 text-[#3A6B74]">
                <th className="py-2.5 pr-3">Invoice</th>
                <th className="py-2.5 px-3">Pelanggan / Meja</th>
                <th className="py-2.5 px-3">Status / Metode</th>
                <th className="py-2.5 px-3">Sync</th>
                <th className="py-2.5 px-3 text-right">PBJT</th>
                <th className="py-2.5 px-3 text-right">Total</th>
                <th className="py-2.5 pl-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E0F7F4]">
              {scopedOrders.slice(0, 20).map((o) => (
                <tr key={o.id} className={o.status === 'void' ? 'opacity-65' : ''}>
                  <td className="py-2.5 pr-3">
                    <div className="font-mono font-bold text-[11px] text-[#0F4C5C]">{o.invoiceNumber}</div>
                    <div className="text-[10px] text-[#3A6B74]">{formatDateTime(o.createdAt)}</div>
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-bold text-[#0F4C5C]">{o.customerName}</div>
                    <div className="text-[10px] text-[#3A6B74]">
                      {o.tableName || 'Takeaway'} • {getOrderTotalItemQty(o)} item
                    </div>
                  </td>
                  <td className="py-2.5 px-3 uppercase font-bold text-[11px]">
                    {o.status === 'open' ? (
                      <span className="px-2.5 py-0.5 rounded-full bg-[#FEF3C7] text-[#92400E]">OPEN BILL</span>
                    ) : o.status === 'void' ? (
                      <span className="px-2.5 py-0.5 rounded-full bg-[#FEE2E2] text-[#991B1B]">VOID</span>
                    ) : (
                      <span className="px-2.5 py-0.5 rounded-full bg-[#E0F7F4] text-[#0F4C5C]">
                        {o.paymentMethod || 'LUNAS'}
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-3">
                    {o.syncedAt ? (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#2A9D8F]">
                        <Cloud className="w-3.5 h-3.5" />
                        Synced
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#D97706]">
                        <WifiOff className="w-3.5 h-3.5" />
                        Pending
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-[#3A6B74]">
                    {formatIDR(o.taxAmount)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-extrabold tabular-nums text-[#0F4C5C]">
                    {formatIDR(o.grandTotal)}
                  </td>
                  <td className="py-2.5 pl-3 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setPreviewOrder(o)}
                        className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#E0F7F4] text-[#0F4C5C] hover:bg-[#A8DADC]/70 text-[11px] font-bold cursor-pointer"
                      >
                        <Printer className="w-3 h-3 text-[#187C81]" />
                        Struk
                      </button>
                      {o.status !== 'void' && (
                        <button
                          type="button"
                          onClick={() => setVoidTarget(o)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#FEE2E2] text-[#991B1B] hover:bg-[#FECACA] text-[11px] font-bold cursor-pointer"
                          title="Batalkan transaksi dengan PIN Owner/Manager"
                        >
                          <Ban className="w-3 h-3" />
                          Void
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Audit Trail Log */}
      {auditLogs.length > 0 && (
        <div className="p-5 rounded-[28px] bg-white border border-[#A8DADC]/70 space-y-3">
          <h3 className="font-extrabold text-sm text-[#0F4C5C] flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-[#187C81]" />
            Audit Trail Keamanan (VOID, Split Bill & Tutup Shift)
          </h3>
          <div className="space-y-2">
            {auditLogs.slice(0, 10).map((log) => (
              <div
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-2 text-xs py-2 border-b border-[#E0F7F4] last:border-0"
              >
                <div>
                  <span className="px-2 py-0.5 rounded-full bg-[#E0F7F4] text-[#0F4C5C] font-extrabold text-[10px] uppercase mr-2">
                    {log.action.replace('_', ' ')}
                  </span>
                  <span className="font-bold text-[#0F4C5C]">{log.actorName}</span>
                  <span className="text-[#3A6B74] ml-2">{log.reason}</span>
                </div>
                <span className="font-mono text-[11px] text-[#3A6B74]">
                  {formatDateTime(log.createdAt)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {previewOrder && previewOutlet && (
        <ReceiptModal
          order={previewOrder}
          outlet={previewOutlet}
          onClose={() => setPreviewOrder(null)}
          onRequestVoid={(ord) => {
            setPreviewOrder(null);
            setVoidTarget(ord);
          }}
        />
      )}

      {voidTarget && (
        <VoidOrderModal
          order={voidTarget}
          isOnline={isOnline}
          onClose={() => setVoidTarget(null)}
          onVoided={() => setVoidTarget(null)}
        />
      )}
    </div>
  );
};
