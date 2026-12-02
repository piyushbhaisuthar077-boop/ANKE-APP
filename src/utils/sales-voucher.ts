export type SalesGstRate = 0 | 5 | 12 | 18 | 28;

export const ALLOWED_SALES_GST_RATES: readonly SalesGstRate[] = [0, 5, 12, 18, 28];

export interface SalesLineInput {
  id?: string;
  itemId?: string;
  description: string;
  hsn: string;
  qty: number;
  unit: string;
  rate: number;
  discountPct: number;
  gstRate: number;
}

export interface CalculatedSalesLine {
  itemId?: string;
  description: string;
  hsn: string;
  qty: number;
  unit: string;
  rate: number;
  discountPct: number;
  grossAmount: number;
  discountAmount: number;
  taxableValue: number;
  gstRate: SalesGstRate;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  taxAmount: number;
  lineTotal: number;
}

export type GstSupplyType = 'INTRA_STATE' | 'INTER_STATE';

export interface SalesVoucherTotals {
  supplyType: GstSupplyType;
  isInterState: boolean;
  lines: CalculatedSalesLine[];
  taxableSubtotal: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  taxTotal: number;
  rawTotal: number;
  roundOff: number;
  grandTotal: number;
}

export interface SalesDoubleEntryLine {
  ledgerId: string;
  ledgerName: string;
  type: 'Dr' | 'Cr';
  amount: number;
  role: 'PARTY' | 'SALES' | 'OUTPUT_CGST' | 'OUTPUT_SGST' | 'OUTPUT_IGST' | 'ROUND_OFF';
}

export interface SalesDoubleEntryResult {
  entries: SalesDoubleEntryLine[];
  totalDebit: number;
  totalCredit: number;
  isBalanced: boolean;
}

export interface BuildSalesPostingsInput {
  partyLedgerId: string;
  partyLedgerName: string;
  salesLedgerId: string;
  salesLedgerName: string;
  outputCgstLedgerId: string;
  outputCgstLedgerName?: string;
  outputSgstLedgerId: string;
  outputSgstLedgerName?: string;
  outputIgstLedgerId: string;
  outputIgstLedgerName?: string;
  roundOffLedgerId: string;
  roundOffLedgerName?: string;
  totals: SalesVoucherTotals;
}

export function round2(value: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function normalizeStateCode(stateOrCode?: string | null): string {
  const raw = String(stateOrCode || '').trim();
  const match = raw.match(/^(\d{2})/);
  if (match) return match[1];
  return '';
}

export function normalizeGstRate(rate: number): SalesGstRate {
  const num = Number(rate);
  if (num === 0 || num === 5 || num === 12 || num === 18 || num === 28) {
    return num;
  }
  return 0;
}

export function determineSupplyType(
  companyStateCode?: string | null,
  placeOfSupplyCode?: string | null
): GstSupplyType {
  const compCode = normalizeStateCode(companyStateCode) || '24';
  const posCode = normalizeStateCode(placeOfSupplyCode) || compCode;
  return compCode === posCode ? 'INTRA_STATE' : 'INTER_STATE';
}

export function calculateSalesLineItem(
  input: SalesLineInput,
  isInterState: boolean
): CalculatedSalesLine {
  const qty = Math.max(0, Number(input.qty) || 0);
  const rate = Math.max(0, Number(input.rate) || 0);
  const discountPct = Math.min(100, Math.max(0, Number(input.discountPct) || 0));
  const gstRate = normalizeGstRate(input.gstRate);

  const grossAmount = round2(qty * rate);
  const discountAmount = round2((grossAmount * discountPct) / 100);
  const taxableValue = round2(Math.max(0, grossAmount - discountAmount));

  let cgstAmount = 0;
  let sgstAmount = 0;
  let igstAmount = 0;

  if (gstRate > 0 && taxableValue > 0) {
    if (isInterState) {
      igstAmount = round2((taxableValue * gstRate) / 100);
    } else {
      const halfRate = gstRate / 2;
      cgstAmount = round2((taxableValue * halfRate) / 100);
      sgstAmount = round2((taxableValue * halfRate) / 100);
    }
  }

  const taxAmount = round2(cgstAmount + sgstAmount + igstAmount);
  const lineTotal = round2(taxableValue + taxAmount);

  return {
    itemId: input.itemId,
    description: String(input.description || '').trim(),
    hsn: String(input.hsn || '').trim(),
    qty,
    unit: String(input.unit || 'NOS').trim() || 'NOS',
    rate,
    discountPct,
    grossAmount,
    discountAmount,
    taxableValue,
    gstRate,
    cgstAmount,
    sgstAmount,
    igstAmount,
    taxAmount,
    lineTotal,
  };
}

export function calculateSalesVoucherTotals(
  lineInputs: SalesLineInput[],
  companyStateCode?: string | null,
  placeOfSupplyCode?: string | null
): SalesVoucherTotals {
  const supplyType = determineSupplyType(companyStateCode, placeOfSupplyCode);
  const isInterState = supplyType === 'INTER_STATE';

  const calculatedLines = (lineInputs || []).map((ln) =>
    calculateSalesLineItem(ln, isInterState)
  );

  const taxableSubtotal = round2(
    calculatedLines.reduce((sum, ln) => sum + ln.taxableValue, 0)
  );
  const cgstTotal = round2(
    calculatedLines.reduce((sum, ln) => sum + ln.cgstAmount, 0)
  );
  const sgstTotal = round2(
    calculatedLines.reduce((sum, ln) => sum + ln.sgstAmount, 0)
  );
  const igstTotal = round2(
    calculatedLines.reduce((sum, ln) => sum + ln.igstAmount, 0)
  );
  const taxTotal = round2(cgstTotal + sgstTotal + igstTotal);
  const rawTotal = round2(taxableSubtotal + taxTotal);
  const grandTotal = Math.round(rawTotal);
  const roundOff = round2(grandTotal - rawTotal);

  return {
    supplyType,
    isInterState,
    lines: calculatedLines,
    taxableSubtotal,
    cgstTotal,
    sgstTotal,
    igstTotal,
    taxTotal,
    rawTotal,
    roundOff,
    grandTotal,
  };
}

export function buildSalesDoubleEntryPostings(
  params: BuildSalesPostingsInput
): SalesDoubleEntryResult {
  const { totals } = params;
  const entries: SalesDoubleEntryLine[] = [];

  if (totals.grandTotal > 0) {
    entries.push({
      ledgerId: params.partyLedgerId,
      ledgerName: params.partyLedgerName,
      type: 'Dr',
      amount: round2(totals.grandTotal),
      role: 'PARTY',
    });
  }

  if (totals.taxableSubtotal > 0) {
    entries.push({
      ledgerId: params.salesLedgerId,
      ledgerName: params.salesLedgerName,
      type: 'Cr',
      amount: round2(totals.taxableSubtotal),
      role: 'SALES',
    });
  }

  if (totals.cgstTotal > 0) {
    entries.push({
      ledgerId: params.outputCgstLedgerId,
      ledgerName: params.outputCgstLedgerName || 'Output CGST',
      type: 'Cr',
      amount: round2(totals.cgstTotal),
      role: 'OUTPUT_CGST',
    });
  }

  if (totals.sgstTotal > 0) {
    entries.push({
      ledgerId: params.outputSgstLedgerId,
      ledgerName: params.outputSgstLedgerName || 'Output SGST',
      type: 'Cr',
      amount: round2(totals.sgstTotal),
      role: 'OUTPUT_SGST',
    });
  }

  if (totals.igstTotal > 0) {
    entries.push({
      ledgerId: params.outputIgstLedgerId,
      ledgerName: params.outputIgstLedgerName || 'Output IGST',
      type: 'Cr',
      amount: round2(totals.igstTotal),
      role: 'OUTPUT_IGST',
    });
  }

  if (Math.abs(totals.roundOff) >= 0.005) {
    entries.push({
      ledgerId: params.roundOffLedgerId,
      ledgerName: params.roundOffLedgerName || 'Round Off',
      type: totals.roundOff > 0 ? 'Cr' : 'Dr',
      amount: round2(Math.abs(totals.roundOff)),
      role: 'ROUND_OFF',
    });
  }

  const totalDebit = round2(
    entries.filter((e) => e.type === 'Dr').reduce((s, e) => s + e.amount, 0)
  );
  const totalCredit = round2(
    entries.filter((e) => e.type === 'Cr').reduce((s, e) => s + e.amount, 0)
  );
  const isBalanced = Math.abs(totalDebit - totalCredit) < 0.005;

  return {
    entries,
    totalDebit,
    totalCredit,
    isBalanced,
  };
}

export function getNextSalesInvoiceNumber(
  existingVouchers: Array<{ type?: string; number?: string }>,
  fyLabel = '26-27'
): string {
  const salesVouchers = (existingVouchers || []).filter(
    (v) => String(v.type || '').toUpperCase() === 'SALES'
  );
  let maxSeq = 0;
  for (const v of salesVouchers) {
    const numStr = String(v.number || '').trim();
    const tailMatch = numStr.match(/(\d+)\s*$/);
    if (tailMatch) {
      const parsed = parseInt(tailMatch[1], 10);
      if (Number.isFinite(parsed) && parsed > maxSeq) {
        maxSeq = parsed;
      }
    }
  }
  const nextSeq = Math.max(maxSeq + 1, salesVouchers.length + 1);
  return `INV/${fyLabel}/${String(nextSeq).padStart(3, '0')}`;
}
