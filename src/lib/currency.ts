/**
 * Integer-safe PKR currency formatter and financial calculator.
 * Avoids IEEE-754 floating-point drift by computing in integer paisa (1 PKR = 100 paisa).
 */

export function toPaisa(rupees: number): number {
  return Math.round(rupees * 100);
}

export function fromPaisa(paisa: number): number {
  return Math.round(paisa / 100);
}

export function formatPKR(rupees: number): string {
  const rounded = Math.round(rupees);
  const absFormatted = new Intl.NumberFormat('en-PK', {
    maximumFractionDigits: 0,
  }).format(Math.abs(rounded));
  return rounded < 0 ? `-Rs. ${absFormatted}` : `Rs. ${absFormatted}`;
}

export interface BillBreakdown {
  subtotalRs: number;
  discountRs: number;
  taxableRs: number;
  taxRs: number;
  serviceChargeRs: number;
  grandTotalRs: number;
}

export function calculateBillBreakdown(
  items: { unitPriceRs: number; quantity: number; modifiers?: { priceRs: number }[] }[],
  discountPercent = 0,
  taxPercent = 16,
  serviceChargePercent = 5
): BillBreakdown {
  const subtotalPaisa = items.reduce((sum, item) => {
    const modSum = (item.modifiers ?? []).reduce((m, mod) => m + toPaisa(mod.priceRs), 0);
    const linePaisa = (toPaisa(item.unitPriceRs) + modSum) * item.quantity;
    return sum + linePaisa;
  }, 0);

  const discountPaisa = Math.round((subtotalPaisa * discountPercent) / 100);
  const taxablePaisa = Math.max(0, subtotalPaisa - discountPaisa);
  const taxPaisa = Math.round((taxablePaisa * taxPercent) / 100);
  const serviceChargePaisa = Math.round((taxablePaisa * serviceChargePercent) / 100);
  const grandTotalPaisa = taxablePaisa + taxPaisa + serviceChargePaisa;

  return {
    subtotalRs: fromPaisa(subtotalPaisa),
    discountRs: fromPaisa(discountPaisa),
    taxableRs: fromPaisa(taxablePaisa),
    taxRs: fromPaisa(taxPaisa),
    serviceChargeRs: fromPaisa(serviceChargePaisa),
    grandTotalRs: fromPaisa(grandTotalPaisa),
  };
}
