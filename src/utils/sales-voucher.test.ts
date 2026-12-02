import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateSalesVoucherTotals,
  buildSalesDoubleEntryPostings,
  getNextSalesInvoiceNumber,
  determineSupplyType,
} from './sales-voucher';

describe('F8 Sales Voucher GST & Double-Entry Engine', () => {
  it('computes Intra-State CGST + SGST (50%-50%) when Company State equals Place of Supply', () => {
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
        },
      ],
      '24',
      '24 - Gujarat'
    );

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
      salesLedgerName: 'Sales Account',
      outputCgstLedgerId: 'led-cgst',
      outputSgstLedgerId: 'led-sgst',
      outputIgstLedgerId: 'led-igst',
      roundOffLedgerId: 'led-ro',
      totals,
    });

    assert.equal(postings.isBalanced, true);
    assert.equal(postings.totalDebit, 10620);
    assert.equal(postings.totalCredit, 10620);
    assert.equal(postings.entries.length, 4);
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

  it('computes Inter-State IGST (100%) when Company State differs from Place of Supply', () => {
    assert.equal(determineSupplyType('24', '27 - Maharashtra'), 'INTER_STATE');

    const totals = calculateSalesVoucherTotals(
      [
        {
          description: 'Industrial Valve Assembly',
          hsn: '8481',
          qty: 5,
          unit: 'PCS',
          rate: 1200,
          discountPct: 0,
          gstRate: 12,
        },
      ],
      '24',
      '27'
    );

    assert.equal(totals.supplyType, 'INTER_STATE');
    assert.equal(totals.taxableSubtotal, 6000);
    assert.equal(totals.cgstTotal, 0);
    assert.equal(totals.sgstTotal, 0);
    assert.equal(totals.igstTotal, 720);
    assert.equal(totals.grandTotal, 6720);

    const postings = buildSalesDoubleEntryPostings({
      partyLedgerId: 'led-party-2',
      partyLedgerName: 'Western Steel Mumbai',
      salesLedgerId: 'led-sales-1',
      salesLedgerName: 'Sales Account',
      outputCgstLedgerId: 'led-cgst',
      outputSgstLedgerId: 'led-sgst',
      outputIgstLedgerId: 'led-igst',
      roundOffLedgerId: 'led-ro',
      totals,
    });

    assert.equal(postings.isBalanced, true);
    assert.equal(postings.totalDebit, 6720);
    assert.equal(postings.totalCredit, 6720);
    assert.deepEqual(
      postings.entries.map((e) => [e.role, e.type, e.amount]),
      [
        ['PARTY', 'Dr', 6720],
        ['SALES', 'Cr', 6000],
        ['OUTPUT_IGST', 'Cr', 720],
      ]
    );
  });

  it('handles positive Round-Off (+₹0.01 to +₹0.50) as Credit and maintains Debit === Credit', () => {
    // Taxable = 99.60, 5% IGST = 4.98 => raw = 104.58 => grandTotal = 105, roundOff = +0.42
    const totals = calculateSalesVoucherTotals(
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

    assert.equal(totals.rawTotal, 104.58);
    assert.equal(totals.grandTotal, 105);
    assert.equal(totals.roundOff, 0.42);
    assert.ok(totals.roundOff >= -0.5 && totals.roundOff <= 0.5);

    const postings = buildSalesDoubleEntryPostings({
      partyLedgerId: 'p1',
      partyLedgerName: 'Party',
      salesLedgerId: 's1',
      salesLedgerName: 'Sales',
      outputCgstLedgerId: 'c1',
      outputSgstLedgerId: 'sg1',
      outputIgstLedgerId: 'ig1',
      roundOffLedgerId: 'ro1',
      totals,
    });

    assert.equal(postings.isBalanced, true);
    assert.equal(postings.totalDebit, 105);
    assert.equal(postings.totalCredit, 105);
    const roEntry = postings.entries.find((e) => e.role === 'ROUND_OFF');
    assert.deepEqual(roEntry, {
      ledgerId: 'ro1',
      ledgerName: 'Round Off',
      type: 'Cr',
      amount: 0.42,
      role: 'ROUND_OFF',
    });
  });

  it('handles negative Round-Off (-₹0.01 to -₹0.49) as Debit and maintains Debit === Credit', () => {
    // Taxable = 100.10, 28% intra-state => CGST 14.01, SGST 14.01 => raw = 128.12 => grandTotal = 128, roundOff = -0.12
    const totals = calculateSalesVoucherTotals(
      [
        {
          description: 'Luxury Component',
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

    assert.equal(totals.rawTotal, 128.12);
    assert.equal(totals.grandTotal, 128);
    assert.equal(totals.roundOff, -0.12);

    const postings = buildSalesDoubleEntryPostings({
      partyLedgerId: 'p1',
      partyLedgerName: 'Party',
      salesLedgerId: 's1',
      salesLedgerName: 'Sales',
      outputCgstLedgerId: 'c1',
      outputSgstLedgerId: 'sg1',
      outputIgstLedgerId: 'ig1',
      roundOffLedgerId: 'ro1',
      totals,
    });

    assert.equal(postings.isBalanced, true);
    assert.equal(postings.totalDebit, 128.12);
    assert.equal(postings.totalCredit, 128.12);
    const roEntry = postings.entries.find((e) => e.role === 'ROUND_OFF');
    assert.deepEqual(roEntry, {
      ledgerId: 'ro1',
      ledgerName: 'Round Off',
      type: 'Dr',
      amount: 0.12,
      role: 'ROUND_OFF',
    });
  });

  it('supports mixed GST slabs (0%, 5%, 12%, 18%, 28%) across multiple lines', () => {
    const totals = calculateSalesVoucherTotals(
      [
        { description: 'Exempt Grain', hsn: '1001', qty: 10, unit: 'KGS', rate: 50, discountPct: 0, gstRate: 0 },
        { description: 'Spices', hsn: '0909', qty: 2, unit: 'KGS', rate: 250, discountPct: 0, gstRate: 5 },
        { description: 'Hardware', hsn: '7318', qty: 4, unit: 'PCS', rate: 100, discountPct: 5, gstRate: 18 },
      ],
      '24',
      '24'
    );

    // 500 @0% = 500
    // 500 @5% = 500 + 12.50 CGST + 12.50 SGST
    // 400 - 5% = 380 @18% = 380 + 34.20 CGST + 34.20 SGST
    assert.equal(totals.taxableSubtotal, 1380);
    assert.equal(totals.cgstTotal, 46.7);
    assert.equal(totals.sgstTotal, 46.7);
    assert.equal(totals.igstTotal, 0);
    assert.equal(totals.rawTotal, 1473.4);
    assert.equal(totals.grandTotal, 1473);
    assert.equal(totals.roundOff, -0.4);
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
});
