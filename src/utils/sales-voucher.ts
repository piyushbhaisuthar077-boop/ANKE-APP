export type SalesGstRate = 0 | 5 | 12 | 18 | 28 | 40;

export const ALLOWED_SALES_GST_RATES: readonly SalesGstRate[] = [0, 5, 12, 18, 28, 40];

export type StockUnitUqc = 'NOS' | 'PCS' | 'KG' | 'BOX' | 'MTR' | 'None';

export const ALLOWED_STOCK_UNITS: readonly StockUnitUqc[] = ['NOS', 'PCS', 'KG', 'BOX', 'MTR', 'None'];

export type SalesInvoiceMode = 'ITEM_INVOICE' | 'ACCOUNTING_INVOICE';

export type SalesDocumentTitle = 'TAX INVOICE' | 'BILL OF SUPPLY';

export interface StockItemMaster {
  id: string;
  name: string;
  enableQuantity: boolean;
  unit: StockUnitUqc;
  enableGst: boolean;
  hsn: string;
  gstRate: SalesGstRate;
  rate: number;
  qty: number;
}

export interface SalesLineInput {
  id?: string;
  itemId?: string;
  ledgerId?: string;
  ledgerName?: string;
  description: string;
  hsn: string;
  qty: number;
  unit: string;
  rate: number;
  discountPct: number;
  gstRate: number;
  enableQuantity?: boolean;
  enableGst?: boolean;
}

export interface CalculatedSalesLine {
  itemId?: string;
  ledgerId?: string;
  ledgerName?: string;
  description: string;
  hsn: string;
  enableQuantity: boolean;
  enableGst: boolean;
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
  invoiceMode: SalesInvoiceMode;
  documentTitle: SalesDocumentTitle;
  hasGstApplied: boolean;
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
  if (num === 0 || num === 5 || num === 12 || num === 18 || num === 28 || num === 40) {
    return num;
  }
  return 0;
}

export function normalizeStockUnit(unit?: string | null): StockUnitUqc {
  const raw = String(unit || '').trim();
  if (raw.toLowerCase() === 'none' || raw === '—' || raw === '') return 'None';
  const upper = raw.toUpperCase();
  if (upper === 'NOS' || upper === 'PCS' || upper === 'KG' || upper === 'BOX' || upper === 'MTR') {
    return upper;
  }
  if (upper === 'KGS') return 'KG';
  return 'NOS';
}

export function normalizeStockItemMaster(
  input: Partial<StockItemMaster> & { name: string }
): StockItemMaster {
  const rawUnit = input.unit !== undefined ? normalizeStockUnit(input.unit) : 'NOS';
  const enableQuantity =
    input.enableQuantity === false || rawUnit === 'None' ? false : true;
  const unit: StockUnitUqc = enableQuantity
    ? rawUnit === 'None'
      ? 'NOS'
      : rawUnit
    : 'None';

  const enableGst = input.enableGst === false ? false : true;
  const gstRate: SalesGstRate = enableGst ? normalizeGstRate(input.gstRate ?? 18) : 0;
  const hsn = enableGst ? String(input.hsn || '').trim() : '';

  return {
    id: String(input.id || `item-${Date.now()}`).trim(),
    name: String(input.name || '').trim(),
    enableQuantity,
    unit,
    enableGst,
    hsn,
    gstRate,
    rate: Math.max(0, round2(Number(input.rate) || 0)),
    qty: enableQuantity ? Math.max(0, round2(Number(input.qty) || 0)) : 0,
  };
}

export function determineSupplyType(
  companyStateCode?: string | null,
  placeOfSupplyCode?: string | null
): GstSupplyType {
  const compCode = normalizeStateCode(companyStateCode) || '24';
  const posCode = normalizeStateCode(placeOfSupplyCode) || compCode;
  return compCode === posCode ? 'INTRA_STATE' : 'INTER_STATE';
}

export function determineSalesDocumentTitle(
  lines: Array<{ enableGst?: boolean; gstRate?: number; description?: string; rate?: number }>
): SalesDocumentTitle {
  const activeLines = (lines || []).filter(
    (ln) => String(ln.description || '').trim() !== '' || (Number(ln.rate) || 0) > 0
  );
  const candidates = activeLines.length > 0 ? activeLines : lines || [];
  const anyGstEnabled = candidates.some(
    (ln) => ln.enableGst !== false && normalizeGstRate(Number(ln.gstRate) || 0) > 0
  );
  return anyGstEnabled ? 'TAX INVOICE' : 'BILL OF SUPPLY';
}

export function calculateSalesLineItem(
  input: SalesLineInput,
  isInterState: boolean,
  invoiceMode: SalesInvoiceMode = 'ITEM_INVOICE'
): CalculatedSalesLine {
  const isAccounting = invoiceMode === 'ACCOUNTING_INVOICE';
  const unitNormalized = String(input.unit || '').trim();
  const enableQuantity =
    !isAccounting &&
    input.enableQuantity !== false &&
    unitNormalized.toLowerCase() !== 'none';

  const enableGst = input.enableGst !== false;
  const qty = enableQuantity ? Math.max(0, Number(input.qty) || 0) : 1;
  const unit = enableQuantity ? (unitNormalized || 'NOS') : 'None';
  const rate = Math.max(0, Number(input.rate) || 0);
  const discountPct = Math.min(100, Math.max(0, Number(input.discountPct) || 0));
  const gstRate: SalesGstRate = enableGst ? normalizeGstRate(input.gstRate) : 0;
  const hsn = enableGst ? String(input.hsn || '').trim() : '';

  const grossAmount = round2(enableQuantity ? qty * rate : rate);
  const discountAmount = round2((grossAmount * discountPct) / 100);
  const taxableValue = round2(Math.max(0, grossAmount - discountAmount));

  let cgstAmount = 0;
  let sgstAmount = 0;
  let igstAmount = 0;

  if (enableGst && gstRate > 0 && taxableValue > 0) {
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
    ledgerId: input.ledgerId,
    ledgerName: input.ledgerName,
    description: String(input.description || '').trim(),
    hsn,
    enableQuantity,
    enableGst,
    qty,
    unit,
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
  placeOfSupplyCode?: string | null,
  invoiceMode: SalesInvoiceMode = 'ITEM_INVOICE'
): SalesVoucherTotals {
  const supplyType = determineSupplyType(companyStateCode, placeOfSupplyCode);
  const isInterState = supplyType === 'INTER_STATE';

  const calculatedLines = (lineInputs || []).map((ln) =>
    calculateSalesLineItem(ln, isInterState, invoiceMode)
  );

  const documentTitle = determineSalesDocumentTitle(calculatedLines);
  const hasGstApplied = documentTitle === 'TAX INVOICE';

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
    invoiceMode,
    documentTitle,
    hasGstApplied,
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

  // Accounting Invoice Mode supports crediting each line's individual income/sales ledger
  if (totals.invoiceMode === 'ACCOUNTING_INVOICE') {
    const creditByLedger = new Map<string, { ledgerId: string; ledgerName: string; amount: number }>();
    for (const ln of totals.lines) {
      if (ln.taxableValue <= 0) continue;
      const lid = ln.ledgerId || params.salesLedgerId;
      const lname = ln.ledgerName || ln.description || params.salesLedgerName;
      const existing = creditByLedger.get(lid);
      if (existing) {
        existing.amount = round2(existing.amount + ln.taxableValue);
      } else {
        creditByLedger.set(lid, { ledgerId: lid, ledgerName: lname, amount: round2(ln.taxableValue) });
      }
    }
    for (const item of creditByLedger.values()) {
      entries.push({
        ledgerId: item.ledgerId,
        ledgerName: item.ledgerName,
        type: 'Cr',
        amount: round2(item.amount),
        role: 'SALES',
      });
    }
  } else if (totals.taxableSubtotal > 0) {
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

export interface BottomTaxLedgerLine {
  id: string;
  ledgerId: string;
  ledgerName: string;
  role: 'OUTPUT_CGST' | 'OUTPUT_SGST' | 'OUTPUT_IGST' | 'ROUND_OFF' | 'ADDITIONAL';
  ratePct?: number;
  amount: number; // Positive credits the ledger (adds to invoice total); negative debits the ledger (reduces invoice total)
  autoCalculated?: boolean;
}

export interface BuildSalesPostingsWithLedgersInput {
  partyLedgerId: string;
  partyLedgerName: string;
  salesLedgerId: string;
  salesLedgerName: string;
  invoiceMode: SalesInvoiceMode;
  lines: CalculatedSalesLine[];
  taxableSubtotal: number;
  bottomLedgers: BottomTaxLedgerLine[];
}

export function buildSalesPostingsWithLedgers(
  params: BuildSalesPostingsWithLedgersInput
): SalesDoubleEntryResult {
  const entries: SalesDoubleEntryLine[] = [];
  const taxableSubtotal = round2(params.taxableSubtotal);

  const activeBottom = (params.bottomLedgers || []).filter(
    (b) => String(b.ledgerId || '').trim() !== '' && Math.abs(Number(b.amount) || 0) >= 0.005
  );

  const bottomNet = round2(activeBottom.reduce((s, b) => s + round2(Number(b.amount) || 0), 0));
  const grandTotal = round2(Math.max(0, taxableSubtotal + bottomNet));

  if (grandTotal > 0) {
    entries.push({
      ledgerId: params.partyLedgerId,
      ledgerName: params.partyLedgerName,
      type: 'Dr',
      amount: grandTotal,
      role: 'PARTY',
    });
  }

  if (params.invoiceMode === 'ACCOUNTING_INVOICE') {
    const creditByLedger = new Map<string, { ledgerId: string; ledgerName: string; amount: number }>();
    for (const ln of params.lines || []) {
      if (ln.taxableValue <= 0) continue;
      const lid = ln.ledgerId || params.salesLedgerId;
      const lname = ln.ledgerName || ln.description || params.salesLedgerName;
      const existing = creditByLedger.get(lid);
      if (existing) {
        existing.amount = round2(existing.amount + ln.taxableValue);
      } else {
        creditByLedger.set(lid, { ledgerId: lid, ledgerName: lname, amount: round2(ln.taxableValue) });
      }
    }
    for (const item of creditByLedger.values()) {
      entries.push({
        ledgerId: item.ledgerId,
        ledgerName: item.ledgerName,
        type: 'Cr',
        amount: round2(item.amount),
        role: 'SALES',
      });
    }
  } else if (taxableSubtotal > 0) {
    entries.push({
      ledgerId: params.salesLedgerId,
      ledgerName: params.salesLedgerName,
      type: 'Cr',
      amount: taxableSubtotal,
      role: 'SALES',
    });
  }

  for (const row of activeBottom) {
    const amt = round2(Number(row.amount) || 0);
    if (Math.abs(amt) < 0.005) continue;
    const role: SalesDoubleEntryLine['role'] =
      row.role === 'OUTPUT_CGST' ||
      row.role === 'OUTPUT_SGST' ||
      row.role === 'OUTPUT_IGST' ||
      row.role === 'ROUND_OFF'
        ? row.role
        : 'ROUND_OFF';

    entries.push({
      ledgerId: row.ledgerId,
      ledgerName: row.ledgerName,
      type: amt > 0 ? 'Cr' : 'Dr',
      amount: round2(Math.abs(amt)),
      role,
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

