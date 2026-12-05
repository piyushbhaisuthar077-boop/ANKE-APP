import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AnkeAccountingEngine,
  checkNegativeCashAndStockWarnings,
  computeAutoRoundOff,
  getActiveFinancialYearBounds,
  sanitizeCsvCell,
  sanitizeTextInput,
  validateDateWithinFinancialYear,
  validateDoubleEntry,
} from './anke-accounting-engine';
import { AnkeVaultEngine } from './anke-vault-engine';

describe('Anke Cloud OS — Core Accounting Engine', () => {
  it('enforces strict double-entry reconciliation down to 1 paisa (₹0.01) and blocks empty/zero entries', () => {
    // Balanced down to 1 paisa
    const ok = validateDoubleEntry([
      { ledgerId: 'L1', ledgerName: 'Apex Traders', side: 'Dr', amount: 1180.01 },
      { ledgerId: 'L2', ledgerName: 'Sales Accounts', side: 'Cr', amount: 1000.01 },
      { ledgerId: 'L3', ledgerName: 'Output CGST', side: 'Cr', amount: 90.0 },
      { ledgerId: 'L4', ledgerName: 'Output SGST', side: 'Cr', amount: 90.0 },
    ]);
    assert.equal(ok.valid, true);
    assert.equal(ok.diffPaise, 0);
    assert.equal(ok.totalDebit, 1180.01);
    assert.equal(ok.totalCredit, 1180.01);

    // 1-paisa mismatch must fail
    const mismatch = validateDoubleEntry([
      { ledgerId: 'L1', ledgerName: 'Apex Traders', side: 'Dr', amount: 1180.01 },
      { ledgerId: 'L2', ledgerName: 'Sales Accounts', side: 'Cr', amount: 1180.0 },
    ]);
    assert.equal(mismatch.valid, false);
    assert.equal(mismatch.diffPaise, 1);
    assert.equal(mismatch.difference, 0.01);

    // Zero-amount and empty-ledger must fail
    const zeroAndEmpty = validateDoubleEntry([
      { ledgerId: '', ledgerName: '', side: 'Dr', amount: 500 },
      { ledgerId: 'L2', ledgerName: 'Sales', side: 'Cr', amount: 0 },
    ]);
    assert.equal(zeroAndEmpty.valid, false);
    assert.ok(zeroAndEmpty.errors.some((e) => e.includes('empty-ledger')));
    assert.ok(zeroAndEmpty.errors.some((e) => e.includes('greater than')));
  });

  it('calculates automatic Round Off strictly within +/- ₹0.50', () => {
    const up = computeAutoRoundOff(1180.62);
    assert.equal(up.roundedTotal, 1181);
    assert.equal(up.roundOffDelta, 0.38);
    assert.equal(up.side, 'Cr');
    assert.ok(Math.abs(up.roundOffDelta) <= 0.5);

    const down = computeAutoRoundOff(1180.34);
    assert.equal(down.roundedTotal, 1180);
    assert.equal(down.roundOffDelta, -0.34);
    assert.equal(down.side, 'Dr');
    assert.ok(Math.abs(down.roundOffDelta) <= 0.5);

    const exact = computeAutoRoundOff(2500.0);
    assert.equal(exact.roundOffDelta, 0);
    assert.equal(exact.side, 'NONE');
  });

  it('validates voucher dates against Indian Financial Year (1 April – 31 March) and book lock date', () => {
    const fy = getActiveFinancialYearBounds('2026-12-05');
    assert.equal(fy.fyStart, '2026-04-01');
    assert.equal(fy.fyEnd, '2027-03-31');
    assert.equal(fy.fyKey, '2026_27');

    const company = { fyStart: '2026-04-01', fyEnd: '2027-03-31', lockDate: '2026-06-30' };
    assert.equal(validateDateWithinFinancialYear('2026-07-01', company).valid, true);
    assert.equal(validateDateWithinFinancialYear('2027-03-31', company).valid, true);

    // Out of FY
    const beforeFy = validateDateWithinFinancialYear('2026-03-31', company);
    assert.equal(beforeFy.valid, false);
    assert.ok(beforeFy.reason?.includes('outside active Financial Year'));

    // Locked period
    const locked = validateDateWithinFinancialYear('2026-06-15', company);
    assert.equal(locked.valid, false);
    assert.ok(locked.reason?.includes('locked'));

    // Non-existent calendar date
    assert.equal(validateDateWithinFinancialYear('2026-02-30', company).valid, false);
  });

  it('sanitizes XSS tags and neutralizes CSV formula injection prefixes', () => {
    const cleanText = sanitizeTextInput('<script>alert(1)</script><b>Apex</b> & Sons');
    assert.equal(cleanText, 'Apex & Sons');

    assert.equal(sanitizeCsvCell('=SUM(A1:A5)'), "'=SUM(A1:A5)");
    assert.equal(sanitizeCsvCell('+cmd|"/c calc"!A0'), '"\'+cmd|""/c calc""!A0"');
    assert.equal(sanitizeCsvCell('-1+1'), "'-1+1");
    assert.equal(sanitizeCsvCell('@HYPERLINK("http://x")'), '"\'@HYPERLINK(""http://x"")"');
    // Pure negative accounting numbers remain intact
    assert.equal(sanitizeCsvCell('-450.25'), '-450.25');
  });

  it('maintains sub-second (<10ms) Map lookup indexes and O(1) closing balances across 5,000+ records', () => {
    const engine = new AnkeAccountingEngine();
    const ledgers = [];
    const stockItems = [];
    const vouchers = [];

    for (let i = 1; i <= 5000; i += 1) {
      ledgers.push({
        id: `LED_${i}`,
        name: `Party Account ${i}`,
        group: i === 1 ? 'Cash-in-Hand' : 'Sundry Debtors',
        openingBalance: i === 1 ? 1000 : 100,
        openingType: 'Dr',
      });
    }
    for (let i = 1; i <= 1000; i += 1) {
      stockItems.push({
        id: `ITM_${i}`,
        name: `Stock Item ${i}`,
        hsn: `8471${String(i % 20).padStart(2, '0')}`,
        enableQuantity: true,
        openingQty: 5,
      });
    }
    for (let i = 1; i <= 2000; i += 1) {
      vouchers.push({
        id: `VCH_${i}`,
        voucherNo: `INV/${String(i).padStart(4, '0')}`,
        type: 'SALES',
        date: '2026-08-15',
        entries: [
          { ledgerId: 'LED_2500', side: 'Dr' as const, amount: 10 },
          { ledgerId: 'LED_2', side: 'Cr' as const, amount: 10 },
        ],
        items: i <= 3 ? [{ itemId: 'ITM_1', qty: 1 }] : [],
      });
    }

    const stats = engine.rebuildIndexes({ ledgers, stockItems, vouchers }, 'CMP_10001');
    assert.equal(stats.ledgerCount, 5000);
    assert.equal(stats.stockItemCount, 1000);
    assert.equal(stats.voucherCount, 2000);

    const t0 = performance.now();
    const ledger = engine.getLedgerById('LED_2500');
    const bal = engine.getLedgerClosingBalance('LED_2500');
    const byHsn = engine.getStockItemsByHsn('847101');
    const vch = engine.getVoucherByNumber('INV/1999');
    const lookupMs = performance.now() - t0;

    assert.ok(lookupMs < 10, `Expected O(1) lookups under 10ms, got ${lookupMs.toFixed(2)}ms`);
    assert.equal(ledger?.name, 'Party Account 2500');
    // Opening 100 Dr + 2000 * 10 Dr = 20100 Dr
    assert.equal(bal.amount, 20100);
    assert.equal(bal.side, 'Dr');
    assert.ok(byHsn.length > 0);
    assert.equal(vch?.id, 'VCH_1999');

    // Negative cash & negative stock warning detection (Rule 14)
    const warnings = checkNegativeCashAndStockWarnings(engine, {
      entries: [{ ledgerId: 'LED_1', ledgerName: 'Party Account 1', side: 'Cr', amount: 1500 }],
      outwardItems: [{ itemId: 'ITM_1', itemName: 'Stock Item 1', qty: 5 }],
    });
    assert.equal(warnings.length, 2);
    assert.ok(warnings.some((w) => w.kind === 'NEGATIVE_CASH'));
    assert.ok(warnings.some((w) => w.kind === 'NEGATIVE_STOCK'));
  });

  it('auto-migrates legacy plain localStorage data into AES-256 encrypted .anke vault without data loss', async () => {
    const storeMap = new Map<string, string>();
    const prevLocalStorage = (globalThis as Record<string, unknown>).localStorage;
    (globalThis as Record<string, unknown>).localStorage = {
      get length() {
        return storeMap.size;
      },
      key: (idx: number) => Array.from(storeMap.keys())[idx] ?? null,
      getItem: (k: string) => (storeMap.has(k) ? storeMap.get(k)! : null),
      setItem: (k: string, v: string) => {
        storeMap.set(k, String(v));
      },
      removeItem: (k: string) => {
        storeMap.delete(k);
      },
      clear: () => storeMap.clear(),
    };

    try {
      const legacyPayload = {
        company: {
          name: 'Anke Precision Components Pvt Ltd',
          gstin: '27AABCA1234F1Z5',
          state: 'Maharashtra',
          fyStart: '2026-04-01',
          fyEnd: '2027-03-31',
        },
        ledgers: [
          { id: 'L_CUST_1', name: 'Mehta Industrial Corp', group: 'Sundry Debtors', openingBalance: 12500, openingType: 'Dr' },
          { id: 'L_SALES_1', name: 'Sales Accounts', group: 'Sales Accounts', openingBalance: 0, openingType: 'Cr' },
        ],
        stockItems: [
          { id: 'I_GEAR_1', name: 'Helical Gear 40T', hsn: '8483', gstRate: 18, enableGst: true, enableQuantity: true, unit: 'NOS', rate: 1200 },
        ],
        vouchers: [
          {
            id: 'V_INV_1',
            voucherNo: 'INV/0001',
            type: 'SALES',
            date: '2026-09-10',
            entries: [
              { ledgerId: 'L_CUST_1', side: 'Dr', amount: 1416 },
              { ledgerId: 'L_SALES_1', side: 'Cr', amount: 1416 },
            ],
          },
        ],
      };

      storeMap.set('ANKE_COMPANY_VAULT_CMP_10099', JSON.stringify(legacyPayload));

      const vault = new AnkeVaultEngine();
      const engine = new AnkeAccountingEngine();

      const res = await engine.migrateLegacyLocalStorageToVault('CMP_10099', null, {
        vault,
        skipCloudSync: true,
      });

      assert.equal(res.migrated, true);
      assert.equal(res.counts.ledgers, 2);
      assert.equal(res.counts.stockItems, 1);
      assert.equal(res.counts.vouchers, 1);
      assert.deepEqual(res.counts.fyPartitions, ['2026_27']);

      // Reload strictly from AES-256 encrypted .anke vault and confirm 0 data loss
      const reloaded = await engine.loadStateFromEncryptedVault('CMP_10099', {
        vault,
        fy: '2026_27',
      });
      assert.ok(reloaded);
      assert.equal(reloaded.company?.name, 'Anke Precision Components Pvt Ltd');
      assert.equal(reloaded.ledgers?.length, 2);
      assert.equal(reloaded.stockItems?.length, 1);
      assert.equal(reloaded.vouchers?.length, 1);
      assert.equal(engine.getLedgerByName('Mehta Industrial Corp')?.id, 'L_CUST_1');
      assert.equal(engine.getStockItemsByHsn('8483')[0]?.name, 'Helical Gear 40T');

      // Second migration pass must be a safe no-op
      const secondPass = await engine.migrateLegacyLocalStorageToVault('CMP_10099', null, {
        vault,
        skipCloudSync: true,
      });
      assert.equal(secondPass.migrated, false);
      assert.equal(secondPass.alreadyMigrated, true);

      vault.cancelPendingTimers();
    } finally {
      (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
    }
  });
});
