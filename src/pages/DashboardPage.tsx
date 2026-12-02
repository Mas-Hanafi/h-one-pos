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
  ExternalLink,
} from 'lucide-react';
import { db } from '../db/dexie';
import { useAppStore } from '../store/useAppStore';
import { formatDateTime, formatIDR, formatTime } from '../lib/format';
import {
  fetchNeonAiInsights,
  isNeonApiConfigured,
  type NeonAiInsightsResponse,
} from '../lib/neonClient';
import { ReceiptModal } from '../components/ReceiptModal';
import type { Order } from '../types/pos';

export const DashboardPage: React.FC = () => {
  const activeOutletId = useAppStore((s) => s.activeOutletId);
  const [scope, setScope] = useState<'outlet' | 'all'>('outlet');
  const [previewOrder, setPreviewOrder] = useState<Order | null>(null);
  const [aiResult, setAiResult] = useState<NeonAiInsightsResponse | null>(null);
  const [aiLoading, setAiLoading] = useState(false);

  const outlets = useLiveQuery(() => db.outlets.toArray(), []) ?? [];
  const allOrders = useLiveQuery(() => db.orders.orderBy('createdAt').reverse().toArray(), []) ?? [];
  const allIngredients = useLiveQuery(() => db.ingredients.toArray(), []) ?? [];

  const scopedOrders = useMemo(
    () => (scope === 'all' ? allOrders : allOrders.filter((o) => o.outletId === activeOutletId)),
    [allOrders, scope, activeOutletId]
  );

  const paidOrders = useMemo(() => scopedOrders.filter((o) => o.status === 'paid'), [scopedOrders]);
  const openOrders = useMemo(() => scopedOrders.filter((o) => o.status === 'open'), [scopedOrders]);

  const scopedIngredients = useMemo(
    () => (scope === 'all' ? allIngredients : allIngredients.filter((i) => i.outletId === activeOutletId)),
    [allIngredients, scope, activeOutletId]
  );
  const lowStockCount = scopedIngredients.filter((i) => i.currentStock <= i.minStockAlert).length;

  const totalRevenue = paidOrders.reduce((s, o) => s + o.grandTotal, 0);
  const totalCogs = paidOrders.reduce((s, o) => s + o.totalCogs, 0);
  const grossProfit = totalRevenue - totalCogs;
  const grossMarginPct = totalRevenue > 0 ? Math.round((grossProfit / totalRevenue) * 100) : 0;
  const avgOrder = paidOrders.length > 0 ? Math.round(totalRevenue / paidOrders.length) : 0;

  // Chart data by order/time
  const chartData = useMemo(() => {
    return [...paidOrders]
      .reverse()
      .slice(-8)
      .map((o) => ({
        label: formatTime(o.paidAt || o.createdAt),
        Omzet: o.grandTotal,
        Laba: Math.max(0, o.grandTotal - o.totalCogs),
      }));
  }, [paidOrders]);

  // Top Selling Menu Items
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

  // Payment breakdown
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

  const handleRunAiAdvisor = async () => {
    if (!isNeonApiConfigured || aiLoading) return;
    setAiLoading(true);
    try {
      const res = await fetchNeonAiInsights({
        outletName: scope === 'all' ? 'Seluruh Cabang H One' : activeOutlet?.name ?? 'H One POS',
        totalRevenue,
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
        message: err instanceof Error ? err.message : 'Gagal menghubungi Neon AI Gateway',
      });
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header + Multi-Outlet Filter */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-[#2B1D14]">Dashboard Owner & Laporan Omzet</h2>
          <p className="text-xs text-[#6F5B4E]">
            Ringkasan performa penjualan, estimasi laba kotor berbasis resep (HPP), dan menu terlaris.
          </p>
        </div>

        <div className="inline-flex bg-[#FFFDF9] border border-[#E5DBCC] rounded-xl p-1 self-start">
          <button
            onClick={() => setScope('outlet')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
              scope === 'outlet' ? 'bg-[#2B1D14] text-white' : 'text-[#5A4638]'
            }`}
          >
            Cabang Aktif
          </button>
          <button
            onClick={() => setScope('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
              scope === 'all' ? 'bg-[#D9632B] text-white' : 'text-[#5A4638]'
            }`}
          >
            Semua Cabang ({outlets.length})
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="p-4 rounded-2xl bg-[#FFFDF9] border border-[#E5DBCC]">
          <div className="flex items-center justify-between text-xs text-[#6F5B4E] font-semibold">
            <span>Total Omzet</span>
            <TrendingUp className="w-4 h-4 text-[#D9632B]" />
          </div>
          <div className="text-xl sm:text-2xl font-extrabold mt-2 tabular-nums text-[#2B1D14]">
            {formatIDR(totalRevenue)}
          </div>
          <div className="text-[11px] text-[#2F7D4E] font-semibold mt-1">
            {paidOrders.length} transaksi lunas
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[#FFFDF9] border border-[#E5DBCC]">
          <div className="flex items-center justify-between text-xs text-[#6F5B4E] font-semibold">
            <span>Laba Kotor (Est. HPP)</span>
            <Wallet className="w-4 h-4 text-[#2F7D4E]" />
          </div>
          <div className="text-xl sm:text-2xl font-extrabold mt-2 tabular-nums text-[#2F7D4E]">
            {formatIDR(grossProfit)}
          </div>
          <div className="text-[11px] text-[#6F5B4E] mt-1 tabular-nums">
            Margin {grossMarginPct}% • HPP {formatIDR(totalCogs)}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[#FFFDF9] border border-[#E5DBCC]">
          <div className="flex items-center justify-between text-xs text-[#6F5B4E] font-semibold">
            <span>Rata-Rata Struk</span>
            <Receipt className="w-4 h-4 text-[#2B1D14]" />
          </div>
          <div className="text-xl sm:text-2xl font-extrabold mt-2 tabular-nums text-[#2B1D14]">
            {formatIDR(avgOrder)}
          </div>
          <div className="text-[11px] text-[#BA4E1B] font-semibold mt-1">
            {openOrders.length} Open Bill berjalan
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[#FFFDF9] border border-[#E5DBCC]">
          <div className="flex items-center justify-between text-xs text-[#6F5B4E] font-semibold">
            <span>Kesehatan Stok</span>
            <AlertTriangle className={`w-4 h-4 ${lowStockCount > 0 ? 'text-[#C23B2B]' : 'text-[#2F7D4E]'}`} />
          </div>
          <div className="text-xl sm:text-2xl font-extrabold mt-2 tabular-nums">
            {lowStockCount > 0 ? (
              <span className="text-[#C23B2B]">{lowStockCount} Menipis</span>
            ) : (
              <span className="text-[#2F7D4E]">Semua Aman</span>
            )}
          </div>
          <div className="text-[11px] text-[#6F5B4E] mt-1">
            Dari {scopedIngredients.length} bahan baku terpantau
          </div>
        </div>
      </div>

      {/* Neon AI Gateway Business Advisor */}
      {isNeonApiConfigured && (
        <div className="p-5 rounded-2xl bg-[#2B1D14] text-[#F7F3EC] space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#D9632B] text-white flex items-center justify-center shrink-0">
                <Sparkles className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-extrabold text-sm">AI Business Advisor (Neon AI Gateway)</h3>
                <p className="text-[11px] text-[#D8CBB8]">
                  Analisa otomatis omzet, margin HPP, menu terlaris, dan stok menipis menggunakan Neon AI Gateway.
                </p>
              </div>
            </div>
            <button
              onClick={handleRunAiAdvisor}
              disabled={aiLoading}
              className="px-4 py-2 rounded-xl bg-[#D9632B] text-white text-xs font-extrabold hover:bg-[#BA4E1B] disabled:opacity-60 self-start sm:self-auto shrink-0"
            >
              {aiLoading ? 'Menganalisa...' : 'Minta Rekomendasi AI'}
            </button>
          </div>

          {aiResult && (
            <div className="p-3.5 rounded-xl bg-white/10 border border-white/15 text-xs space-y-2">
              {aiResult.status === 'completed' ? (
                <>
                  <div className="text-[10px] font-mono text-[#FDBA74]">Model: {aiResult.model}</div>
                  <div className="whitespace-pre-line leading-relaxed">{aiResult.insight}</div>
                </>
              ) : aiResult.status === 'credits_required' ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <strong>Neon AI Gateway Terhubung</strong> ({aiResult.catalogCount} model ditemukan di katalog), namun akun belum memiliki AI Gateway credits.
                  </div>
                  {aiResult.recoveryUrl && (
                    <a
                      href={aiResult.recoveryUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#D9632B] text-white font-bold"
                    >
                      Tambah Credits
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              ) : (
                <div className="text-[#FCA5A5]">{aiResult.message || 'Terjadi kendala saat memanggil AI Gateway.'}</div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Charts + Top Menu */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 p-5 rounded-2xl bg-[#FFFDF9] border border-[#E5DBCC] space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-extrabold text-sm">Grafik Omzet vs Laba Kotor</h3>
              <p className="text-[11px] text-[#6F5B4E]">Perbandingan transaksi terbaru</p>
            </div>
          </div>
          <div className="h-64 w-full">
            {chartData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-[#6F5B4E]">
                Belum ada transaksi lunas pada filter ini.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#EDE5D8" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#6F5B4E' }} />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#6F5B4E' }}
                    tickFormatter={(v: number) => `${Math.round(v / 1000)}k`}
                  />
                  <Tooltip
                    formatter={(val: number) => formatIDR(val)}
                    contentStyle={{
                      backgroundColor: '#FFFDF9',
                      borderColor: '#E5DBCC',
                      borderRadius: '12px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="Omzet" fill="#D9632B" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="Laba" fill="#2F7D4E" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Top Menu & Payment Breakdown */}
        <div className="space-y-5">
          <div className="p-5 rounded-2xl bg-[#FFFDF9] border border-[#E5DBCC] space-y-3">
            <h3 className="font-extrabold text-sm flex items-center gap-1.5">
              <Award className="w-4 h-4 text-[#D9632B]" />
              Menu Terlaris
            </h3>
            {topMenus.length === 0 ? (
              <div className="text-xs text-[#6F5B4E]">Belum ada data penjualan.</div>
            ) : (
              <div className="space-y-2.5">
                {topMenus.map((m, idx) => (
                  <div key={m.name} className="flex items-center justify-between text-xs gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-5 h-5 rounded-md bg-[#FCECE3] text-[#BA4E1B] font-extrabold text-[10px] flex items-center justify-center shrink-0">
                        {idx + 1}
                      </span>
                      <span className="font-bold truncate">{m.name}</span>
                    </div>
                    <div className="text-right shrink-0 tabular-nums">
                      <div className="font-extrabold">{m.qty}x</div>
                      <div className="text-[10px] text-[#6F5B4E]">{formatIDR(m.revenue)}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="p-5 rounded-2xl bg-[#FFFDF9] border border-[#E5DBCC] space-y-2.5">
            <h3 className="font-extrabold text-sm">Rekap Metode Pembayaran</h3>
            {paymentSummary.map((p) => (
              <div key={p.method} className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#6F5B4E]">
                  {p.method} ({p.count})
                </span>
                <span className="font-extrabold tabular-nums">{formatIDR(p.total)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Recent Transactions Table */}
      <div className="p-5 rounded-2xl bg-[#FFFDF9] border border-[#E5DBCC] space-y-3">
        <h3 className="font-extrabold text-sm">Riwayat Transaksi Terbaru</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#E5DBCC] text-[#6F5B4E]">
                <th className="py-2 pr-3">Invoice</th>
                <th className="py-2 px-3">Pelanggan / Meja</th>
                <th className="py-2 px-3">Metode</th>
                <th className="py-2 px-3">Sync</th>
                <th className="py-2 px-3 text-right">Total</th>
                <th className="py-2 pl-3 text-right">Struk</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EDE5D8]">
              {scopedOrders.slice(0, 15).map((o) => (
                <tr key={o.id}>
                  <td className="py-2.5 pr-3">
                    <div className="font-mono font-bold text-[11px]">{o.invoiceNumber}</div>
                    <div className="text-[10px] text-[#6F5B4E]">{formatDateTime(o.createdAt)}</div>
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-bold">{o.customerName}</div>
                    <div className="text-[10px] text-[#6F5B4E]">
                      {o.tableName || 'Takeaway'} • {o.items.length} item
                    </div>
                  </td>
                  <td className="py-2.5 px-3 uppercase font-bold text-[11px]">
                    {o.status === 'open' ? (
                      <span className="px-2 py-0.5 rounded-full bg-[#FEF3C7] text-[#92400E]">OPEN BILL</span>
                    ) : (
                      o.paymentMethod || '-'
                    )}
                  </td>
                  <td className="py-2.5 px-3">
                    {o.syncedAt ? (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#2F7D4E]">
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
                  <td className="py-2.5 px-3 text-right font-extrabold tabular-nums">
                    {formatIDR(o.grandTotal)}
                  </td>
                  <td className="py-2.5 pl-3 text-right">
                    <button
                      onClick={() => setPreviewOrder(o)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FAF6F0] border border-[#E5DBCC] hover:border-[#D9632B] text-[11px] font-bold"
                    >
                      <Printer className="w-3 h-3" />
                      Struk
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {previewOrder && previewOutlet && (
        <ReceiptModal
          order={previewOrder}
          outlet={previewOutlet}
          onClose={() => setPreviewOrder(null)}
        />
      )}
    </div>
  );
};
