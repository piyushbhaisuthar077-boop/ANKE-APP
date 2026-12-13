import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateSalesVoucherTotals,
  buildSalesDoubleEntryPostings,
  buildSalesPostingsWithLedgers,
  getNextSalesInvoiceNumber,
  determineSupplyType,
  determineSalesDocumentTitle,
  normalizeStockItemMaster,
} from './sales-voucher';

describe('F8 Sales Voucher GST, Stock Item Rules & Double-Entry Engine', () => {
  it('computes Intra-State CGST + SGST (50%-50%) and sets TAX INVOICE title', () => {
    assert.equal(determineSupplyType('24', '24 - Gujarat'), 'INTRA_STATE');

    const totals = calculateSalesVoucherTotals(
      [
        {
          description: 'Accounting Advisory Retainer',
          hsn: '998221',
          qty: 2,
          unit: 'NOS',
          rate: 5000,
          discountPct: 10,
          gstRate: 18,
          enableQuantity: true,
          enableGst: true,
        },
      ],
      '24',
      '24 - Gujarat'
    );

    assert.equal(totals.documentTitle, 'TAX INVOICE');
    assert.equal(totals.hasGstApplied, true);
    assert.equal(totals.supplyType, 'INTRA_STATE');
    assert.equal(totals.taxableSubtotal, 9000);
    assert.equal(totals.cgstTotal, 810);
    assert.equal(totals.sgstTotal, 810);
    assert.equal(totals.igstTotal, 0);
    assert.equal(totals.taxTotal, 1620);
    assert.equal(totals.roundOff, 0);
    assert.equal(totals.grandTotal, 10620);

    const postings = buildSalesDoubleEntryPostings({
      partyLedgerId: 'led-party-1',
      partyLedgerName: 'Patidar Agro Exports',
      salesLedgerId: 'led-sales-1',
      salesLedgerName: 'Sales GST @ 18%',
      outputCgstLedgerId: 'led-cgst',
      outputSgstLedgerId: 'led-sgst',
      outputIgstLedgerId: 'led-igst',
      roundOffLedgerId: 'led-ro',
      totals,
    });

    assert.equal(postings.isBalanced, true);
    assert.equal(postings.totalDebit, 10620);
    assert.equal(postings.totalCredit, 10620);
    assert.deepEqual(
      postings.entries.map((e) => [e.role, e.type, e.amount]),
      [
        ['PARTY', 'Dr', 10620],
        ['SALES', 'Cr', 9000],
        ['OUTPUT_CGST', 'Cr', 810],
        ['OUTPUT_SGST', 'Cr', 810],
      ]
    );
  });

  it('computes Inter-State IGST (100%) including 40% GST slab', () => {
    assert.equal(determineSupplyType('24', '27 - Maharashtra'), 'INTER_STATE');

    const totals = calculateSalesVoucherTotals(
      [
        {
          description: 'Luxury Aerated Beverage',
          hsn: '2202',
          qty: 10,
          unit: 'BOX',
          rate: 500,
          discountPct: 0,
          gstRate: 40,
          enableQuantity: true,
          enableGst: true,
        },
      ],
      '24',
      '27'
    );

    assert.equal(totals.documentTitle, 'TAX INVOICE');
    assert.equal(totals.supplyType, 'INTER_STATE');
    assert.equal(totals.taxableSubtotal, 5000);
    assert.equal(totals.cgstTotal, 0);
    assert.equal(totals.sgstTotal, 0);
    assert.equal(totals.igstTotal, 2000);
    assert.equal(totals.grandTotal, 7000);
  });

  it('enforces Smart Stock Item rules: Enable Quantity = No and Enable GST = No -> BILL OF SUPPLY', () => {
    const noQtyNoGstItem = normalizeStockItemMaster({
      id: 'item-consult',
      name: 'Exempt Legal Filing',
      enableQuantity: false,
      unit: 'NOS',
      enableGst: false,
      hsn: '9982',
      gstRate: 18,
      rate: 2500,
      qty: 50,
    });

    assert.equal(noQtyNoGstItem.enableQuantity, false);
    assert.equal(noQtyNoGstItem.unit, 'None');
    assert.equal(noQtyNoGstItem.enableGst, false);
    assert.equal(noQtyNoGstItem.hsn, '');
    assert.equal(noQtyNoGstItem.gstRate, 0);
    assert.equal(noQtyNoGstItem.qty, 0);

    const totals = calculateSalesVoucherTotals(
      [
        {
          itemId: noQtyNoGstItem.id,
          description: noQtyNoGstItem.name,
          hsn: '9982',
          qty: 5, // ignored because enableQuantity === false
          unit: 'None',
          rate: 2500,
          discountPct: 0,
          gstRate: 18, // ignored because enableGst === false
          enableQuantity: false,
          enableGst: false,
        },
      ],
      '24',
      '24'
    );

    assert.equal(totals.documentTitle, 'BILL OF SUPPLY');
    assert.equal(totals.hasGstApplied, false);
    assert.equal(totals.lines[0].enableQuantity, false);
    assert.equal(totals.lines[0].qty, 1);
    assert.equal(totals.lines[0].taxableValue, 2500);
    assert.equal(totals.lines[0].gstRate, 0);
    assert.equal(totals.lines[0].hsn, '');
    assert.equal(totals.taxTotal, 0);
    assert.equal(totals.grandTotal, 2500);
  });

  it('switches to TAX INVOICE when at least one line has GST enabled even alongside exempt lines', () => {
    const title = determineSalesDocumentTitle([
      { description: 'Exempt Item', enableGst: false, gstRate: 0, rate: 500 },
      { description: 'Taxable Consulting', enableGst: true, gstRate: 18, rate: 1000 },
    ]);
    assert.equal(title, 'TAX INVOICE');

    const billOfSupplyTitle = determineSalesDocumentTitle([
      { description: 'Exempt Grain', enableGst: true, gstRate: 0, rate: 500 },
      { description: 'Non-GST Service', enableGst: false, gstRate: 18, rate: 1000 },
    ]);
    assert.equal(billOfSupplyTitle, 'BILL OF SUPPLY');
  });

  it('supports Accounting Invoice Mode with multiple Income/Sales ledgers and balanced Dr === Cr', () => {
    const totals = calculateSalesVoucherTotals(
      [
        {
          ledgerId: 'led-consult',
          ledgerName: 'Consultancy Fees',
          description: 'Consultancy Fees',
          hsn: '998221',
          qty: 99, // ignored in Accounting Invoice mode
          unit: 'None',
          rate: 10000,
          discountPct: 0,
          gstRate: 18,
          enableGst: true,
        },
        {
          ledgerId: 'led-audit',
          ledgerName: 'Statutory Audit Fees',
          description: 'Statutory Audit Fees',
          hsn: '998222',
          qty: 5,
          unit: 'None',
          rate: 5000,
          discountPct: 0,
          gstRate: 18,
          enableGst: true,
        },
      ],
      '24',
      '24',
      'ACCOUNTING_INVOICE'
    );

    assert.equal(totals.invoiceMode, 'ACCOUNTING_INVOICE');
    assert.equal(totals.documentTitle, 'TAX INVOICE');
    assert.equal(totals.taxableSubtotal, 15000);
    assert.equal(totals.cgstTotal, 1350);
    assert.equal(totals.sgstTotal, 1350);
    assert.equal(totals.grandTotal, 17700);

    const postings = buildSalesDoubleEntryPostings({
      partyLedgerId: 'led-party',
      partyLedgerName: 'Apex Industries',
      salesLedgerId: 'led-default-sales',
      salesLedgerName: 'Sales Account',
      outputCgstLedgerId: 'led-cgst',
      outputSgstLedgerId: 'led-sgst',
      outputIgstLedgerId: 'led-igst',
      roundOffLedgerId: 'led-ro',
      totals,
    });

    assert.equal(postings.isBalanced, true);
    assert.equal(postings.totalDebit, 17700);
    assert.equal(postings.totalCredit, 17700);
    assert.deepEqual(
      postings.entries.map((e) => [e.ledgerId, e.type, e.amount]),
      [
        ['led-party', 'Dr', 17700],
        ['led-consult', 'Cr', 10000],
        ['led-audit', 'Cr', 5000],
        ['led-cgst', 'Cr', 1350],
        ['led-sgst', 'Cr', 1350],
      ]
    );
  });

  it('handles positive and negative Round-Off (±₹0.50) with strict Debit === Credit', () => {
    const posTotals = calculateSalesVoucherTotals(
      [
        {
          description: 'Packing Carton',
          hsn: '4819',
          qty: 1,
          unit: 'BOX',
          rate: 99.6,
          discountPct: 0,
          gstRate: 5,
        },
      ],
      '24',
      '27'
    );
    assert.equal(posTotals.roundOff, 0.42);
    assert.equal(posTotals.grandTotal, 105);

    const posPostings = buildSalesDoubleEntryPostings({
      partyLedgerId: 'p1',
      partyLedgerName: 'Party',
      salesLedgerId: 's1',
      salesLedgerName: 'Sales',
      outputCgstLedgerId: 'c1',
      outputSgstLedgerId: 'sg1',
      outputIgstLedgerId: 'ig1',
      roundOffLedgerId: 'ro1',
      totals: posTotals,
    });
    assert.equal(posPostings.isBalanced, true);
    assert.equal(posPostings.entries.find((e) => e.role === 'ROUND_OFF')?.type, 'Cr');

    const negTotals = calculateSalesVoucherTotals(
      [
        {
          description: 'Component',
          hsn: '8504',
          qty: 1,
          unit: 'NOS',
          rate: 100.1,
          discountPct: 0,
          gstRate: 28,
        },
      ],
      '24',
      '24'
    );
    assert.equal(negTotals.roundOff, -0.12);
    assert.equal(negTotals.grandTotal, 128);

    const negPostings = buildSalesDoubleEntryPostings({
      partyLedgerId: 'p1',
      partyLedgerName: 'Party',
      salesLedgerId: 's1',
      salesLedgerName: 'Sales',
      outputCgstLedgerId: 'c1',
      outputSgstLedgerId: 'sg1',
      outputIgstLedgerId: 'ig1',
      roundOffLedgerId: 'ro1',
      totals: negTotals,
    });
    assert.equal(negPostings.isBalanced, true);
    assert.equal(negPostings.entries.find((e) => e.role === 'ROUND_OFF')?.type, 'Dr');
  });

  it('auto-increments Sales Invoice numbers cleanly', () => {
    assert.equal(getNextSalesInvoiceNumber([], '26-27'), 'INV/26-27/001');
    assert.equal(
      getNextSalesInvoiceNumber(
        [
          { type: 'PAYMENT', number: 'PMT/26-27/010' },
          { type: 'SALES', number: 'INV/26-27/001' },
          { type: 'SALES', number: 'INV/26-27/004' },
        ],
        '26-27'
      ),
      'INV/26-27/005'
    );
  });

  it('balances bottom tax, freight, and negative discount/round-off ledgers strictly (Debit === Credit)', () => {
    const totals = calculateSalesVoucherTotals(
      [
        {
          description: 'Industrial Motor',
          hsn: '8501',
          qty: 2,
          unit: 'NOS',
          rate: 5000,
          discountPct: 0,
          gstRate: 18,
          enableQuantity: true,
          enableGst: true,
        },
      ],
      '24',
      '24'
    );

    const postings = buildSalesPostingsWithLedgers({
      partyLedgerId: 'led-party',
      partyLedgerName: 'Shreeji Engineering',
      salesLedgerId: 'led-sales-18',
      salesLedgerName: 'Sales GST @ 18%',
      invoiceMode: 'ITEM_INVOICE',
      lines: totals.lines,
      taxableSubtotal: totals.taxableSubtotal,
      bottomLedgers: [
        { id: 't1', ledgerId: 'led-cgst', ledgerName: 'Output CGST', role: 'OUTPUT_CGST', amount: 900 },
        { id: 't2', ledgerId: 'led-sgst', ledgerName: 'Output SGST', role: 'OUTPUT_SGST', amount: 900 },
        { id: 't3', ledgerId: 'led-freight', ledgerName: 'Freight Charges', role: 'ADDITIONAL', amount: 250 },
        { id: 't4', ledgerId: 'led-disc', ledgerName: 'Trade Discount', role: 'ADDITIONAL', amount: -50.25 },
        { id: 't5', ledgerId: 'led-ro', ledgerName: 'Round Off', role: 'ROUND_OFF', amount: 0.25 },
      ],
    });

    assert.equal(postings.isBalanced, true);
    assert.equal(postings.totalDebit, 12050.25);
    assert.equal(postings.totalCredit, 12050.25);
    assert.equal(postings.entries.find((e) => e.ledgerId === 'led-party')?.amount, 12000);
    assert.equal(postings.entries.find((e) => e.ledgerId === 'led-disc')?.type, 'Dr');
  });
});

