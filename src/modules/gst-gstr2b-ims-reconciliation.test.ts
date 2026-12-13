import test from 'node:test';
import assert from 'node:assert/strict';
import module from 'node:module';

// Register CSS stub before importing UI-linked modules in Node test runtime
module.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('.css')) {
      return {
        shortCircuit: true,
        url: 'data:text/javascript,export default {};',
      };
    }
    return nextResolve(specifier, context);
  },
});

import type { AnkeVoucherRecord } from '../core/anke-accounting-engine';
import type { AnkeLedgerMasterRecord } from './ledger-master';

const { AnkeVaultEngine } = await import('../core/anke-vault-engine');
const { DEFAULT_ANKE_GOTO_ITEMS } = await import('../ui/anke-ui-kit');
const { resolveMenuActionToBridgeRoute } = await import('../core/legacy-bridge');
const {
  buildImsActionPortalJson,
  buildPurchaseVoucherPrefillFromPortalRecord,
  buildSupplierFollowUpCsv,
  collectCarriedForwardPendingRecords,
  importGstr2bOrImsData,
  loadGstr2bImsVaultFile,
  normalizeSupplierInvoiceNo,
  reconcileBooksWithGstr2b,
  saveGstr2bImsVaultFile,
  setImsInvoiceAction,
} = await import('./gst-gstr2b-ims-reconciliation');

test('importGstr2bOrImsData parses GSTR-2B JSON (B2B/B2BA/CDNR/CDNRA/ISD/IMPG) and IMS CSV with Rule 91 sanitization & AES-256 .anke persistence', async () => {
  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_2B_TEST1';
  const pass = 'anke-2b-test-key';

  // Official GSTR-2B JSON with B2B, B2BA, CDNR, CDNRA, ISD, and IMPG
  const gstr2bJson = {
    data: {
      gstin: '24AABCA1234F1Z5',
      rtnprd: '042026',
      docdata: {
        b2b: [
          {
            ctin: '24AADCS5555K1Z2',
            trdnm: 'Shree Steel Traders',
            inv: [
              {
                inum: 'INV/26-27/00042',
                dt: '10-04-2026',
                val: 118000,
                pos: '24',
                rev: 'N',
                itcavl: 'Y',
                items: [{ rt: 18, txval: 100000, cgst: 9000, sgst: 9000, igst: 0, cess: 0 }],
              },
            ],
          },
        ],
        b2ba: [
          {
            ctin: '27AADCM9999M1Z1',
            trdnm: 'Metro Components Pvt Ltd',
            inv: [
              {
                inum: 'MC-2026-009',
                oinum: 'MC-2026-008',
                odt: '02-04-2026',
                dt: '12-04-2026',
                val: 59000,
                pos: '24',
                rev: 'N',
                itcavl: 'Y',
                items: [{ rt: 18, txval: 50000, igst: 9000, cgst: 0, sgst: 0, cess: 0 }],
              },
            ],
          },
        ],
        cdnr: [
          {
            ctin: '24AADCS5555K1Z2',
            trdnm: 'Shree Steel Traders',
            nt: [
              {
                ntnum: 'CN-001',
                ntty: 'C',
                dt: '15-04-2026',
                val: 11800,
                pos: '24',
                rev: 'N',
                itcavl: 'Y',
                items: [{ rt: 18, txval: 10000, cgst: 900, sgst: 900, igst: 0, cess: 0 }],
              },
            ],
          },
        ],
        cdnra: [
          {
            ctin: '24AADCS5555K1Z2',
            trdnm: 'Shree Steel Traders',
            nt: [
              {
                ntnum: 'DN-002',
                ntty: 'D',
                dt: '18-04-2026',
                val: 5900,
                pos: '24',
                rev: 'N',
                itcavl: 'Y',
                items: [{ rt: 18, txval: 5000, cgst: 450, sgst: 450, igst: 0, cess: 0 }],
              },
            ],
          },
        ],
        isd: [
          {
            ctin: '24AABCA1234F2Z4',
            trdnm: 'Anke Head Office ISD',
            doclist: [
              {
                docnum: 'ISD-001',
                docdt: '20-04-2026',
                doctyp: 'ISD',
                igst: 4000,
                cgst: 1000,
                sgst: 1000,
                cess: 0,
                itcavl: 'Y',
              },
            ],
          },
        ],
        impg: [
          {
            boenum: 'BOE-98765',
            boedt: '22-04-2026',
            portcode: 'INMUN1',
            txval: 200000,
            igst: 36000,
            cess: 0,
          },
        ],
      },
    },
  };

  const importedJson = await importGstr2bOrImsData({
    companyId,
    rawInput: JSON.stringify(gstr2bJson),
    fyKey: '2026_27',
    vault,
    passphraseOrCompanyKey: pass,
  });

  assert.equal(importedJson.detectedFormat, 'GSTR2B_JSON');
  assert.equal(importedJson.returnPeriodMmYyyy, '042026');
  assert.equal(importedJson.importedCount, 6);
  assert.equal(importedJson.vaultFilePath, `Anke_Cloud_OS_Vault/${companyId}/gst_2b_ims_2026_27.anke`);

  // Verify invoice number normalization strips punctuation & leading zeros while keeping exact portal number
  const b2bRec = importedJson.records.find((r) => r.section === 'B2B')!;
  assert.equal(b2bRec.portalInvoiceNo, 'INV/26-27/00042');
  assert.equal(b2bRec.normalizedInvoiceNo, 'INV262742');
  assert.equal(normalizeSupplierInvoiceNo('INV-26-27-42'), 'INV262742');

  // Credit Note carries negative signed ITC
  const cdnrRec = importedJson.records.find((r) => r.section === 'CDNR')!;
  assert.equal(cdnrRec.taxableValue, -10000);
  assert.equal(cdnrRec.cgst, -900);

  // Import IMS CSV with malicious XSS & CSV formula-injection prefixes (Rule 91)
  const imsCsv = [
    'Supplier GSTIN,Trade Name,Invoice Number,Invoice Date,Section,Place of Supply,Reverse Charge,Taxable Value,IGST,CGST,SGST,Cess,IMS Action,Return Period',
    '27BBBBB1111C1Z9,"=HYPERLINK(""http://evil"")<b>Alpha Logistics</b>",+LOG/0007,25-04-2026,B2B,24,Y,20000,3600,0,0,0,P,042026',
  ].join('\r\n');

  const importedCsv = await importGstr2bOrImsData({
    companyId,
    rawInput: imsCsv,
    fyKey: '2026_27',
    vault,
    passphraseOrCompanyKey: pass,
  });

  assert.equal(importedCsv.detectedFormat, 'IMS_CSV');
  assert.equal(importedCsv.totalInPeriod, 7);
  const logRec = importedCsv.records.find((r) => r.supplierGstin === '27BBBBB1111C1Z9')!;
  assert.ok(!logRec.supplierName.startsWith('='));
  assert.ok(!logRec.supplierName.includes('<b>'));
  assert.equal(logRec.portalInvoiceNo, 'LOG/0007');
  assert.equal(logRec.reverseCharge, true);
  assert.equal(logRec.imsAction, 'PENDING');

  // Verify encrypted vault round-trip reload
  const reloaded = await loadGstr2bImsVaultFile(companyId, {
    fyKey: '2026_27',
    vault,
    passphraseOrCompanyKey: pass,
  });
  assert.equal(reloaded.periods['042026'].records.length, 7);
  vault.cancelPendingTimers();
});

test('reconcileBooksWithGstr2b classifies 4 buckets accurately (Exact w/ tolerance, Mismatch, Missing in 2B, Missing in Books) & excludes drafts/cancelled', async () => {
  const ledgers: AnkeLedgerMasterRecord[] = [
    {
      id: 'L_STEEL',
      name: 'Shree Steel Traders',
      groupId: 'G_SC',
      groupName: 'Sundry Creditors',
      gstin: '24AADCS5555K1Z2',
      stateCode: '24',
    } as unknown as AnkeLedgerMasterRecord,
    {
      id: 'L_PUR',
      name: 'Purchase Account',
      groupId: 'G_PUR',
      groupName: 'Purchase Accounts',
    } as unknown as AnkeLedgerMasterRecord,
  ];

  // Portal records: 1 Exact (within ₹0.40 tolerance + punctuation diff), 1 Mismatch (IGST vs CGST+SGST + amount diff), 1 Portal-only missing in books
  const parsed = await importGstr2bOrImsData({
    companyId: 'CMP_2B_RECON',
    skipPersist: true,
    monthIso: '2026-04',
    fyKey: '2026_27',
    rawInput: [
      {
        section: 'B2B',
        stin: '24AADCS5555K1Z2',
        trdnm: 'Shree Steel Traders',
        inum: 'INV/26-27/00042',
        idt: '10-04-2026',
        pos: '24',
        txval: 100000,
        cgst: 9000.4,
        sgst: 9000.4,
        igst: 0,
        action: 'A',
      },
      {
        section: 'B2B',
        stin: '27AADCM9999M1Z1',
        trdnm: 'Metro Components Pvt Ltd',
        inum: 'MC/010',
        idt: '14-04-2026',
        pos: '24',
        txval: 50000,
        igst: 9000,
        cgst: 0,
        sgst: 0,
        action: 'N',
      },
      {
        section: 'B2B',
        stin: '24CCCC1234D1Z8',
        trdnm: 'Sunrise Packaging',
        inum: 'SP-2026-099',
        idt: '20-04-2026',
        pos: '24',
        txval: 30000,
        cgst: 2700,
        sgst: 2700,
        igst: 0,
        action: 'A',
      },
    ],
  });

  const vouchers: AnkeVoucherRecord[] = [
    // 1. Exact Match (normalized INV-26-27-42 matches INV/26-27/00042, ₹0.40 tax diff within ±₹1.00 tolerance)
    {
      id: 'V_PUR_1',
      voucherType: 'F9_PURCHASE',
      voucherNo: 'PUR/001',
      supplierInvoiceNo: 'INV-26-27-42',
      supplierInvoiceDate: '2026-04-10',
      date: '2026-04-10',
      partyLedgerId: 'L_STEEL',
      partyLedgerName: 'Shree Steel Traders',
      partyGstin: '24AADCS5555K1Z2',
      calculation: { taxableSubtotal: 100000, cgstTotal: 9000, sgstTotal: 9000, igstTotal: 0, grandTotal: 118000 },
      entries: [],
      totalDebit: 118000,
      totalCredit: 118000,
    } as unknown as AnkeVoucherRecord,
    // 2. Mismatch (Books recorded CGST+SGST instead of IGST & taxable differs by ₹5,000)
    {
      id: 'V_PUR_2',
      voucherType: 'F9_PURCHASE',
      voucherNo: 'PUR/002',
      supplierInvoiceNo: 'MC-10',
      supplierInvoiceDate: '2026-04-15',
      date: '2026-04-15',
      partyLedgerName: 'Metro Components Pvt Ltd',
      partyGstin: '27AADCM9999M1Z1',
      calculation: { taxableSubtotal: 55000, cgstTotal: 4950, sgstTotal: 4950, igstTotal: 0, grandTotal: 64900 },
      entries: [],
      totalDebit: 64900,
      totalCredit: 64900,
    } as unknown as AnkeVoucherRecord,
    // 3. Books-Only Missing in 2B (Section 16(2)(aa) ITC hold)
    {
      id: 'V_PUR_3',
      voucherType: 'F9_PURCHASE',
      voucherNo: 'PUR/003',
      supplierInvoiceNo: 'LATE-SUP-77',
      supplierInvoiceDate: '2026-04-21',
      date: '2026-04-21',
      partyLedgerName: 'Late Filer Traders',
      partyGstin: '24DDDD9876E1Z3',
      calculation: { taxableSubtotal: 20000, cgstTotal: 1800, sgstTotal: 1800, igstTotal: 0, grandTotal: 23600 },
      entries: [],
      totalDebit: 23600,
      totalCredit: 23600,
    } as unknown as AnkeVoucherRecord,
    // 4. Excluded PENDING_APPROVAL & Optional vouchers
    {
      id: 'V_PUR_PENDING',
      voucherType: 'F9_PURCHASE',
      voucherNo: 'PUR/004',
      supplierInvoiceNo: 'DRAFT-1',
      date: '2026-04-22',
      approvalStatus: 'PENDING_APPROVAL',
      partyGstin: '24EEEE1111F1Z1',
      calculation: { taxableSubtotal: 10000, cgstTotal: 900, sgstTotal: 900, igstTotal: 0, grandTotal: 11800 },
      entries: [],
      totalDebit: 11800,
      totalCredit: 11800,
    } as unknown as AnkeVoucherRecord,
    {
      id: 'V_PUR_OPT',
      voucherType: 'F9_PURCHASE',
      voucherNo: 'PUR/005',
      supplierInvoiceNo: 'MEMO-1',
      date: '2026-04-23',
      voucherStatusTag: 'OPTIONAL',
      partyGstin: '24EEEE1111F1Z1',
      calculation: { taxableSubtotal: 10000, cgstTotal: 900, sgstTotal: 900, igstTotal: 0, grandTotal: 11800 },
      entries: [],
      totalDebit: 11800,
      totalCredit: 11800,
    } as unknown as AnkeVoucherRecord,
  ];

  const recon = reconcileBooksWithGstr2b({
    companyId: 'CMP_2B_RECON',
    companyGstin: '24AABCA1234F1Z5',
    fyKey: '2026_27',
    monthIso: '2026-04',
    vouchers,
    ledgers,
    portalRecords: parsed.records,
    toleranceAmount: 1.0,
  });

  assert.equal(recon.counts.exactMatched, 1);
  assert.equal(recon.counts.mismatch, 1);
  assert.equal(recon.counts.booksOnlyMissingIn2b, 1);
  assert.equal(recon.counts.portalOnlyMissingInBooks, 1);
  assert.equal(recon.counts.excludedDraftCount, 2);

  const mismatchRow = recon.rows.find((r) => r.status === 'MISMATCH')!;
  assert.equal(mismatchRow.taxableVariance, 5000);
  assert.equal(mismatchRow.totalTaxVariance, 900);
  assert.ok(mismatchRow.mismatchReasons.some((m) => m.includes('Tax Head mismatch')));
  assert.ok(mismatchRow.mismatchReasons.some((m) => m.includes('Date mismatch')));

  const missing2bRow = recon.rows.find((r) => r.status === 'BOOKS_ONLY_MISSING_IN_2B')!;
  assert.equal(missing2bRow.section16_2_aaHold, true);
  assert.equal(recon.gstr3bTable4.section16_2_aaHoldItc.total, 3600);

  // Verify [B] Create Purchase Voucher prefill for PORTAL_ONLY_MISSING_IN_BOOKS
  const portalOnlyRow = recon.rows.find((r) => r.status === 'PORTAL_ONLY_MISSING_IN_BOOKS')!;
  assert.equal(portalOnlyRow.canCreatePurchaseVoucher, true);
  const prefill = buildPurchaseVoucherPrefillFromPortalRecord(portalOnlyRow.portal!, ledgers, '24');
  assert.equal(prefill.voucherType, 'F9_PURCHASE');
  assert.equal(prefill.supplierInvoiceNo, 'SP-2026-099');
  assert.equal(prefill.partyGstin, '24CCCC1234D1Z8');
  assert.equal(prefill.lines?.[0].rate, 30000);
  assert.equal(prefill.lines?.[0].gstRate, 18);
});

test('IMS Accept/Reject/Pending workflow updates GSTR-3B Table 4 ITC, carries forward PENDING to next month, sanitizes exports & routes via Alt+G', async () => {
  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_IMS_FLOW';
  const pass = 'anke-ims-key';

  const imp = await importGstr2bOrImsData({
    companyId,
    fyKey: '2026_27',
    monthIso: '2026-04',
    vault,
    passphraseOrCompanyKey: pass,
    rawInput: [
      {
        section: 'B2B',
        stin: '24AAAA1111A1Z1',
        trdnm: '=Evil Supplier',
        inum: 'INV-A1',
        idt: '05-04-2026',
        pos: '24',
        txval: 100000,
        cgst: 9000,
        sgst: 9000,
      },
      {
        section: 'B2B',
        stin: '27BBBB2222B1Z2',
        trdnm: 'Reject Vendor',
        inum: 'INV-R1',
        idt: '06-04-2026',
        pos: '24',
        txval: 50000,
        igst: 9000,
      },
      {
        section: 'B2B',
        stin: '27CCCC3333C1Z3',
        trdnm: 'Pending Vendor',
        inum: 'INV-P1',
        idt: '07-04-2026',
        pos: '24',
        txval: 40000,
        igst: 7200,
      },
      {
        section: 'IMPG',
        stin: 'IMPORT_ICEGATE',
        trdnm: 'Customs',
        boenum: 'BOE-555',
        boedt: '08-04-2026',
        txval: 100000,
        igst: 18000,
      },
    ],
  });

  const vf = imp.vaultFile;
  const rA = imp.records.find((r) => r.portalInvoiceNo === 'INV-A1')!;
  const rR = imp.records.find((r) => r.portalInvoiceNo === 'INV-R1')!;
  const rP = imp.records.find((r) => r.portalInvoiceNo === 'INV-P1')!;
  const rBoe = imp.records.find((r) => r.portalInvoiceNo === 'BOE-555')!;

  setImsInvoiceAction(vf, rA.recordKey, 'ACCEPT', { returnPeriodMmYyyy: '042026' });
  setImsInvoiceAction(vf, rR.recordKey, 'REJECT', { returnPeriodMmYyyy: '042026' });
  setImsInvoiceAction(vf, rP.recordKey, 'PENDING', { returnPeriodMmYyyy: '042026' });
  setImsInvoiceAction(vf, rBoe.recordKey, 'ACCEPT', { returnPeriodMmYyyy: '042026' });
  await saveGstr2bImsVaultFile(companyId, vf, { vault, passphraseOrCompanyKey: pass });

  // April 2026 Reconciliation: Eligible GSTR-3B Table 4 ITC includes INV-A1 (18,000) + BOE-555 (18,000) = 36,000; excludes REJECT (9,000) & PENDING (7,200)
  const aprRecon = reconcileBooksWithGstr2b({
    companyId,
    companyGstin: '24AABCA1234F1Z5',
    fyKey: '2026_27',
    monthIso: '2026-04',
    vouchers: [],
    portalRecords: vf.periods['042026'].records,
  });

  assert.equal(aprRecon.gstr3bTable4.allOtherItc.total, 18000);
  assert.equal(aprRecon.gstr3bTable4.importOfGoods.total, 18000);
  assert.equal(aprRecon.gstr3bTable4.netEligibleItc.total, 36000);
  assert.equal(aprRecon.gstr3bTable4.imsRejectedExcludedItc.total, 9000);
  assert.equal(aprRecon.gstr3bTable4.imsPendingHoldItc.total, 7200);
  assert.equal(aprRecon.gstr3bTable4.nextPeriodCarryForwardRecords.length, 1);
  assert.equal(aprRecon.gstr3bTable4.nextPeriodCarryForwardRecords[0].portalInvoiceNo, 'INV-P1');

  // May 2026 automatically carries forward April's PENDING invoice (INV-P1)
  const carriedMay = collectCarriedForwardPendingRecords(vf, '2026-05');
  assert.equal(carriedMay.length, 1);
  assert.equal(carriedMay[0].portalInvoiceNo, 'INV-P1');
  assert.equal(carriedMay[0].carriedForwardFromPeriod, '042026');

  const mayRecon = reconcileBooksWithGstr2b({
    companyId,
    companyGstin: '24AABCA1234F1Z5',
    fyKey: '2026_27',
    monthIso: '2026-05',
    vouchers: [],
    portalRecords: [],
    carriedForwardPendingRecords: carriedMay,
  });
  assert.equal(mayRecon.counts.carriedForwardPending, 1);

  // IMS Action JSON export encodes A / R / P accurately
  const imsJson = buildImsActionPortalJson(aprRecon);
  assert.equal(imsJson.filename, 'IMS_24AABCA1234F1Z5_042026.json');
  assert.equal(imsJson.actionedCount, 4);
  const imsData = (imsJson.payload.imsdata as { b2b: Array<{ inum: string; action: string }> }).b2b;
  assert.equal(imsData.find((x) => x.inum === 'INV-A1')?.action, 'A');
  assert.equal(imsData.find((x) => x.inum === 'INV-R1')?.action, 'R');
  assert.equal(imsData.find((x) => x.inum === 'INV-P1')?.action, 'P');

  // Rule 91 CSV formula-injection neutralization on export
  const csv = buildSupplierFollowUpCsv(aprRecon, true);
  assert.ok(!csv.includes('\n='));
  assert.ok(csv.includes('Evil Supplier'));

  // Alt+G Go-To & legacy bridge routing verification
  assert.ok(DEFAULT_ANKE_GOTO_ITEMS.some((it) => it.id === 'gstr-2b-ims' && it.route === 'gstr-2b-ims'));
  assert.equal(resolveMenuActionToBridgeRoute('gstr-2b-ims'), 'gstr-2b-ims');
  assert.equal(resolveMenuActionToBridgeRoute('gstr2b'), 'gstr-2b-ims');
  assert.equal(resolveMenuActionToBridgeRoute('ims-reconciliation'), 'gstr-2b-ims');
  vault.cancelPendingTimers();
});
