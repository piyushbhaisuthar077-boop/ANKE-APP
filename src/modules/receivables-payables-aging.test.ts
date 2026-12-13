/**
 * Unit Tests for Domain 9:
 * Bills Receivable & Bills Payable Outstanding & Multi-Bucket Aging Engine
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import module from 'node:module';

// Stub CSS imports in Node tsx runner before loading UI-linked modules
if (typeof module.registerHooks === 'function') {
  module.registerHooks({
    load(url, context, nextLoad) {
      if (url.endsWith('.css')) {
        return { format: 'module', shortCircuit: true, source: 'export default "";' };
      }
      return nextLoad(url, context);
    },
  });
}

import type { AnkeVoucherRecord } from '../core/anke-accounting-engine';
import type { AnkeLedgerMasterRecord } from './ledger-master';

function makeLedger(
  overrides: Partial<AnkeLedgerMasterRecord> & Record<string, unknown>
): AnkeLedgerMasterRecord {
  const now = '2026-04-01T00:00:00.000Z';
  return {
    id: overrides.id ?? 'LDG_1',
    name: overrides.name ?? 'Sample Party',
    groupId: overrides.groupId ?? 'GRP_SUNDRY_DEBTORS',
    group: overrides.group ?? 'Sundry Debtors',
    parent: overrides.parent ?? 'Current Assets',
    openingBalance: overrides.openingBalance ?? 0,
    openingType: overrides.openingType ?? 'Dr',
    maintainBillByBill: true,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  } as AnkeLedgerMasterRecord;
}

function createSampleDataset(): {
  ledgers: AnkeLedgerMasterRecord[];
  vouchers: AnkeVoucherRecord[];
} {
  const ledgers: AnkeLedgerMasterRecord[] = [
    makeLedger({
      id: 'LDG_CUST_A',
      name: 'Mehta Textiles Pvt Ltd',
      creditPeriodDays: 30,
      interestRatePercent: 18,
    }),
    makeLedger({
      id: 'LDG_CUST_B',
      name: '=SUM(A1:A2) Risky Corp',
      creditPeriodDays: 15,
      interestRatePercent: 12,
    }),
    makeLedger({
      id: 'LDG_VEND_X',
      name: 'Bharath Steel Works',
      groupId: 'GRP_SUNDRY_CREDITORS',
      group: 'Sundry Creditors',
      parent: 'Current Liabilities',
      openingType: 'Cr',
      creditPeriodDays: 45,
      msmeCategory: 'Micro',
      msmeHasWrittenAgreement: true,
      interestRatePercent: 15,
    }),
  ];

  const vouchers: AnkeVoucherRecord[] = [
    // Customer A: INV-101 on 2026-04-01 for 10,000.35 (Due 2026-05-01), partial receipt of 4,000.10 -> pending 6,000.25
    {
      id: 'VCH_S1',
      date: '2026-04-01',
      voucherType: 'Sales',
      voucherNo: 'INV-101',
      status: 'FINALIZED',
      entries: [
        {
          ledgerId: 'LDG_CUST_A',
          ledgerName: 'Mehta Textiles Pvt Ltd',
          side: 'Dr',
          amount: 10000.35,
          billAllocations: [
            { refType: 'New Ref', refName: 'INV-101', amount: 10000.35, creditDays: 30 },
          ],
        } as any,
        { ledgerId: 'LDG_SALES', ledgerName: 'Sales A/c', side: 'Cr', amount: 10000.35 },
      ],
    },
    {
      id: 'VCH_R1',
      date: '2026-05-10',
      voucherType: 'Receipt',
      voucherNo: 'RCP-01',
      status: 'FINALIZED',
      entries: [
        {
          ledgerId: 'LDG_CUST_A',
          ledgerName: 'Mehta Textiles Pvt Ltd',
          side: 'Cr',
          amount: 4000.1,
          billAllocations: [{ refType: 'Agst Ref', refName: 'INV-101', amount: 4000.1 }],
        } as any,
        { ledgerId: 'LDG_BANK', ledgerName: 'HDFC Bank', side: 'Dr', amount: 4000.1 },
      ],
    },
    // Customer A: INV-102 on 2026-07-05 for 5,000.00 (Due 2026-08-04, not yet due as of 2026-07-20)
    {
      id: 'VCH_S2',
      date: '2026-07-05',
      voucherType: 'Sales',
      voucherNo: 'INV-102',
      status: 'FINALIZED',
      entries: [
        {
          ledgerId: 'LDG_CUST_A',
          ledgerName: 'Mehta Textiles Pvt Ltd',
          side: 'Dr',
          amount: 5000,
          billAllocations: [
            { refType: 'New Ref', refName: 'INV-102', amount: 5000, creditDays: 30 },
          ],
        } as any,
        { ledgerId: 'LDG_SALES', ledgerName: 'Sales A/c', side: 'Cr', amount: 5000 },
      ],
    },
    // Customer B: INV-201 on 2026-05-25 for 2,500.50 (Due 2026-06-09, 41 days overdue on 2026-07-20)
    {
      id: 'VCH_S3',
      date: '2026-05-25',
      voucherType: 'Sales',
      voucherNo: 'INV-201',
      status: 'FINALIZED',
      entries: [
        {
          ledgerId: 'LDG_CUST_B',
          ledgerName: '=SUM(A1:A2) Risky Corp',
          side: 'Dr',
          amount: 2500.5,
          billAllocations: [
            { refType: 'New Ref', refName: '+INV-201', amount: 2500.5, creditDays: 15 },
          ],
        } as any,
        { ledgerId: 'LDG_SALES', ledgerName: 'Sales A/c', side: 'Cr', amount: 2500.5 },
      ],
    },
    // Excluded vouchers: PENDING_APPROVAL, Optional, Memorandum, Cancelled
    {
      id: 'VCH_PENDING',
      date: '2026-06-01',
      voucherType: 'Sales',
      voucherNo: 'INV-PEND',
      approvalStatus: 'PENDING_APPROVAL',
      entries: [
        {
          ledgerId: 'LDG_CUST_A',
          ledgerName: 'Mehta Textiles Pvt Ltd',
          side: 'Dr',
          amount: 99999,
          billAllocations: [{ refType: 'New Ref', refName: 'INV-PEND', amount: 99999 }],
        } as any,
      ],
    } as any,
    {
      id: 'VCH_OPT',
      date: '2026-06-02',
      voucherType: 'Sales',
      voucherNo: 'INV-OPT',
      isOptional: true,
      entries: [
        {
          ledgerId: 'LDG_CUST_A',
          ledgerName: 'Mehta Textiles Pvt Ltd',
          side: 'Dr',
          amount: 88888,
          billAllocations: [{ refType: 'New Ref', refName: 'INV-OPT', amount: 88888 }],
        } as any,
      ],
    } as any,
    {
      id: 'VCH_MEMO',
      date: '2026-06-03',
      voucherType: 'Memorandum',
      voucherNo: 'MEMO-1',
      entries: [
        {
          ledgerId: 'LDG_CUST_A',
          ledgerName: 'Mehta Textiles Pvt Ltd',
          side: 'Dr',
          amount: 77777,
          billAllocations: [{ refType: 'New Ref', refName: 'MEMO-1', amount: 77777 }],
        } as any,
      ],
    },
    {
      id: 'VCH_CANCELLED',
      date: '2026-06-04',
      voucherType: 'Sales',
      voucherNo: 'INV-CAN',
      status: 'CANCELLED',
      entries: [
        {
          ledgerId: 'LDG_CUST_A',
          ledgerName: 'Mehta Textiles Pvt Ltd',
          side: 'Dr',
          amount: 66666,
          billAllocations: [{ refType: 'New Ref', refName: 'INV-CAN', amount: 66666 }],
        } as any,
      ],
    },
    // Vendor X (Payable): PUR-501 on 2026-05-01 for 12,000.00 (Due 2026-06-15, 35 days overdue on 2026-07-20)
    {
      id: 'VCH_P1',
      date: '2026-05-01',
      voucherType: 'Purchase',
      voucherNo: 'PUR-501',
      status: 'FINALIZED',
      entries: [
        {
          ledgerId: 'LDG_VEND_X',
          ledgerName: 'Bharath Steel Works',
          side: 'Cr',
          amount: 12000,
          billAllocations: [
            { refType: 'New Ref', refName: 'PUR-501', amount: 12000, creditDays: 45 },
          ],
        } as any,
        { ledgerId: 'LDG_PUR', ledgerName: 'Purchase A/c', side: 'Dr', amount: 12000 },
      ],
    },
    {
      id: 'VCH_PAY1',
      date: '2026-06-20',
      voucherType: 'Payment',
      voucherNo: 'PAY-01',
      status: 'FINALIZED',
      entries: [
        {
          ledgerId: 'LDG_VEND_X',
          ledgerName: 'Bharath Steel Works',
          side: 'Dr',
          amount: 2000.25,
          billAllocations: [{ refType: 'Agst Ref', refName: 'PUR-501', amount: 2000.25 }],
        } as any,
        { ledgerId: 'LDG_BANK', ledgerName: 'HDFC Bank', side: 'Cr', amount: 2000.25 },
      ],
    },
  ];

  return { ledgers, vouchers };
}

test('computeBillsOutstandingReport derives exact 0.01 paise balances, excludes unfinalized entries, and builds settlement trail', async () => {
  const { computeBillsOutstandingReport, computeAccruedInterest } = await import(
    './receivables-payables-aging'
  );
  const { ledgers, vouchers } = createSampleDataset();

  const report = computeBillsOutstandingReport({
    mode: 'RECEIVABLE',
    ledgers,
    vouchers,
    asOfDate: '2026-07-20',
  });

  assert.equal(report.totalBillCount, 3);
  assert.equal(report.excludedVoucherCount, 4);
  assert.equal(report.grandOpeningTotal, 17500.85);
  assert.equal(report.grandPendingTotal, 13500.75);
  assert.equal(report.overdueBillCount, 2);
  assert.equal(report.grandOverdueTotal, 8500.75);

  const inv101 = report.bills.find((b) => b.refName === 'INV-101');
  assert.ok(inv101);
  assert.equal(inv101.openingAmount, 10000.35);
  assert.equal(inv101.settledAmount, 4000.1);
  assert.equal(inv101.pendingAmount, 6000.25);
  assert.equal(inv101.ageDays, 110);
  assert.equal(inv101.overdueDays, 80);
  assert.equal(inv101.settlementTrail.length, 2);
  assert.equal(inv101.settlementTrail[0].refType, 'New Ref');
  assert.equal(inv101.settlementTrail[0].runningPending, 10000.35);
  assert.equal(inv101.settlementTrail[1].refType, 'Agst Ref');
  assert.equal(inv101.settlementTrail[1].voucherNo, 'RCP-01');
  assert.equal(inv101.settlementTrail[1].runningPending, 6000.25);

  // Accrued interest for INV-101: 6000.25 * 18% * (80 / 365) = 236.72
  const expectedInterest = computeAccruedInterest(6000.25, 80, 18);
  assert.equal(inv101.accruedInterest, expectedInterest);
  assert.equal(expectedInterest, 236.72);

  // Party-Wise Summary aggregation
  assert.equal(report.partySummaries.length, 2);
  const mehta = report.partySummaries.find((p) => p.ledgerId === 'LDG_CUST_A');
  assert.ok(mehta);
  assert.equal(mehta.billCount, 2);
  assert.equal(mehta.overdueBillCount, 1);
  assert.equal(mehta.pendingAmount, 11000.25);
  assert.equal(mehta.overdueAmount, 6000.25);

  // Overdue-only filter + fuzzy party search
  const overdueOnly = computeBillsOutstandingReport({
    mode: 'RECEIVABLE',
    ledgers,
    vouchers,
    asOfDate: '2026-07-20',
    overdueOnly: true,
    partyQuery: 'mehta',
  });
  assert.equal(overdueOnly.totalBillCount, 1);
  assert.equal(overdueOnly.bills[0].refName, 'INV-101');

  // Payables mode derives Vendor X open bill cleanly
  const payables = computeBillsOutstandingReport({
    mode: 'PAYABLE',
    ledgers,
    vouchers,
    asOfDate: '2026-07-20',
  });
  assert.equal(payables.totalBillCount, 1);
  assert.equal(payables.grandPendingTotal, 9999.75);
  assert.equal(payables.bills[0].refName, 'PUR-501');
  assert.equal(payables.bills[0].settlementTrail.length, 2);
});

test('computeBillAgingBuckets supports default, 15-day preset, custom intervals, and Bill Date vs Due Date basis', async () => {
  const {
    DEFAULT_AGING_BUCKETS,
    SHORT_CYCLE_AGING_BUCKETS,
    computeBillAgingBuckets,
    computeBillsOutstandingReport,
    parseCustomAgingBuckets,
  } = await import('./receivables-payables-aging');

  const { ledgers, vouchers } = createSampleDataset();
  const baseReport = computeBillsOutstandingReport({
    mode: 'RECEIVABLE',
    ledgers,
    vouchers,
    asOfDate: '2026-07-20',
    agingBasis: 'BILL_DATE',
    buckets: DEFAULT_AGING_BUCKETS,
  });

  // By Bill Date on 2026-07-20:
  // INV-102: 15d -> 0-30 (5000.00)
  // +INV-201: 56d -> 31-60 (2500.50)
  // INV-101: 110d -> 90+ (6000.25)
  const byBill = computeBillAgingBuckets(baseReport.bills, {
    asOfDate: '2026-07-20',
    agingBasis: 'BILL_DATE',
    buckets: DEFAULT_AGING_BUCKETS,
  });
  assert.equal(byBill.summaries[0].amount, 5000);
  assert.equal(byBill.summaries[1].amount, 2500.5);
  assert.equal(byBill.summaries[2].amount, 0);
  assert.equal(byBill.summaries[3].amount, 6000.25);
  assert.equal(byBill.grandTotalAmount, 13500.75);

  // By Due Date on 2026-07-20:
  // INV-102: 0d overdue -> 0-30 (5000.00)
  // +INV-201: 41d overdue -> 31-60 (2500.50)
  // INV-101: 80d overdue -> 61-90 (6000.25)
  const byDue = computeBillAgingBuckets(baseReport.bills, {
    asOfDate: '2026-07-20',
    agingBasis: 'DUE_DATE',
    buckets: DEFAULT_AGING_BUCKETS,
  });
  assert.equal(byDue.summaries[0].amount, 5000);
  assert.equal(byDue.summaries[1].amount, 2500.5);
  assert.equal(byDue.summaries[2].amount, 6000.25);
  assert.equal(byDue.summaries[3].amount, 0);
  assert.equal(byDue.grandTotalAmount, 13500.75);

  // 15-day preset (0-15, 16-30, 31-45, 45+)
  const shortCycle = computeBillAgingBuckets(baseReport.bills, {
    asOfDate: '2026-07-20',
    agingBasis: 'BILL_DATE',
    buckets: SHORT_CYCLE_AGING_BUCKETS,
  });
  assert.equal(shortCycle.summaries[0].amount, 5000);
  assert.equal(shortCycle.summaries[3].amount, 8500.75);
  assert.equal(shortCycle.grandTotalAmount, 13500.75);

  // Custom user breaks "20, 75" -> 0-20, 21-75, 75+
  const custom = parseCustomAgingBuckets('20, 75');
  assert.equal(custom.length, 3);
  assert.equal(custom[0].label, '0–20 Days');
  assert.equal(custom[1].label, '21–75 Days');
  assert.equal(custom[2].label, '75+ Days');
});

test('CSV export neutralizes formula-injection prefixes and supports Bill-Wise & Party-Wise views', async () => {
  const {
    buildBillsOutstandingCsv,
    computeBillsOutstandingReport,
    sanitizeBillsCsvCell,
  } = await import('./receivables-payables-aging');

  assert.equal(sanitizeBillsCsvCell('=CMD|calc'), "'=CMD|calc");
  assert.equal(sanitizeBillsCsvCell('+1234'), "'+1234");
  assert.equal(sanitizeBillsCsvCell('-1234'), "'-1234");
  assert.equal(sanitizeBillsCsvCell('@SUM(A1)'), "'@SUM(A1)");

  const { ledgers, vouchers } = createSampleDataset();
  const report = computeBillsOutstandingReport({
    mode: 'RECEIVABLE',
    ledgers,
    vouchers,
    asOfDate: '2026-07-20',
  });

  const billCsv = buildBillsOutstandingCsv(report, {
    viewMode: 'BILL_WISE',
    showInterest: true,
    companyName: 'Anke Traders',
  });
  assert.ok(billCsv.includes('Accrued Interest (INR)'));
  assert.ok(billCsv.includes("'=SUM(A1:A2) Risky Corp"));
  assert.ok(billCsv.includes("'+INV-201"));

  const partyCsv = buildBillsOutstandingCsv(report, {
    viewMode: 'PARTY_WISE',
    showInterest: false,
    companyName: 'Anke Traders',
  });
  assert.ok(partyCsv.includes('0–30 Days (INR)'));
  assert.ok(partyCsv.includes('Grand Total'));
});

test('Alt+G Go-To and legacy-bridge route Bills Receivable and Bills Payable cleanly', async () => {
  const { DEFAULT_ANKE_GOTO_ITEMS } = await import('../ui/anke-ui-kit');
  const {
    resolveMagicRailContextForRoute,
    resolveMenuActionToBridgeRoute,
  } = await import('../core/legacy-bridge');

  assert.ok(DEFAULT_ANKE_GOTO_ITEMS.some((i) => i.route === 'bills-receivable'));
  assert.ok(DEFAULT_ANKE_GOTO_ITEMS.some((i) => i.route === 'bills-payable'));
  assert.equal(resolveMenuActionToBridgeRoute('bills-receivable'), 'bills-receivable');
  assert.equal(resolveMenuActionToBridgeRoute('bills-payable'), 'bills-payable');
  assert.equal(resolveMagicRailContextForRoute('bills-receivable').screenKind, 'report');
  assert.equal(resolveMagicRailContextForRoute('bills-payable').screenTitle, 'Bills Payable');
});
