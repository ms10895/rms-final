import { jsPDF } from 'jspdf';
import { formatPKR, type BillBreakdown } from './currency';
import type { Order, PaymentRecord, RestaurantConfig } from '../types/rms';

export type InvoicePdfFormat = 'a4' | 'thermal';

export interface GenerateInvoicePdfParams {
  restaurantConfig: RestaurantConfig;
  order: Order;
  breakdown: BillBreakdown;
  orderPayments?: PaymentRecord[];
  format?: InvoicePdfFormat;
  save?: boolean;
}

function sanitizeFilename(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function formatPaymentMethodLabel(method: PaymentRecord['method']): string {
  switch (method) {
    case 'CASH':
      return 'Cash';
    case 'CARD':
      return 'Card';
    case 'BANK_TRANSFER':
      return 'Bank Transfer';
    case 'DIGITAL_WALLET':
      return 'Digital Wallet';
    default:
      return method;
  }
}

function formatOrderTypeLabel(orderType: Order['orderType']): string {
  switch (orderType) {
    case 'DINE_IN':
      return 'Dine-In';
    case 'TAKEAWAY':
      return 'Takeaway';
    case 'DELIVERY':
      return 'Delivery';
    default:
      return orderType;
  }
}

function buildA4InvoicePdf({
  restaurantConfig,
  order,
  breakdown,
  orderPayments = [],
}: Omit<GenerateInvoicePdfParams, 'format' | 'save'>): jsPDF {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 15;
  const contentWidth = pageWidth - margin * 2;

  const invoiceNo = order.invoiceNumber || order.orderNumber;
  const paidRs = order.paidAmountRs ?? 0;
  const tenderedRs = Math.max(paidRs, order.tenderedAmountRs ?? paidRs);
  const remainingRs = Math.max(0, breakdown.grandTotalRs - paidRs);
  const changeRs = order.changeAmountRs ?? Math.max(0, tenderedRs - breakdown.grandTotalRs);

  // Header band
  doc.setFillColor(10, 10, 10);
  doc.rect(0, 0, pageWidth, 34, 'F');
  doc.setFillColor(255, 107, 0);
  doc.rect(0, 34, pageWidth, 2, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text(restaurantConfig.name || 'Samz RMS', margin, 14);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(210, 210, 210);
  const subLines: string[] = [];
  if (restaurantConfig.address) subLines.push(restaurantConfig.address);
  const contactParts = [
    restaurantConfig.phone ? `Tel: ${restaurantConfig.phone}` : '',
    restaurantConfig.ntn ? `NTN: ${restaurantConfig.ntn}` : '',
  ].filter(Boolean);
  if (contactParts.length > 0) subLines.push(contactParts.join('  |  '));
  subLines.slice(0, 2).forEach((line, idx) => {
    doc.text(line, margin, 21 + idx * 5);
  });

  // Right header: TAX INVOICE + Invoice #
  doc.setTextColor(255, 107, 0);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('CUSTOMER INVOICE', pageWidth - margin, 13, { align: 'right' });

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(13);
  doc.text(invoiceNo, pageWidth - margin, 20, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(210, 210, 210);
  doc.text(`Status: ${order.status}`, pageWidth - margin, 26, { align: 'right' });

  let y = 45;

  // Order & Customer Metadata Grid
  doc.setFillColor(248, 248, 248);
  doc.setDrawColor(230, 230, 230);
  doc.roundedRect(margin, y, contentWidth, 24, 2, 2, 'FD');

  doc.setTextColor(100, 100, 100);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text('ORDER NUMBER', margin + 4, y + 6);
  doc.text('SERVICE / TABLE', margin + 52, y + 6);
  doc.text('SERVER / WAITER', margin + 102, y + 6);
  doc.text('ISSUED', margin + 145, y + 6);

  doc.setTextColor(15, 15, 15);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(order.orderNumber, margin + 4, y + 11.5);
  doc.text(
    order.tableNumber ? `Table ${order.tableNumber} (${formatOrderTypeLabel(order.orderType)})` : formatOrderTypeLabel(order.orderType),
    margin + 52,
    y + 11.5
  );
  doc.text(order.waiterName || 'Staff', margin + 102, y + 11.5);
  doc.text(order.createdAt || new Date().toLocaleTimeString(), margin + 145, y + 11.5);

  doc.setTextColor(100, 100, 100);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  const customerParts = [
    order.customerName
      ? `Customer: ${order.customerName}${order.customerPhone ? ` (${order.customerPhone})` : ''}`
      : 'Customer: Walk-in Guest',
    `Customers: ${order.guestCount}`,
  ];
  doc.text(customerParts.join('  ·  '), margin + 4, y + 19);
  doc.text(`Printed: ${new Date().toLocaleString()}`, pageWidth - margin - 4, y + 19, {
    align: 'right',
  });

  y += 32;

  // Items Table Header
  const drawTableHeader = (topY: number) => {
    doc.setFillColor(240, 240, 240);
    doc.rect(margin, topY, contentWidth, 8, 'F');
    doc.setTextColor(40, 40, 40);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text('ITEM DESCRIPTION', margin + 3, topY + 5.5);
    doc.text('QTY', margin + 114, topY + 5.5, { align: 'right' });
    doc.text('RATE', margin + 144, topY + 5.5, { align: 'right' });
    doc.text('AMOUNT', pageWidth - margin - 3, topY + 5.5, { align: 'right' });
    return topY + 10;
  };

  y = drawTableHeader(y);

  // Line Items
  order.items.forEach((item, index) => {
    const modSum = item.modifiers.reduce((s, m) => s + m.priceRs, 0);
    const unitEffective = item.unitPriceRs + modSum;
    const lineTotal = unitEffective * item.quantity;

    const titleText = item.variantName ? `${item.name} (${item.variantName})` : item.name;
    const wrappedTitle = doc.splitTextToSize(titleText, 96) as string[];
    const modLine =
      item.modifiers.length > 0 ? `+ ${item.modifiers.map((m) => m.name).join(', ')}` : '';
    const wrappedMods = modLine ? (doc.splitTextToSize(modLine, 94) as string[]) : [];

    const rowHeight = Math.max(8, wrappedTitle.length * 4.5 + wrappedMods.length * 3.8 + 4);

    if (y + rowHeight > pageHeight - 55) {
      doc.addPage();
      y = 18;
      y = drawTableHeader(y);
    }

    if (index % 2 === 1) {
      doc.setFillColor(251, 251, 251);
      doc.rect(margin, y - 2, contentWidth, rowHeight, 'F');
    }

    doc.setTextColor(15, 15, 15);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text(wrappedTitle, margin + 3, y + 2.5);

    if (wrappedMods.length > 0) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(180, 75, 0);
      doc.text(wrappedMods, margin + 5, y + 2.5 + wrappedTitle.length * 4.5);
    }

    doc.setTextColor(30, 30, 30);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.text(String(item.quantity), margin + 114, y + 2.5, { align: 'right' });
    doc.text(formatPKR(unitEffective), margin + 144, y + 2.5, { align: 'right' });
    doc.setFont('helvetica', 'bold');
    doc.text(formatPKR(lineTotal), pageWidth - margin - 3, y + 2.5, { align: 'right' });

    doc.setDrawColor(235, 235, 235);
    doc.line(margin, y + rowHeight - 2, pageWidth - margin, y + rowHeight - 2);
    y += rowHeight;
  });

  y += 6;

  // Ensure totals + payment block fits cleanly
  if (y + 62 > pageHeight - 20) {
    doc.addPage();
    y = 20;
  }

  // Totals Summary Box (right aligned) + Tender History (left side if present)
  const totalsWidth = 78;
  const totalsX = pageWidth - margin - totalsWidth;
  let totalsY = y;

  // Tender payments on left side if any
  if (orderPayments.length > 0) {
    const leftWidth = contentWidth - totalsWidth - 8;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(20, 20, 20);
    doc.text('PAYMENT TRANSACTIONS', margin, y + 4);

    let py = y + 9;
    orderPayments.slice(0, 6).forEach((p) => {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.2);
      doc.setTextColor(60, 60, 60);
      const label = `${p.isRefund ? 'Refund · ' : ''}${formatPaymentMethodLabel(p.method)}${
        p.reference ? ` (${p.reference})` : ''
      }`;
      const truncated = doc.splitTextToSize(label, leftWidth - 28)[0] || label;
      doc.text(truncated, margin, py);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(p.isRefund ? 200 : 20, p.isRefund ? 40 : 20, 20);
      doc.text(
        `${p.isRefund ? '-' : ''}${formatPKR(Math.abs(p.amountRs))}`,
        margin + leftWidth,
        py,
        { align: 'right' }
      );
      py += 5;
    });
  }

  doc.setFillColor(248, 248, 248);
  doc.setDrawColor(225, 225, 225);
  const boxRows = 5 + (breakdown.discountRs > 0 ? 1 : 0) + (paidRs > 0 ? 1 : 0) + (changeRs > 0 ? 1 : 0);
  const boxHeight = Math.max(38, boxRows * 6 + 12);
  doc.roundedRect(totalsX, totalsY, totalsWidth, boxHeight, 2, 2, 'FD');

  totalsY += 7;
  const addSummaryRow = (label: string, value: string, bold = false, highlightColor?: [number, number, number]) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(bold ? 10 : 9);
    if (highlightColor) {
      doc.setTextColor(...highlightColor);
    } else {
      doc.setTextColor(bold ? 10 : 75, bold ? 10 : 75, bold ? 10 : 75);
    }
    doc.text(label, totalsX + 4, totalsY);
    doc.text(value, pageWidth - margin - 4, totalsY, { align: 'right' });
    totalsY += 6;
  };

  addSummaryRow('Subtotal', formatPKR(breakdown.subtotalRs));
  if (breakdown.discountRs > 0) {
    addSummaryRow(`Discount (${order.discountPercent}%)`, `-${formatPKR(breakdown.discountRs)}`, false, [180, 75, 0]);
  }
  addSummaryRow(`GST (${order.taxPercent}%)`, formatPKR(breakdown.taxRs));
  addSummaryRow(`Service (${order.serviceChargePercent}%)`, formatPKR(breakdown.serviceChargeRs));

  doc.setDrawColor(210, 210, 210);
  doc.line(totalsX + 4, totalsY - 3, pageWidth - margin - 4, totalsY - 3);
  totalsY += 1.5;

  addSummaryRow('GRAND TOTAL', formatPKR(breakdown.grandTotalRs), true);

  if (paidRs > 0) {
    addSummaryRow(
      changeRs > 0 ? 'Amount Tendered' : 'Paid Amount',
      formatPKR(tenderedRs),
      false,
      [16, 130, 80]
    );
  }
  if (remainingRs > 0) {
    addSummaryRow('Balance Due', formatPKR(remainingRs), true, [220, 60, 20]);
  } else if (changeRs > 0) {
    addSummaryRow('Remaining / Change', formatPKR(changeRs), true, [16, 130, 80]);
  } else {
    addSummaryRow('Balance Due', formatPKR(0), false, [16, 130, 80]);
  }

  // Footer
  doc.setDrawColor(230, 230, 230);
  doc.line(margin, pageHeight - 18, pageWidth - margin, pageHeight - 18);
  doc.setTextColor(120, 120, 120);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text('Thank you for dining with us!', margin, pageHeight - 11);
  doc.text(`Generated by ${restaurantConfig.name || 'Samz RMS'}`, pageWidth - margin, pageHeight - 11, {
    align: 'right',
  });

  return doc;
}

function buildThermalReceiptPdf({
  restaurantConfig,
  order,
  breakdown,
  orderPayments = [],
}: Omit<GenerateInvoicePdfParams, 'format' | 'save'>): jsPDF {
  const width = 80;
  const margin = 5;
  const innerWidth = width - margin * 2;
  const invoiceNo = order.invoiceNumber || order.orderNumber;
  const paidRs = order.paidAmountRs ?? 0;
  const tenderedRs = Math.max(paidRs, order.tenderedAmountRs ?? paidRs);
  const remainingRs = Math.max(0, breakdown.grandTotalRs - paidRs);
  const changeRs = order.changeAmountRs ?? Math.max(0, tenderedRs - breakdown.grandTotalRs);

  // Estimate height cleanly so receipt fits on a single continuous 80mm roll page
  const itemLinesHeight = order.items.reduce((acc, item) => {
    const base = 7;
    const mods = item.modifiers.length > 0 ? 4.5 : 0;
    return acc + base + mods;
  }, 0);
  const paymentLinesHeight = orderPayments.length > 0 ? 8 + orderPayments.length * 4.5 : 0;
  const changeLinesHeight = changeRs > 0 ? 10 : 0;
  const estimatedHeight = Math.max(130, 94 + itemLinesHeight + paymentLinesHeight + changeLinesHeight);

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [width, estimatedHeight],
  });

  let y = 8;

  // Store Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(10, 10, 10);
  doc.text(restaurantConfig.name || 'Samz RMS', width / 2, y, { align: 'center' });
  y += 4.5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(70, 70, 70);
  if (restaurantConfig.address) {
    const addrLines = doc.splitTextToSize(restaurantConfig.address, innerWidth) as string[];
    doc.text(addrLines, width / 2, y, { align: 'center' });
    y += addrLines.length * 3.5;
  }
  const contactLine = [restaurantConfig.phone, restaurantConfig.ntn].filter(Boolean).join(' · ');
  if (contactLine) {
    doc.text(contactLine, width / 2, y, { align: 'center' });
    y += 4;
  }

  doc.setDrawColor(160, 160, 160);
  doc.line(margin, y, width - margin, y);
  y += 4.5;

  // Meta
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(10, 10, 10);
  doc.text(`Inv: ${invoiceNo}`, margin, y);
  doc.text(order.tableNumber ? `Table: ${order.tableNumber}` : formatOrderTypeLabel(order.orderType), width - margin, y, {
    align: 'right',
  });
  y += 4;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(70, 70, 70);
  doc.text(`Order: ${order.orderNumber} · ${order.status}`, margin, y);
  doc.text(order.createdAt || '', width - margin, y, { align: 'right' });
  y += 4;

  const guestMeta = [
    `Customer: ${order.customerName || 'Walk-in Guest'}`,
    `Customers: ${order.guestCount}`,
  ].join(' · ');
  const guestMetaLines = doc.splitTextToSize(guestMeta, innerWidth) as string[];
  doc.text(guestMetaLines, margin, y);
  y += guestMetaLines.length * 3.8;

  doc.line(margin, y, width - margin, y);
  y += 4.5;

  // Items
  order.items.forEach((item) => {
    const modSum = item.modifiers.reduce((s, m) => s + m.priceRs, 0);
    const lineTotal = (item.unitPriceRs + modSum) * item.quantity;
    const label = `${item.quantity}x ${item.name}${item.variantName ? ` (${item.variantName})` : ''}`;
    const wrapped = doc.splitTextToSize(label, innerWidth - 20) as string[];

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(15, 15, 15);
    doc.text(wrapped, margin, y);
    doc.text(formatPKR(lineTotal), width - margin, y, { align: 'right' });
    y += wrapped.length * 3.8;

    if (item.modifiers.length > 0) {
      doc.setFontSize(7);
      doc.setTextColor(110, 110, 110);
      const modText = doc.splitTextToSize(`+ ${item.modifiers.map((m) => m.name).join(', ')}`, innerWidth - 4) as string[];
      doc.text(modText, margin + 2, y);
      y += modText.length * 3.3;
    }
    y += 1.2;
  });

  doc.line(margin, y, width - margin, y);
  y += 4.5;

  const row = (label: string, val: string, bold = false) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(bold ? 9.5 : 8);
    doc.setTextColor(15, 15, 15);
    doc.text(label, margin, y);
    doc.text(val, width - margin, y, { align: 'right' });
    y += bold ? 5 : 4;
  };

  row('Subtotal', formatPKR(breakdown.subtotalRs));
  if (breakdown.discountRs > 0) {
    row(`Discount (${order.discountPercent}%)`, `-${formatPKR(breakdown.discountRs)}`);
  }
  row(`GST (${order.taxPercent}%)`, formatPKR(breakdown.taxRs));
  row(`Service (${order.serviceChargePercent}%)`, formatPKR(breakdown.serviceChargeRs));

  doc.line(margin, y - 1, width - margin, y - 1);
  y += 2;
  row('GRAND TOTAL', formatPKR(breakdown.grandTotalRs), true);

  if (paidRs > 0) {
    row(changeRs > 0 ? 'Amount Tendered' : 'Paid', formatPKR(tenderedRs));
  }
  if (remainingRs > 0) {
    row('Balance Due', formatPKR(remainingRs));
  } else if (changeRs > 0) {
    row('Remaining / Change', formatPKR(changeRs), true);
  }

  if (orderPayments.length > 0) {
    y += 1;
    doc.line(margin, y, width - margin, y);
    y += 4;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.text('Tenders', margin, y);
    y += 3.8;
    orderPayments.forEach((p) => {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      doc.text(
        `${p.isRefund ? 'Refund ' : ''}${formatPaymentMethodLabel(p.method)}`,
        margin,
        y
      );
      doc.text(
        `${p.isRefund ? '-' : ''}${formatPKR(Math.abs(p.amountRs))}`,
        width - margin,
        y,
        { align: 'right' }
      );
      y += 3.6;
    });
  }

  y += 4;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(90, 90, 90);
  doc.text('Thank you for dining with us!', width / 2, y, { align: 'center' });
  y += 3.8;
  doc.text('Powered by Samz RMS', width / 2, y, { align: 'center' });

  return doc;
}

export function generateInvoicePdf(params: GenerateInvoicePdfParams): {
  doc: jsPDF;
  filename: string;
} {
  const format = params.format ?? 'a4';
  const doc =
    format === 'thermal' ? buildThermalReceiptPdf(params) : buildA4InvoicePdf(params);

  const baseName = sanitizeFilename(params.order.invoiceNumber || params.order.orderNumber || 'invoice');
  const suffix = format === 'thermal' ? '_80mm' : '';
  const filename = `${baseName}${suffix}.pdf`;

  if (params.save !== false) {
    doc.save(filename);
  }

  return { doc, filename };
}
