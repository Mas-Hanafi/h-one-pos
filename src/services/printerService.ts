import { escapeHtml, formatDateTime, formatIDR } from '../lib/format';
import { getOrderNetSales } from './posService';
import type { Order, Outlet, Shift } from '../types/pos';

/**
 * Hardware Abstraction Layer (HAL) for Thermal Receipt & Shift X/Z Printing.
 * Compliant with Indonesian HORECA 2026 standards (UU HKPD No. 1/2022 PBJT + NPWPD + DPP)
 * and hardened against XSS & strict Content-Security-Policy (no inline <script>).
 */
export function buildPlainTextReceipt(order: Order, outlet: Outlet): string {
  const width = outlet.receiptPaperWidth === 80 ? 44 : 32;
  const line = '-'.repeat(width);
  const rows: string[] = [];

  rows.push(outlet.name.toUpperCase());
  if (outlet.address) rows.push(outlet.address);
  if (outlet.phone) rows.push(`Telp : ${outlet.phone}`);
  if (outlet.npwpd) rows.push(`NPWPD: ${outlet.npwpd}`);
  rows.push(line);
  if (order.status === 'open') {
    rows.push('*** TAGIHAN SEMENTARA (OPEN BILL) ***');
  } else if (order.status === 'void') {
    rows.push('*** TRANSAKSI DIBATALKAN (VOID) ***');
  }
  rows.push(`No   : ${order.invoiceNumber}`);
  rows.push(`Tgl  : ${formatDateTime(order.paidAt || order.createdAt)}`);
  rows.push(`Tipe : ${order.orderType === 'dine_in' ? `Dine-in (${order.tableName || '-'})` : 'Takeaway'}`);
  rows.push(`Tamu : ${order.customerName}`);
  if (order.memberName) rows.push(`Member: ${order.memberName}`);
  rows.push(line);

  for (const item of order.items) {
    const title = item.variantName ? `${item.nameSnapshot} (${item.variantName})` : item.nameSnapshot;
    rows.push(`${item.qty}x ${title}`);
    if (item.modifiers.length > 0) {
      rows.push(`   + ${item.modifiers.map((m) => m.optionName).join(', ')}`);
    }
    if (item.notes) {
      rows.push(`   Catatan: ${item.notes}`);
    }
    rows.push(`   ${formatIDR(item.lineTotal)}`);
  }

  const dpp = order.dppAmount || getOrderNetSales(order) + order.serviceChargeAmount;
  rows.push(line);
  rows.push(`Subtotal        : ${formatIDR(order.subtotal)}`);
  if (order.discountAmount > 0) {
    rows.push(`Diskon          : -${formatIDR(order.discountAmount)}`);
  }
  if (order.pointsDiscountAmount > 0) {
    rows.push(`Tukar Poin      : -${formatIDR(order.pointsDiscountAmount)}`);
  }
  if (order.serviceChargeAmount > 0) {
    rows.push(`Service (${outlet.serviceChargeRate}%)   : ${formatIDR(order.serviceChargeAmount)}`);
  }
  if (order.taxAmount > 0) {
    rows.push(`DPP             : ${formatIDR(dpp)}`);
    rows.push(`PBJT (${outlet.taxRate}%)      : ${formatIDR(order.taxAmount)}`);
  }
  rows.push(line);
  rows.push(`TOTAL           : ${formatIDR(order.grandTotal)}`);
  if (order.paymentMethod) {
    rows.push(`Bayar (${order.paymentMethod.toUpperCase()}) : ${formatIDR(order.amountTendered ?? order.grandTotal)}`);
  }
  if (order.changeAmount && order.changeAmount > 0) {
    rows.push(`Kembalian       : ${formatIDR(order.changeAmount)}`);
  }
  if (order.pointsEarned > 0) {
    rows.push(`Poin Didapat    : +${order.pointsEarned} poin`);
  }
  if (order.status === 'void' && order.voidReason) {
    rows.push(`Alasan VOID     : ${order.voidReason}`);
  }
  rows.push(line);
  rows.push(outlet.receiptFooter || 'Terima kasih telah berkunjung!');
  rows.push('H One POS • Sistem Kasir HORECA');

  return rows.join('\n');
}

export function openWhatsAppReceipt(order: Order, outlet: Outlet, phone?: string): void {
  const text = buildPlainTextReceipt(order, outlet);
  const cleanPhone = (phone || '').replace(/[^0-9]/g, '');
  const normalizedPhone = cleanPhone.startsWith('0') ? `62${cleanPhone.slice(1)}` : cleanPhone;
  const baseUrl = normalizedPhone
    ? `https://wa.me/${normalizedPhone}?text=`
    : `https://wa.me/?text=`;
  window.open(`${baseUrl}${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
}

export function printViaRawBTAndroid(order: Order, outlet: Outlet): void {
  const text = `${buildPlainTextReceipt(order, outlet)}\n\n\n`;
  const encoded = btoa(unescape(encodeURIComponent(text)));
  window.location.href = `rawbt:base64,${encoded}`;
}

export function printThermalBrowser(order: Order, outlet: Outlet): void {
  const paperMm = outlet.receiptPaperWidth === 80 ? '80mm' : '58mm';
  const popup = window.open('', '_blank', 'width=380,height=680');
  if (!popup) {
    window.print();
    return;
  }

  const dpp = order.dppAmount || getOrderNetSales(order) + order.serviceChargeAmount;
  const statusBanner =
    order.status === 'open'
      ? '<div class="banner">TAGIHAN SEMENTARA (OPEN BILL)</div>'
      : order.status === 'void'
      ? '<div class="banner void">TRANSAKSI DIBATALKAN (VOID)</div>'
      : '';

  const itemsHtml = order.items
    .map((item) => {
      const variant = item.variantName ? ` (${escapeHtml(item.variantName)})` : '';
      const mods =
        item.modifiers.length > 0
          ? `<div class="sub">+ ${item.modifiers.map((m) => escapeHtml(m.optionName)).join(', ')}</div>`
          : '';
      const note = item.notes ? `<div class="sub">Catatan: ${escapeHtml(item.notes)}</div>` : '';
      return `
        <div class="item">
          <div class="row">
            <span>${item.qty}x ${escapeHtml(item.nameSnapshot)}${variant}</span>
            <span>${escapeHtml(formatIDR(item.lineTotal))}</span>
          </div>
          ${mods}
          ${note}
        </div>
      `;
    })
    .join('');

  popup.document.write(`<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <title>Struk ${escapeHtml(order.invoiceNumber)}</title>
  <style>
    @page { size: ${paperMm} auto; margin: 2mm; }
    body {
      font-family: 'Courier New', monospace;
      width: ${paperMm};
      margin: 0 auto;
      padding: 6px;
      color: #0F4C5C;
      font-size: 11px;
      line-height: 1.38;
    }
    .center { text-align: center; }
    .bold { font-weight: 700; }
    .divider { border-top: 1px dashed #0F4C5C; margin: 6px 0; opacity: 0.65; }
    .row { display: flex; justify-content: space-between; gap: 6px; }
    .item { margin-bottom: 4px; }
    .sub { font-size: 10px; color: #35606B; padding-left: 10px; }
    .total { font-size: 13px; font-weight: 700; color: #0F4C5C; }
    .banner { text-align: center; font-weight: 700; border: 1px solid #0F4C5C; padding: 3px; margin: 4px 0; font-size: 10px; }
    .banner.void { border-color: #B91C1C; color: #B91C1C; }
  </style>
</head>
<body>
  <div class="center" style="margin-bottom:4px;">
    <img src="${escapeHtml(window.location.origin)}/logo-hone.png" alt="H ONE" style="height:20px;width:auto;" />
  </div>
  <div class="center bold" style="font-size: 13px;">${escapeHtml(outlet.name)}</div>
  <div class="center">${escapeHtml(outlet.address)}</div>
  <div class="center">Telp: ${escapeHtml(outlet.phone)}</div>
  ${outlet.npwpd ? `<div class="center bold" style="font-size:10px;">NPWPD: ${escapeHtml(outlet.npwpd)}</div>` : ''}
  ${statusBanner}
  <div class="divider"></div>
  <div>No: ${escapeHtml(order.invoiceNumber)}</div>
  <div>Tgl: ${escapeHtml(formatDateTime(order.paidAt || order.createdAt))}</div>
  <div>${order.orderType === 'dine_in' ? `Meja: ${escapeHtml(order.tableName || '-')}` : 'Takeaway'} • ${escapeHtml(order.customerName)}</div>
  ${order.memberName ? `<div>Member: ${escapeHtml(order.memberName)}</div>` : ''}
  <div class="divider"></div>
  ${itemsHtml}
  <div class="divider"></div>
  <div class="row"><span>Subtotal</span><span>${escapeHtml(formatIDR(order.subtotal))}</span></div>
  ${order.discountAmount > 0 ? `<div class="row"><span>Diskon</span><span>-${escapeHtml(formatIDR(order.discountAmount))}</span></div>` : ''}
  ${order.pointsDiscountAmount > 0 ? `<div class="row"><span>Tukar Poin</span><span>-${escapeHtml(formatIDR(order.pointsDiscountAmount))}</span></div>` : ''}
  ${order.serviceChargeAmount > 0 ? `<div class="row"><span>Service (${outlet.serviceChargeRate}%)</span><span>${escapeHtml(formatIDR(order.serviceChargeAmount))}</span></div>` : ''}
  ${order.taxAmount > 0 ? `<div class="row"><span>DPP</span><span>${escapeHtml(formatIDR(dpp))}</span></div>` : ''}
  ${order.taxAmount > 0 ? `<div class="row"><span>PBJT (${outlet.taxRate}%)</span><span>${escapeHtml(formatIDR(order.taxAmount))}</span></div>` : ''}
  <div class="divider"></div>
  <div class="row total"><span>TOTAL</span><span>${escapeHtml(formatIDR(order.grandTotal))}</span></div>
  ${order.paymentMethod ? `<div class="row"><span>Bayar (${escapeHtml(order.paymentMethod.toUpperCase())})</span><span>${escapeHtml(formatIDR(order.amountTendered ?? order.grandTotal))}</span></div>` : ''}
  ${order.changeAmount && order.changeAmount > 0 ? `<div class="row"><span>Kembalian</span><span>${escapeHtml(formatIDR(order.changeAmount))}</span></div>` : ''}
  ${order.pointsEarned > 0 ? `<div class="row"><span>Poin Member</span><span>+${order.pointsEarned} poin</span></div>` : ''}
  ${order.status === 'void' && order.voidReason ? `<div class="divider"></div><div class="sub">Alasan VOID: ${escapeHtml(order.voidReason)}</div>` : ''}
  <div class="divider"></div>
  <div class="center">${escapeHtml(outlet.receiptFooter)}</div>
  <div class="center" style="margin-top:4px;font-size:9px;">H One POS • Sistem Kasir HORECA</div>
</body>
</html>`);
  popup.document.close();
  popup.focus();
  setTimeout(() => {
    try {
      popup.print();
    } catch {
      // ignore if user closed popup
    }
  }, 280);
}

/**
 * Cetak Laporan X-Report (Shift Aktif) atau Z-Report (Shift Ditutup)
 * Standar rekonsiliasi kasir HORECA Indonesia.
 */
export function printShiftXZReport(params: {
  shift: Shift;
  outlet: Outlet;
  orders: Order[];
}): void {
  const { shift, outlet, orders } = params;
  const reportType = shift.status === 'closed' ? 'Z-REPORT (TUTUP SHIFT)' : 'X-REPORT (SHIFT AKTIF)';
  const paperMm = outlet.receiptPaperWidth === 80 ? '80mm' : '58mm';
  const popup = window.open('', '_blank', 'width=380,height=680');
  if (!popup) {
    window.print();
    return;
  }

  const paid = orders.filter((o) => o.status === 'paid');
  const voided = orders.filter((o) => o.status === 'void');
  const netSales = paid.reduce((s, o) => s + getOrderNetSales(o), 0);
  const serviceTotal = paid.reduce((s, o) => s + o.serviceChargeAmount, 0);
  const pbjtTotal = paid.reduce((s, o) => s + o.taxAmount, 0);
  const grossTotal = paid.reduce((s, o) => s + o.grandTotal, 0);
  const byMethod = (m: string) => paid.filter((o) => o.paymentMethod === m).reduce((s, o) => s + o.grandTotal, 0);
  const expectedCash = shift.status === 'closed' ? shift.expectedCash : shift.openingCash + byMethod('cash');

  popup.document.write(`<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(reportType)} - ${escapeHtml(outlet.code)}</title>
  <style>
    @page { size: ${paperMm} auto; margin: 2mm; }
    body { font-family: 'Courier New', monospace; width: ${paperMm}; margin: 0 auto; padding: 6px; color: #0F4C5C; font-size: 11px; line-height: 1.4; }
    .center { text-align: center; }
    .bold { font-weight: 700; }
    .divider { border-top: 1px dashed #0F4C5C; margin: 6px 0; }
    .row { display: flex; justify-content: space-between; gap: 6px; }
  </style>
</head>
<body>
  <div class="center bold" style="font-size:12px;">${escapeHtml(reportType)}</div>
  <div class="center bold">${escapeHtml(outlet.name)}</div>
  ${outlet.npwpd ? `<div class="center" style="font-size:10px;">NPWPD: ${escapeHtml(outlet.npwpd)}</div>` : ''}
  <div class="divider"></div>
  <div>Kasir  : ${escapeHtml(shift.cashierName)}</div>
  <div>Buka   : ${escapeHtml(formatDateTime(shift.openedAt))}</div>
  <div>Tutup  : ${escapeHtml(shift.closedAt ? formatDateTime(shift.closedAt) : 'Berjalan')}</div>
  <div>Dicetak: ${escapeHtml(formatDateTime(new Date().toISOString()))}</div>
  <div class="divider"></div>
  <div class="bold">RINGKASAN PENJUALAN & PAJAK</div>
  <div class="row"><span>Transaksi Lunas</span><span>${paid.length} struk</span></div>
  <div class="row"><span>Transaksi VOID</span><span>${voided.length} struk</span></div>
  <div class="row"><span>Penjualan Bersih</span><span>${escapeHtml(formatIDR(netSales))}</span></div>
  <div class="row"><span>Service Charge</span><span>${escapeHtml(formatIDR(serviceTotal))}</span></div>
  <div class="row"><span>PBJT (UU HKPD)</span><span>${escapeHtml(formatIDR(pbjtTotal))}</span></div>
  <div class="row bold"><span>Total Bruto</span><span>${escapeHtml(formatIDR(grossTotal))}</span></div>
  <div class="divider"></div>
  <div class="bold">METODE PEMBAYARAN</div>
  <div class="row"><span>Tunai</span><span>${escapeHtml(formatIDR(byMethod('cash')))}</span></div>
  <div class="row"><span>QRIS</span><span>${escapeHtml(formatIDR(byMethod('qris')))}</span></div>
  <div class="row"><span>Kartu / EDC</span><span>${escapeHtml(formatIDR(byMethod('card')))}</span></div>
  <div class="row"><span>Transfer</span><span>${escapeHtml(formatIDR(byMethod('transfer')))}</span></div>
  <div class="divider"></div>
  <div class="bold">REKONSILIASI LACI KAS</div>
  <div class="row"><span>Modal Awal</span><span>${escapeHtml(formatIDR(shift.openingCash))}</span></div>
  <div class="row"><span>Kas Sistem</span><span>${escapeHtml(formatIDR(expectedCash))}</span></div>
  ${shift.actualCash != null ? `<div class="row"><span>Kas Fisik</span><span>${escapeHtml(formatIDR(shift.actualCash))}</span></div>` : ''}
  ${shift.cashDifference != null ? `<div class="row bold"><span>Selisih Kas</span><span>${escapeHtml(formatIDR(shift.cashDifference))}</span></div>` : ''}
  ${shift.notes ? `<div class="divider"></div><div>Catatan: ${escapeHtml(shift.notes)}</div>` : ''}
  <div class="divider"></div>
  <div class="center" style="font-size:9px;">H One POS • Audit Shift HORECA</div>
</body>
</html>`);
  popup.document.close();
  popup.focus();
  setTimeout(() => {
    try {
      popup.print();
    } catch {
      // ignore
    }
  }, 280);
}
