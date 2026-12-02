import { formatDateTime, formatIDR } from '../lib/format';
import type { Order, Outlet } from '../types/pos';

/**
 * Hardware Abstraction Layer (HAL) for Receipt Printing.
 * Phase 1 (PWA): Browser Thermal CSS Print (58mm/80mm) + WhatsApp Digital Receipt + RawBT Android Bridge.
 * Phase 2 (Capacitor/Tauri): Swap adapter directly to Native ESC/POS Bluetooth/USB/TCP without touching UI.
 */
export function buildPlainTextReceipt(order: Order, outlet: Outlet): string {
  const width = outlet.receiptPaperWidth === 80 ? 44 : 32;
  const line = '-'.repeat(width);
  const rows: string[] = [];

  rows.push(outlet.name.toUpperCase());
  if (outlet.address) rows.push(outlet.address);
  if (outlet.phone) rows.push(`Telp: ${outlet.phone}`);
  rows.push(line);
  rows.push(`No   : ${order.invoiceNumber}`);
  rows.push(`Tgl  : ${formatDateTime(order.paidAt || order.createdAt)}`);
  rows.push(`Tipe : ${order.orderType === 'dine_in' ? `Dine-in (${order.tableName || '-'})` : 'Takeaway'}`);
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

  rows.push(line);
  rows.push(`Subtotal       : ${formatIDR(order.subtotal)}`);
  if (order.discountAmount > 0) {
    rows.push(`Diskon         : -${formatIDR(order.discountAmount)}`);
  }
  if (order.pointsDiscountAmount > 0) {
    rows.push(`Tukar Poin     : -${formatIDR(order.pointsDiscountAmount)}`);
  }
  if (order.serviceChargeAmount > 0) {
    rows.push(`Service (${outlet.serviceChargeRate}%)  : ${formatIDR(order.serviceChargeAmount)}`);
  }
  if (order.taxAmount > 0) {
    rows.push(`PB1/Pajak (${outlet.taxRate}%): ${formatIDR(order.taxAmount)}`);
  }
  rows.push(line);
  rows.push(`TOTAL          : ${formatIDR(order.grandTotal)}`);
  if (order.paymentMethod) {
    rows.push(`Bayar (${order.paymentMethod.toUpperCase()}) : ${formatIDR(order.amountTendered ?? order.grandTotal)}`);
  }
  if (order.changeAmount && order.changeAmount > 0) {
    rows.push(`Kembalian      : ${formatIDR(order.changeAmount)}`);
  }
  if (order.pointsEarned > 0) {
    rows.push(`Poin Didapat   : +${order.pointsEarned} poin`);
  }
  rows.push(line);
  rows.push(outlet.receiptFooter || 'Terima kasih telah berkunjung!');
  rows.push('Powered by H One POS');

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
  const popup = window.open('', '_blank', 'width=360,height=640');
  if (!popup) {
    window.print();
    return;
  }

  const itemsHtml = order.items
    .map((item) => {
      const variant = item.variantName ? ` (${item.variantName})` : '';
      const mods =
        item.modifiers.length > 0
          ? `<div class="sub">+ ${item.modifiers.map((m) => m.optionName).join(', ')}</div>`
          : '';
      const note = item.notes ? `<div class="sub">Note: ${item.notes}</div>` : '';
      return `
        <div class="item">
          <div class="row">
            <span>${item.qty}x ${item.nameSnapshot}${variant}</span>
            <span>${formatIDR(item.lineTotal)}</span>
          </div>
          ${mods}
          ${note}
        </div>
      `;
    })
    .join('');

  popup.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Struk ${order.invoiceNumber}</title>
  <style>
    @page { size: ${paperMm} auto; margin: 2mm; }
    body {
      font-family: 'Courier New', monospace;
      width: ${paperMm};
      margin: 0 auto;
      padding: 6px;
      color: #111;
      font-size: 11px;
      line-height: 1.35;
    }
    .center { text-align: center; }
    .bold { font-weight: 700; }
    .divider { border-top: 1px dashed #333; margin: 6px 0; }
    .row { display: flex; justify-content: space-between; gap: 6px; }
    .item { margin-bottom: 4px; }
    .sub { font-size: 10px; color: #444; padding-left: 10px; }
    .total { font-size: 13px; font-weight: 700; }
  </style>
</head>
<body>
  <div class="center" style="margin-bottom:4px;">
    <img src="${window.location.origin}/logo-hone.png" alt="H ONE" style="height:20px;width:auto;" />
  </div>
  <div class="center bold" style="font-size: 13px;">${outlet.name}</div>
  <div class="center">${outlet.address}</div>
  <div class="center">${outlet.phone}</div>
  <div class="divider"></div>
  <div>No: ${order.invoiceNumber}</div>
  <div>Tgl: ${formatDateTime(order.paidAt || order.createdAt)}</div>
  <div>${order.orderType === 'dine_in' ? `Meja: ${order.tableName || '-'}` : 'Takeaway'} • ${order.customerName}</div>
  ${order.memberName ? `<div>Member: ${order.memberName}</div>` : ''}
  <div class="divider"></div>
  ${itemsHtml}
  <div class="divider"></div>
  <div class="row"><span>Subtotal</span><span>${formatIDR(order.subtotal)}</span></div>
  ${order.discountAmount > 0 ? `<div class="row"><span>Diskon</span><span>-${formatIDR(order.discountAmount)}</span></div>` : ''}
  ${order.pointsDiscountAmount > 0 ? `<div class="row"><span>Tukar Poin</span><span>-${formatIDR(order.pointsDiscountAmount)}</span></div>` : ''}
  ${order.serviceChargeAmount > 0 ? `<div class="row"><span>Service (${outlet.serviceChargeRate}%)</span><span>${formatIDR(order.serviceChargeAmount)}</span></div>` : ''}
  ${order.taxAmount > 0 ? `<div class="row"><span>PB1 (${outlet.taxRate}%)</span><span>${formatIDR(order.taxAmount)}</span></div>` : ''}
  <div class="divider"></div>
  <div class="row total"><span>TOTAL</span><span>${formatIDR(order.grandTotal)}</span></div>
  ${order.paymentMethod ? `<div class="row"><span>Bayar (${order.paymentMethod.toUpperCase()})</span><span>${formatIDR(order.amountTendered ?? order.grandTotal)}</span></div>` : ''}
  ${order.changeAmount && order.changeAmount > 0 ? `<div class="row"><span>Kembali</span><span>${formatIDR(order.changeAmount)}</span></div>` : ''}
  ${order.pointsEarned > 0 ? `<div class="row"><span>Poin Member</span><span>+${order.pointsEarned} poin</span></div>` : ''}
  <div class="divider"></div>
  <div class="center">${outlet.receiptFooter}</div>
  <div class="center" style="margin-top:4px;font-size:9px;">H One POS • Cloud Cafe & Resto</div>
  <script>window.onload = () => { window.print(); };</script>
</body>
</html>`);
  popup.document.close();
}
