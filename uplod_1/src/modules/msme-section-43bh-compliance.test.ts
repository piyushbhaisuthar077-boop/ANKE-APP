/**
 * Unit Tests for Domain 9:
 * MSME Udyam Supplier Classification & Income Tax Section 43B(h) 15/45-Day Payment Compliance Engine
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

function makeSupplier(
  overrides: Partial<AnkeLedgerMasterRecord> & Record<string, unknown>
): AnkeLedgerMasterRecord {
  const now = '2025-04-01T00:00:00.000Z';
  return {
    id: overrides.id ?? 'LDG_SUP_1',
    name: overrides.name ?? 'Sample MSME Supplier',
    groupId: overrides.groupId ?? 'grp_sundry_creditors',
    group: overrides.group ?? 'Sundry Creditors',
    parent: overrides.parent ?? 'Current Liabilities',
    openingBalance: 0,
    openingType: 'Cr',
    maintainBillByBill: true,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  } as AnkeLedgerMasterRecord;
}

test('isSection43BhApplicable strictly covers Micro & Small Manufacturing/Services and excludes Medium & Trading Only', async () => {
  const { isSection43BhApplicable, computeStatutoryCreditLimitDays } = await import(
    './msme-section-43bh-compliance'
  );

  // Eligible combinations
  assert.equal(
    isSection43BhApplicable({ msmeCategory: 'MICRO', msmeActivity: 'MANUFACTURING' }),
    true
  );
  assert.equal(
    isSection43BhApplicable({ msmeCategory: 'SMALL', msmeActivity: 'SERVICES' }),
    true
  );
  assert.equal(
    isSection43BhApplicable({ msmeCategory: 'Micro', msmeActivity: 'SERVICES' }),
    true
  );

  // Excluded combinations
  assert.equal(
    isSection43BhApplicable({ msmeCategory: 'MEDIUM', msmeActivity: 'MANUFACTURING' }),
    false
  );
  assert.equal(
    isSection43BhApplicable({ msmeCategory: 'MICRO', msmeActivity: 'TRADING_ONLY' }),
    false
  );
  assert.equal(
    isSection43BhApplicable({ msmeCategory: 'SMALL', msmeActivity: 'TRADING_ONLY' }),
    false
  );
  assert.equal(
    isSection43BhApplicable({ msmeCategory: 'NONE', msmeActivity: 'MANUFACTURING' }),
    false
  );

  // Section 15 credit cap enforcement
  assert.equal(computeStatutoryCreditLimitDays(false, 60), 15);
  assert.equal(computeStatutoryCreditLimitDays(false, 30), 15);
  assert.equal(computeStatutoryCreditLimitDays(true, 90), 45);
  assert.equal(computeStatutoryCreditLimitDays(true, 45), 45);
  assert.equal(computeStatutoryCreditLimitDays(true, 30), 30);
});

test('updatePartyMsmeProfile validates Udyam format, enforces 15/45-day cap, and persists in encrypted masters.anke', async () => {
  const { AnkeVaultEngine } = await import('../core/anke-vault-engine');
  const { loadAllLedgers } = await import('./ledger-master');
  const { updatePartyMsmeProfile, extractPartyMsmeProfile } = await import(
    './msme-section-43bh-compliance'
  );

  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_43BH1';
  const passphrase = 'test-company-secret-key';

  const supplier = makeSupplier({
    id: 'LDG_SURAT_FAB',
    name: 'Surat Precision Fab Works',
  });

  await vault.saveVaultPartition(
    companyId,
    'masters',
    {
      schemaVersion: 1,
      companyId,
      updatedAt: '2025-04-01T00:00:00.000Z',
      groups: [],
      ledgers: [supplier],
      costCenters: [],
      priceLists: [],
      taxSlabs: [],
    },
    { passphraseOrCompanyKey: passphrase }
  );

  // Reject invalid Udyam format
  const bad = await updatePartyMsmeProfile(
    companyId,
    'LDG_SURAT_FAB',
    {
      udyamNumber: 'INVALID-123',
      msmeCategory: 'MICRO',
      msmeActivity: 'MANUFACTURING',
      hasWrittenAgreement: true,
      agreedCreditDays: 60,
    },
    { vault, passphraseOrCompanyKey: passphrase }
  );
  assert.equal(bad.saved, false);
  assert.ok(bad.error?.includes('UDYAM-XX-00-0000000'));

  // Persist valid Udyam with written agreement (agreed 60d -> strictly capped at 45d)
  const saved = await updatePartyMsmeProfile(
    companyId,
    'LDG_SURAT_FAB',
    {
      udyamNumber: 'udyam-gj-22-0045678',
      msmeCategory: 'MICRO',
      msmeActivity: 'MANUFACTURING',
      hasWrittenAgreement: true,
      agreedCreditDays: 60,
    },
    { vault, passphraseOrCompanyKey: passphrase }
  );
  assert.equal(saved.saved, true);
  assert.equal(saved.profile?.udyamNumber, 'UDYAM-GJ-22-0045678');
  assert.equal(saved.profile?.agreedCreditDays, 45);

  // Round-trip reload from encrypted masters.anke via loadAllLedgers
  const reloaded = await loadAllLedgers(companyId, {
    vault,
    passphraseOrCompanyKey: passphrase,
  });
  const matched = reloaded.ledgers.find((l) => l.id === 'LDG_SURAT_FAB');
  assert.ok(matched);
  const extracted = extractPartyMsmeProfile(matched);
  assert.equal(extracted.udyamNumber, 'UDYAM-GJ-22-0045678');
  assert.equal(extracted.msmeCategory, 'MICRO');
  assert.equal(extracted.msmeActivity, 'MANUFACTURING');
  assert.equal(extracted.hasWrittenAgreement, true);
  assert.equal(extracted.agreedCreditDays, 45);
});

test('computeSection43BhComplianceReport accurately tracks March-April grace window, 31st March disallowance, 7-day alerts, and excludes Medium/Trading/unfinalized vouchers', async () => {
  const { computeSection43BhComplianceReport } = await import(
    './msme-section-43bh-compliance'
  );

  const ledgers: AnkeLedgerMasterRecord[] = [
    // Eligible Micro Manufacturing (No Agreement -> 15d)
    makeSupplier({
      id: 'LDG_MICRO_MFG',
      name: 'Navrang Precision Tools',
      udyamNumber: 'UDYAM-GJ-01-0011111',
      msmeCategory: 'Micro',
      msmeActivity: 'MANUFACTURING',
      hasWrittenAgreement: false,
      agreedCreditDays: 15,
    }),
    // Eligible Small Services (Written Agreement -> 45d)
    makeSupplier({
      id: 'LDG_SMALL_SVC',
      name: '=HYPERLINK("bad") TechOps India',
      udyamNumber: 'UDYAM-MH-12-0022222',
      msmeCategory: 'Small',
      msmeActivity: 'SERVICES',
      hasWrittenAgreement: true,
      agreedCreditDays: 45,
    }),
    // Excluded: Medium Manufacturing
    makeSupplier({
      id: 'LDG_MEDIUM_MFG',
      name: 'Apex Heavy Forgings',
      udyamNumber: 'UDYAM-MH-12-0033333',
      msmeCategory: 'Medium',
      msmeActivity: 'MANUFACTURING',
      hasWrittenAgreement: false,
    }),
    // Excluded: Micro Trading Only
    makeSupplier({
      id: 'LDG_MICRO_TRADER',
      name: 'Shree Wholesale Traders',
      udyamNumber: 'UDYAM-GJ-01-0044444',
      msmeCategory: 'Micro',
      msmeActivity: 'TRADING_ONLY',
      hasWrittenAgreement: false,
    }),
  ];

  // FY 2025-26 (`2025-04-01` to `2026-03-31`) evaluated on `2026-04-12`
  const fy2526Vouchers: AnkeVoucherRecord[] = [
    // 1. March invoice paid in April WITHIN 15-day statutory window -> COMPLIANT_PAID_ON_TIME (allowable in FY 2025-26!)
    // Bill Date: 2026-03-22, 15d limit -> Due 2026-04-06. Paid on 2026-04-04.
    {
      id: 'VCH_P_MAR_GRACE',
      date: '2026-03-22',
      voucherType: 'Purchase',
      voucherNo: 'PUR-MAR-01',
      status: 'FINALIZED',
      entries: [
        {
          ledgerId: 'LDG_MICRO_MFG',
          ledgerName: 'Navrang Precision Tools',
          side: 'Cr',
          amount: 25000.5,
          billAllocations: [{ refType: 'New Ref', refName: 'PUR-MAR-01', amount: 25000.5 }],
        } as any,
        { ledgerId: 'LDG_PUR', ledgerName: 'Purchase A/c', side: 'Dr', amount: 25000.5 },
      ],
    },
    // 2. Feb invoice OVERDUE & UNPAID on 31-Mar-2026 -> DISALLOWED_FY_END (2026-02-10 + 15d = 2026-02-25)
    {
      id: 'VCH_P_FEB_DISALLOW',
      date: '2026-02-10',
      voucherType: 'Purchase',
      voucherNo: 'PUR-FEB-02',
      status: 'FINALIZED',
      entries: [
        {
          ledgerId: 'LDG_MICRO_MFG',
          ledgerName: 'Navrang Precision Tools',
          side: 'Cr',
          amount: 18000.75,
          billAllocations: [{ refType: 'New Ref', refName: 'PUR-FEB-02', amount: 18000.75 }],
        } as any,
        { ledgerId: 'LDG_PUR', ledgerName: 'Purchase A/c', side: 'Dr', amount: 18000.75 },
      ],
    },
    // Partial Debit Note of 3,000.25 before 31-Mar -> remaining 15,000.50 disallowed at FY end!
    {
      id: 'VCH_DN_FEB',
      date: '2026-02-20',
      voucherType: 'Debit Note',
      voucherNo: 'DN-01',
      status: 'FINALIZED',
      entries: [
        {
          ledgerId: 'LDG_MICRO_MFG',
          ledgerName: 'Navrang Precision Tools',
          side: 'Dr',
          amount: 3000.25,
          billAllocations: [{ refType: 'Agst Ref', refName: 'PUR-FEB-02', amount: 3000.25 }],
        } as any,
        { ledgerId: 'LDG_PUR', ledgerName: 'Purchase A/c', side: 'Cr', amount: 3000.25 },
      ],
    },
    // 3. Small Services (45d written agreement): Bill 2026-03-04 -> Due 2026-04-18 (6 days left as of 2026-04-12 -> DUE_SOON_7_DAYS)
    {
      id: 'VCH_P_SVC_SOON',
      date: '2026-03-04',
      voucherType: 'Purchase',
      voucherNo: '+SVC-03',
      status: 'FINALIZED',
      entries: [
        {
          ledgerId: 'LDG_SMALL_SVC',
          ledgerName: '=HYPERLINK("bad") TechOps India',
          side: 'Cr',
          amount: 12000,
          billAllocations: [{ refType: 'New Ref', refName: '+SVC-03', amount: 12000 }],
        } as any,
        { ledgerId: 'LDG_EXP', ledgerName: 'IT Services', side: 'Dr', amount: 12000 },
      ],
    },
    // 4. Excluded suppliers (Medium & Micro Trading Only) — MUST NOT appear
    {
      id: 'VCH_P_MED',
      date: '2026-01-05',
      voucherType: 'Purchase',
      voucherNo: 'MED-01',
      status: 'FINALIZED',
      entries: [
        {
          ledgerId: 'LDG_MEDIUM_MFG',
          ledgerName: 'Apex Heavy Forgings',
          side: 'Cr',
          amount: 50000,
          billAllocations: [{ refType: 'New Ref', refName: 'MED-01', amount: 50000 }],
        } as any,
      ],
    },
    {
      id: 'VCH_P_TRADER',
      date: '2026-01-06',
      voucherType: 'Purchase',
      voucherNo: 'TRD-01',
      status: 'FINALIZED',
      entries: [
        {
          ledgerId: 'LDG_MICRO_TRADER',
          ledgerName: 'Shree Wholesale Traders',
          side: 'Cr',
          amount: 40000,
          billAllocations: [{ refType: 'New Ref', refName: 'TRD-01', amount: 40000 }],
        } as any,
      ],
    },
    // 5. Unfinalized voucher (PENDING_APPROVAL) — MUST be excluded
    {
      id: 'VCH_PEND',
      date: '2026-02-01',
      voucherType: 'Purchase',
      voucherNo: 'PEND-99',
      approvalStatus: 'PENDING_APPROVAL',
      entries: [
        {
          ledgerId: 'LDG_MICRO_MFG',
          ledgerName: 'Navrang Precision Tools',
          side: 'Cr',
          amount: 99999,
          billAllocations: [{ refType: 'New Ref', refName: 'PEND-99', amount: 99999 }],
        } as any,
      ],
    } as any,
  ];

  // Next-FY April payment clearing the March bill within 15 days (on 2026-04-04 <= 2026-04-06)
  const nextFyVouchers: AnkeVoucherRecord[] = [
    {
      id: 'VCH_PAY_APR_GRACE',
      date: '2026-04-04',
      voucherType: 'Payment',
      voucherNo: 'PAY-APR-01',
      status: 'FINALIZED',
      entries: [
        {
          ledgerId: 'LDG_MICRO_MFG',
          ledgerName: 'Navrang Precision Tools',
          side: 'Dr',
          amount: 25000.5,
          billAllocations: [{ refType: 'Agst Ref', refName: 'PUR-MAR-01', amount: 25000.5 }],
        } as any,
        { ledgerId: 'LDG_BANK', ledgerName: 'HDFC Bank', side: 'Cr', amount: 25000.5 },
      ],
    },
  ];

  const report = computeSection43BhComplianceReport({
    ledgers,
    vouchers: fy2526Vouchers,
    nextFyVouchers,
    fyKey: '2025_26',
    asOfDate: '2026-04-12',
  });

  // Only 2 eligible suppliers (Medium + Trading Only excluded!)
  assert.equal(report.kpi.eligibleSupplierCount, 2);
  assert.equal(report.kpi.excludedSupplierCount, 2);
  assert.equal(report.kpi.totalTrackedBills, 3);
  assert.equal(report.excludedVoucherCount, 1);

  // 1. March invoice paid in April within 15d -> COMPLIANT_PAID_ON_TIME, zero disallowance
  const marGrace = report.bills.find((b) => b.refName === 'PUR-MAR-01');
  assert.ok(marGrace);
  assert.equal(marGrace.status, 'COMPLIANT_PAID_ON_TIME');
  assert.equal(marGrace.isMarchGraceAllowed, true);
  assert.equal(marGrace.actualSettlementDate, '2026-04-04');
  assert.equal(marGrace.pendingAmount, 0);
  assert.equal(marGrace.disallowedAmount, 0);

  // 2. Feb invoice unpaid on 31-Mar -> DISALLOWED_FY_END (15,000.50 after 3,000.25 Debit Note)
  const febDisallowed = report.bills.find((b) => b.refName === 'PUR-FEB-02');
  assert.ok(febDisallowed);
  assert.equal(febDisallowed.status, 'DISALLOWED_FY_END');
  assert.equal(febDisallowed.pendingAmount, 15000.5);
  assert.equal(febDisallowed.disallowedAmount, 15000.5);
  assert.equal(febDisallowed.settlementTrail.length, 2);

  // 3. Small Services due on 2026-04-18 (6 days remaining on 2026-04-12) -> DUE_SOON_7_DAYS
  const svcSoon = report.bills.find((b) => b.refName === '+SVC-03');
  assert.ok(svcSoon);
  assert.equal(svcSoon.status, 'DUE_SOON_7_DAYS');
  assert.equal(svcSoon.daysRemainingOrOverdue, 6);
  assert.equal(svcSoon.statutoryLimitDays, 45);
  assert.equal(svcSoon.disallowedAmount, 0);

  // KPI strip exact totals
  assert.equal(report.kpi.totalMsmePayables, 27000.5);
  assert.equal(report.kpi.dueWithin7DaysAmount, 12000);
  assert.equal(report.kpi.dueWithin7DaysCount, 1);
  assert.equal(report.kpi.breachedAmount, 15000.5);
  assert.equal(report.kpi.breachedCount, 1);
  assert.equal(report.kpi.projectedDisallowanceAmount, 15000.5);
  assert.equal(report.kpi.disallowedFyEndCount, 1);
  assert.equal(report.kpi.compliantPaidCount, 1);

  // Category filter: Small Only
  const smallOnly = computeSection43BhComplianceReport({
    ledgers,
    vouchers: fy2526Vouchers,
    nextFyVouchers,
    fyKey: '2025_26',
    asOfDate: '2026-04-12',
    categoryFilter: 'SMALL',
  });
  assert.equal(smallOnly.bills.length, 1);
  assert.equal(smallOnly.bills[0].msmeCategory, 'SMALL');
});

test('Sanitized Audit CSV escapes formula-injection prefixes and Alt+G / bridge route wiring works cleanly', async () => {
  const {
    buildSection43BhAuditCsv,
    computeSection43BhComplianceReport,
    sanitizeMsmeCsvCell,
  } = await import('./msme-section-43bh-compliance');
  const { DEFAULT_ANKE_GOTO_ITEMS } = await import('../ui/anke-ui-kit');
  const {
    resolveMagicRailContextForRoute,
    resolveMenuActionToBridgeRoute,
  } = await import('../core/legacy-bridge');

  assert.equal(sanitizeMsmeCsvCell('=1+1'), "'=1+1");
  assert.equal(sanitizeMsmeCsvCell('+SUM(A1)'), "'+SUM(A1)");
  assert.equal(sanitizeMsmeCsvCell('-100'), "'-100");
  assert.equal(sanitizeMsmeCsvCell('@cmd'), "'@cmd");

  const report = computeSection43BhComplianceReport({
    ledgers: [
      makeSupplier({
        id: 'LDG_INJ',
        name: '=HYPERLINK("evil") Micro Corp',
        udyamNumber: 'UDYAM-GJ-01-0099999',
        msmeCategory: 'Micro',
        msmeActivity: 'MANUFACTURING',
        hasWrittenAgreement: false,
      }),
    ],
    vouchers: [
      {
        id: 'VCH_INJ',
        date: '2026-03-01',
        voucherType: 'Purchase',
        voucherNo: '+BILL-01',
        status: 'FINALIZED',
        entries: [
          {
            ledgerId: 'LDG_INJ',
            ledgerName: '=HYPERLINK("evil") Micro Corp',
            side: 'Cr',
            amount: 5000,
            billAllocations: [{ refType: 'New Ref', refName: '+BILL-01', amount: 5000 }],
          } as any,
        ],
      },
    ],
    fyKey: '2025_26',
    asOfDate: '2026-03-31',
  });

  const csv = buildSection43BhAuditCsv(report, 'Anke Audit Co');
  assert.ok(csv.includes('Section 43B(h)'));
  assert.ok(csv.includes("'=HYPERLINK(\"\"evil\"\") Micro Corp"));
  assert.ok(csv.includes("'+BILL-01"));

  assert.ok(DEFAULT_ANKE_GOTO_ITEMS.some((i) => i.route === 'msme-43bh-compliance'));
  assert.equal(resolveMenuActionToBridgeRoute('msme-43bh-compliance'), 'msme-43bh-compliance');
  assert.equal(resolveMagicRailContextForRoute('msme-43bh-compliance').screenKind, 'report');
});
