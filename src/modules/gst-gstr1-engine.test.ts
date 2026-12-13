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

const gstr1 = await import('./gst-gstr1-engine');
const cm = await import('./company-manager');
const bridge = await import('../core/legacy-bridge');
const uiKit = await import('../ui/anke-ui-kit');

function makeValidGstin(first14: string): string {
  const chk = cm.computeGstinChecksumChar(first14);
  return `${first14}${chk}`;
}

const COMPANY_GSTIN = makeValidGstin('24AABCA1234F1Z'); // Gujarat (24)
const B2B_GJ_GSTIN = makeValidGstin('24AABCB2222G1Z'); // Gujarat (24)
const B2B_MH_GSTIN = makeValidGstin('27AABCM3333H1Z'); // Maharashtra (27)
const SEZ_GJ_GSTIN = makeValidGstin('24AABCS4444J1Z'); // SEZ Gujarat

test('computeGstr1ReturnSummary accurately classifies Tables 4A, 4B, 4C, 5, 6A, 7, 8, 9B, 12, and 13 with 0.01 precision', () => {
  const vouchers = [
    // 1. Table 4A: B2B Regular (Intra-state GJ -> GJ, 18%)
    {
      id: 'v-b2b-reg',
      voucherNo: 'INV/26-27/0001',
      voucherType: 'F8_SALES',
      type: 'SALES',
      date: '2026-04-05',
      status: 'active',
      approvalStatus: 'APPROVED',
      partyLedgerId: 'p-1',
      partyLedgerName: 'Apex Engineering Pvt Ltd',
      partyGstin: B2B_GJ_GSTIN,
      placeOfSupplyCode: '24',
      isReverseCharge: false,
      totalAmount: 11800.12,
      lines: [
        {
          description: 'Precision Valves',
          hsnSac: '848180',
          unit: 'NOS',
          qty: 10,
          gstRate: 18,
          taxableValue: 10000.10,
          cgstAmount: 900.01,
          sgstAmount: 900.01,
          igstAmount: 0,
          lineTotal: 11800.12,
        },
      ],
    },
    // 2. Table 4B: B2B Reverse Charge (Inter-state GJ -> MH, 5%)
    {
      id: 'v-b2b-rcm',
      voucherNo: 'INV/26-27/0002',
      voucherType: 'F8_SALES',
      type: 'SALES',
      date: '2026-04-06',
      status: 'active',
      approvalStatus: 'APPROVED',
      partyLedgerId: 'p-2',
      partyLedgerName: 'Metro Logistics LLP',
      partyGstin: B2B_MH_GSTIN,
      placeOfSupplyCode: '27',
      isReverseCharge: true,
      totalAmount: 21000,
      lines: [
        {
          description: 'GTA Transport Service',
          hsnSac: '996511',
          unit: 'NOS',
          qty: 1,
          gstRate: 5,
          taxableValue: 20000,
          cgstAmount: 0,
          sgstAmount: 0,
          igstAmount: 1000,
          lineTotal: 21000,
        },
      ],
    },
    // 3. Table 4C: B2B SEZ With Payment (SEWP, IGST 18%)
    {
      id: 'v-b2b-sez',
      voucherNo: 'INV/26-27/0003',
      voucherType: 'F8_SALES',
      type: 'SALES',
      date: '2026-04-08',
      status: 'active',
      approvalStatus: 'APPROVED',
      partyLedgerId: 'p-3',
      partyLedgerName: 'Kandla SEZ Exports Unit',
      partyGstin: SEZ_GJ_GSTIN,
      placeOfSupplyCode: '24',
      isSez: true,
      sezType: 'SEWP',
      totalAmount: 59000,
      lines: [
        {
          description: 'Industrial Motors',
          hsnSac: '8501',
          unit: 'NOS',
          qty: 5,
          gstRate: 18,
          taxableValue: 50000,
          igstAmount: 9000,
          cgstAmount: 0,
          sgstAmount: 0,
          lineTotal: 59000,
        },
      ],
    },
    // 4. Table 5: B2C Large (Unregistered Inter-State > ₹1,00,000)
    {
      id: 'v-b2cl',
      voucherNo: 'INV/26-27/0004',
      voucherType: 'F8_SALES',
      type: 'SALES',
      date: '2026-04-10',
      status: 'active',
      approvalStatus: 'APPROVED',
      partyLedgerId: 'p-4',
      partyLedgerName: 'Walk-in Buyer Pune',
      partyGstin: '',
      placeOfSupplyCode: '27',
      totalAmount: 141600,
      lines: [
        {
          description: 'CNC Spindle Assembly',
          hsnSac: '8466',
          unit: 'PCS',
          qty: 2,
          gstRate: 18,
          taxableValue: 120000,
          igstAmount: 21600,
          cgstAmount: 0,
          sgstAmount: 0,
          lineTotal: 141600,
        },
      ],
    },
    // 5. Table 6A: Export (WPAY with Shipping Bill & Port Code)
    {
      id: 'v-exp',
      voucherNo: 'INV/26-27/0005',
      voucherType: 'F8_SALES',
      type: 'SALES',
      date: '2026-04-12',
      status: 'active',
      approvalStatus: 'APPROVED',
      partyLedgerId: 'p-5',
      partyLedgerName: 'Nordic Trading GmbH',
      partyGstin: '',
      placeOfSupplyCode: '96',
      isExport: true,
      exportType: 'WPAY',
      shippingBillNo: 'SB998877',
      shippingBillDate: '2026-04-13',
      portCode: 'INMUN1',
      totalAmount: 118000,
      lines: [
        {
          description: 'Precision Valves',
          hsnSac: '848180',
          unit: 'NOS',
          qty: 100,
          gstRate: 18,
          taxableValue: 100000,
          igstAmount: 18000,
          cgstAmount: 0,
          sgstAmount: 0,
          lineTotal: 118000,
        },
      ],
    },
    // 6. Table 7: B2CS (Unregistered Intra-State & Inter-State <= ₹1,00,000)
    {
      id: 'v-b2cs-intra-1',
      voucherNo: 'INV/26-27/0006',
      voucherType: 'F8_SALES',
      type: 'SALES',
      date: '2026-04-14',
      status: 'active',
      approvalStatus: 'APPROVED',
      partyLedgerName: 'Retail Counter 1',
      partyGstin: '',
      placeOfSupplyCode: '24',
      totalAmount: 5900,
      lines: [
        {
          description: 'Precision Valves',
          hsnSac: '848180',
          unit: 'NOS',
          qty: 5,
          gstRate: 18,
          taxableValue: 5000,
          cgstAmount: 450,
          sgstAmount: 450,
          igstAmount: 0,
          lineTotal: 5900,
        },
      ],
    },
    {
      id: 'v-b2cs-inter-small',
      voucherNo: 'INV/26-27/0007',
      voucherType: 'F8_SALES',
      type: 'SALES',
      date: '2026-04-15',
      status: 'active',
      approvalStatus: 'APPROVED',
      partyLedgerName: 'Retail Buyer Rajasthan',
      partyGstin: '',
      placeOfSupplyCode: '08',
      totalAmount: 47200,
      lines: [
        {
          description: 'Precision Valves',
          hsnSac: '848180',
          unit: 'NOS',
          qty: 40,
          gstRate: 18,
          taxableValue: 40000,
          igstAmount: 7200,
          cgstAmount: 0,
          sgstAmount: 0,
          lineTotal: 47200,
        },
      ],
    },
    // 7. Table 8: Nil Rated / Exempted Intra-State Unregistered
    {
      id: 'v-nil',
      voucherNo: 'INV/26-27/0008',
      voucherType: 'F8_SALES',
      type: 'SALES',
      date: '2026-04-16',
      status: 'active',
      approvalStatus: 'APPROVED',
      partyLedgerName: 'Local Agro Buyer',
      partyGstin: '',
      placeOfSupplyCode: '24',
      totalAmount: 15000,
      lines: [
        {
          description: 'Exempt Agricultural Seeds',
          hsnSac: '1209',
          unit: 'KG',
          qty: 50,
          gstRate: 0,
          enableGst: false,
          supplyCategory: 'EXEMPT',
          taxableValue: 15000,
          cgstAmount: 0,
          sgstAmount: 0,
          igstAmount: 0,
          lineTotal: 15000,
        },
      ],
    },
    // 8. Cancelled Sales Invoice (Excluded from Tables 4–12, counted in Table 13 Cancelled!)
    {
      id: 'v-cancelled',
      voucherNo: 'INV/26-27/0009',
      voucherType: 'F8_SALES',
      type: 'SALES',
      date: '2026-04-17',
      status: 'cancelled',
      cancelled: true,
      partyLedgerName: 'Cancelled Customer',
      partyGstin: B2B_GJ_GSTIN,
      placeOfSupplyCode: '24',
      totalAmount: 99999,
      lines: [
        {
          description: 'Cancelled Item',
          hsnSac: '848180',
          unit: 'NOS',
          qty: 1,
          gstRate: 18,
          taxableValue: 84744.92,
          cgstAmount: 7627.04,
          sgstAmount: 7627.04,
        },
      ],
    },
    // 9. Excluded Draft / Pending Approval / Optional vouchers
    {
      id: 'v-pending',
      voucherNo: 'INV/26-27/0010',
      voucherType: 'F8_SALES',
      date: '2026-04-18',
      status: 'active',
      approvalStatus: 'PENDING_APPROVAL',
      partyLedgerName: 'Pending Customer',
      partyGstin: B2B_GJ_GSTIN,
      placeOfSupplyCode: '24',
      totalAmount: 11800,
      lines: [{ description: 'Item', hsnSac: '848180', qty: 1, gstRate: 18, taxableValue: 10000, cgstAmount: 900, sgstAmount: 900 }],
    },
    {
      id: 'v-optional',
      voucherNo: 'INV/26-27/0011',
      voucherType: 'F8_SALES',
      date: '2026-04-18',
      status: 'optional',
      voucherStatusTag: 'OPTIONAL',
      partyLedgerName: 'Optional Proforma',
      partyGstin: B2B_GJ_GSTIN,
      placeOfSupplyCode: '24',
      totalAmount: 5900,
      lines: [{ description: 'Item', hsnSac: '848180', qty: 1, gstRate: 18, taxableValue: 5000, cgstAmount: 450, sgstAmount: 450 }],
    },
    // 10. Table 9B CDNR: Registered Credit Note linked with original invoice
    {
      id: 'v-cdnr',
      voucherNo: 'CN/26-27/0001',
      voucherType: 'CREDIT_NOTE',
      type: 'CREDIT_NOTE',
      date: '2026-04-20',
      status: 'active',
      approvalStatus: 'APPROVED',
      partyLedgerName: 'Apex Engineering Pvt Ltd',
      partyGstin: B2B_GJ_GSTIN,
      placeOfSupplyCode: '24',
      originalInvoiceNo: 'INV/26-27/0001',
      originalInvoiceDate: '2026-04-05',
      reasonCode: '01-Sales/Purchase Return',
      totalAmount: 2360,
      lines: [
        {
          description: 'Precision Valves',
          hsnSac: '848180',
          unit: 'NOS',
          qty: 2,
          gstRate: 18,
          taxableValue: 2000,
          cgstAmount: 180,
          sgstAmount: 180,
          igstAmount: 0,
          lineTotal: 2360,
        },
      ],
    },
    // 11. Table 9B CDNUR: Unregistered Credit Note linked with B2CL invoice
    {
      id: 'v-cdnur',
      voucherNo: 'CN/26-27/0002',
      voucherType: 'CREDIT_NOTE',
      type: 'CREDIT_NOTE',
      date: '2026-04-21',
      status: 'active',
      approvalStatus: 'APPROVED',
      partyLedgerName: 'Walk-in Buyer Pune',
      partyGstin: '',
      placeOfSupplyCode: '27',
      originalInvoiceNo: 'INV/26-27/0004',
      originalInvoiceDate: '2026-04-10',
      totalAmount: 11800,
      lines: [
        {
          description: 'CNC Spindle Assembly',
          hsnSac: '8466',
          unit: 'PCS',
          qty: 1,
          gstRate: 18,
          taxableValue: 10000,
          igstAmount: 1800,
          cgstAmount: 0,
          sgstAmount: 0,
          lineTotal: 11800,
        },
      ],
    },
    // 12. Purchase Return Debit Note (Inward ITC reversal — MUST be excluded from GSTR-1!)
    {
      id: 'v-purchase-dn',
      voucherNo: 'DN/26-27/0001',
      voucherType: 'DEBIT_NOTE',
      type: 'DEBIT_NOTE',
      date: '2026-04-22',
      status: 'active',
      approvalStatus: 'APPROVED',
      partyLedgerName: 'Steel Supplier Corp',
      partyGstin: B2B_MH_GSTIN,
      placeOfSupplyCode: '27',
      itcReversalTag: 'ITC Reversal — Purchase Return',
      gstr3bTable: '4(B)(2)',
      originalInvoiceNo: 'SUP/99',
      originalInvoiceDate: '2026-04-02',
      totalAmount: 5900,
      lines: [{ description: 'Steel Rod', hsnSac: '7214', qty: 10, gstRate: 18, taxableValue: 5000, igstAmount: 900 }],
    },
  ];

  const summary = gstr1.computeGstr1ReturnSummary({
    companyId: 'CMP_10001',
    companyName: 'Anke Precision Works Pvt Ltd',
    companyGstin: COMPANY_GSTIN,
    companyStateCode: '24',
    vouchers,
    fyKey: '2026_27',
    periodMode: 'MONTHLY',
    monthIso: '2026-04',
    enforceGstinChecksum: true,
  });

  // Verify zero validation errors on clean dataset
  assert.equal(summary.validation.errorCount, 0);
  assert.equal(summary.validation.isReadyForPortalExport, true);
  assert.equal(summary.totals.excludedDraftCount, 2); // pending + optional
  assert.equal(summary.totals.cancelledVoucherCount, 1);

  // Table 4A, 4B, 4C
  assert.equal(summary.b2bRegular.length, 1);
  assert.equal(summary.b2bRegular[0].taxableValue, 10000.1);
  assert.equal(summary.b2bRcm.length, 1);
  assert.equal(summary.b2bSez.length, 1);
  assert.equal(summary.b2bSez[0].sezPaymentType, 'SEWP');

  // Table 5 B2CL
  assert.equal(summary.b2clVouchers.length, 1);
  assert.equal(summary.b2clGrouped.length, 1);
  assert.equal(summary.b2clGrouped[0].placeOfSupplyCode, '27');
  assert.equal(summary.b2clGrouped[0].igst, 21600);

  // Table 6A Exports
  assert.equal(summary.exportsVouchers.length, 1);
  assert.equal(summary.exportsVouchers[0].exportType, 'WPAY');
  assert.equal(summary.exportsVouchers[0].portCode, 'INMUN1');

  // Table 7 B2CS
  assert.equal(summary.b2csVouchers.length, 2);
  assert.equal(summary.b2csConsolidated.length, 2);
  const intraB2cs = summary.b2csConsolidated.find((r) => r.supplyType === 'INTRA');
  const interB2cs = summary.b2csConsolidated.find((r) => r.supplyType === 'INTER');
  assert.equal(intraB2cs?.taxableValue, 5000);
  assert.equal(interB2cs?.taxableValue, 40000);

  // Table 8 Nil/Exempt
  const intraB2cNil = summary.nilExemptBuckets.find((b) => b.portalCode === 'INTRAB2C');
  assert.equal(intraB2cNil?.exemptedAmount, 15000);

  // Table 9B CDNR & CDNUR (Purchase DN excluded)
  assert.equal(summary.cdnrVouchers.length, 1);
  assert.equal(summary.cdnurVouchers.length, 1);

  // Table 12 HSN Summary (848180 net qty: 10 + 100 + 5 + 40 - 2 = 153 NOS)
  const hsn848180 = summary.hsnSummary.find((h) => h.hsnCode === '848180');
  assert.ok(hsn848180);
  assert.equal(hsn848180.uqc, 'NOS-NUMBERS');
  assert.equal(hsn848180.totalQty, 153);
  assert.equal(hsn848180.taxableValue, 153000.1);
  assert.equal(hsn848180.isValidHsnLength, true);

  // Table 13 Documents Issued (INV/26-27/0001..0009: 9 total, 1 cancelled, 8 net issued)
  const invDoc = summary.documentsIssued.find((d) => d.docNum === 1);
  assert.ok(invDoc);
  assert.equal(invDoc.fromSerial, 'INV/26-27/0001');
  assert.equal(invDoc.toSerial, 'INV/26-27/0009');
  assert.equal(invDoc.totalNumber, 9);
  assert.equal(invDoc.cancelledCount, 1);
  assert.equal(invDoc.netIssued, 8);

  // Export Portal JSON
  const jsonExport = gstr1.buildGstr1PortalJson(summary);
  assert.equal(jsonExport.allowed, true);
  assert.equal(jsonExport.filename, `GSTR1_${COMPANY_GSTIN}_042026.json`);
  assert.ok(jsonExport.payload);
  assert.equal(jsonExport.payload.fp, '042026');
  assert.equal(jsonExport.payload.b2b?.length, 3);
  assert.equal(jsonExport.payload.b2cl?.length, 1);
  assert.equal(jsonExport.payload.b2cs?.length, 2);
  assert.equal(jsonExport.payload.exp?.length, 1);
  assert.equal(jsonExport.payload.cdnr?.length, 1);
  assert.equal(jsonExport.payload.cdnur?.length, 1);
  assert.equal(jsonExport.payload.hsn?.data.length, summary.hsnSummary.length);
  assert.equal(jsonExport.payload.doc_issue?.doc_det.length, 2);
});

test('validateGstr1Vouchers detects malformed GSTIN, missing POS, tax-type mismatch, invalid HSN & unlinked Credit Notes and blocks JSON export until acknowledged', () => {
  const flawedVouchers = [
    // Flaw 1: Malformed GSTIN + Missing HSN
    {
      id: 'err-1',
      voucherNo: 'INV/01',
      voucherType: 'F8_SALES',
      date: '2026-05-02',
      status: 'active',
      partyLedgerName: 'Bad GSTIN Co',
      partyGstin: '24BADGSTIN123',
      placeOfSupplyCode: '24',
      totalAmount: 1180,
      lines: [{ description: 'Spares', hsnSac: '', qty: 1, gstRate: 18, taxableValue: 1000, cgstAmount: 90, sgstAmount: 90 }],
    },
    // Flaw 2: Missing POS + Invalid 3-digit HSN
    {
      id: 'err-2',
      voucherNo: 'INV/02',
      voucherType: 'F8_SALES',
      date: '2026-05-03',
      status: 'active',
      partyLedgerName: 'No POS Customer',
      partyGstin: '',
      placeOfSupplyCode: '',
      totalAmount: 5900,
      lines: [{ description: 'Item X', hsnSac: '845', qty: 1, gstRate: 18, taxableValue: 5000, cgstAmount: 450, sgstAmount: 450 }],
    },
    // Flaw 3: Tax-type mismatch (CGST+SGST charged on Inter-State 24 -> 27)
    {
      id: 'err-3',
      voucherNo: 'INV/03',
      voucherType: 'F8_SALES',
      date: '2026-05-04',
      status: 'active',
      partyLedgerName: 'Interstate Wrong Tax Buyer',
      partyGstin: B2B_MH_GSTIN,
      placeOfSupplyCode: '27',
      totalAmount: 11800,
      lines: [{ description: 'Machine', hsnSac: '8479', qty: 1, gstRate: 18, taxableValue: 10000, cgstAmount: 900, sgstAmount: 900 }],
    },
    // Flaw 4: Tax-type mismatch (IGST charged on Intra-State 24 -> 24)
    {
      id: 'err-4',
      voucherNo: 'INV/04',
      voucherType: 'F8_SALES',
      date: '2026-05-05',
      status: 'active',
      partyLedgerName: 'Intrastate Wrong Tax Buyer',
      partyGstin: B2B_GJ_GSTIN,
      placeOfSupplyCode: '24',
      totalAmount: 11800,
      lines: [{ description: 'Machine', hsnSac: '8479', qty: 1, gstRate: 18, taxableValue: 10000, igstAmount: 1800 }],
    },
    // Flaw 5: Credit Note missing Original Invoice No. & Date
    {
      id: 'err-5',
      voucherNo: 'CN/01',
      voucherType: 'CREDIT_NOTE',
      date: '2026-05-06',
      status: 'active',
      partyLedgerName: 'Apex Engineering Pvt Ltd',
      partyGstin: B2B_GJ_GSTIN,
      placeOfSupplyCode: '24',
      originalInvoiceNo: '',
      originalInvoiceDate: '',
      totalAmount: 1180,
      lines: [{ description: 'Return', hsnSac: '8479', qty: 1, gstRate: 18, taxableValue: 1000, cgstAmount: 90, sgstAmount: 90 }],
    },
  ];

  const summary = gstr1.computeGstr1ReturnSummary({
    companyId: 'CMP_10001',
    companyName: 'Anke Test Co',
    companyGstin: COMPANY_GSTIN,
    companyStateCode: '24',
    vouchers: flawedVouchers,
    fyKey: '2026_27',
    periodMode: 'QRMP_QUARTERLY',
    quarter: 'Q1',
  });

  // QRMP Q1 period ends June -> fp = 062026
  assert.equal(summary.filingPeriodMmYyyy, '062026');
  assert.equal(summary.uncertainVouchers.length, 5);
  assert.equal(summary.validation.isReadyForPortalExport, false);

  const codes = new Set(summary.validation.issues.map((i) => i.code));
  assert.ok(codes.has('INVALID_GSTIN'));
  assert.ok(codes.has('MISSING_HSN_SAC'));
  assert.ok(codes.has('MISSING_POS'));
  assert.ok(codes.has('INVALID_HSN_LENGTH'));
  assert.ok(codes.has('TAX_TYPE_MISMATCH'));
  assert.ok(codes.has('CDN_MISSING_ORIGINAL_REF'));

  // Malformed GSTIN voucher must NOT pollute B2B table
  assert.equal(summary.b2bRegular.some((v) => v.voucherId === 'err-1'), false);

  // Portal JSON export is strictly blocked until explicitly acknowledged
  const blocked = gstr1.buildGstr1PortalJson(summary);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.blockedByErrors, true);
  assert.equal(blocked.payload, null);

  const acknowledged = gstr1.buildGstr1PortalJson(summary, { allowWithUnresolvedErrors: true });
  assert.equal(acknowledged.allowed, true);
  assert.equal(acknowledged.filename, `GSTR1_${COMPANY_GSTIN}_062026.json`);
});

test('Sanitized CSV export neutralizes Rule 91 formula-injection prefixes and Alt+G Go-To routes cleanly to gstr-1', () => {
  assert.equal(gstr1.sanitizeGstr1CsvCell('=CMD()'), "'=CMD()");
  assert.equal(gstr1.sanitizeGstr1CsvCell('+SUM(A1)'), "'+SUM(A1)");
  assert.equal(gstr1.sanitizeGstr1CsvCell('-100+200'), "'-100+200");
  assert.equal(gstr1.sanitizeGstr1CsvCell('@HYPERLINK'), "'@HYPERLINK");

  const summary = gstr1.computeGstr1ReturnSummary({
    companyId: 'CMP_10001',
    companyName: '=Malicious Corp',
    companyGstin: COMPANY_GSTIN,
    companyStateCode: '24',
    vouchers: [],
    fyKey: '2026_27',
    periodMode: 'MONTHLY',
    monthIso: '2026-04',
  });
  const csv = gstr1.buildGstr1SanitizedCsv(summary);
  assert.ok(csv.includes("'=Malicious Corp"), 'CSV must neutralize leading = in company/party fields');

  // Verify Alt+G Go-To & Legacy Bridge wiring
  const goToItem = uiKit.DEFAULT_ANKE_GOTO_ITEMS.find((item) => item.id === 'gstr-1');
  assert.ok(goToItem, 'GSTR-1 must be registered in DEFAULT_ANKE_GOTO_ITEMS');
  assert.equal(goToItem.category, 'Statutory');
  assert.equal(bridge.resolveMenuActionToBridgeRoute('gstr-1'), 'gstr-1');
  assert.equal(bridge.resolveMenuActionToBridgeRoute('gstr1'), 'gstr-1');
  assert.equal(bridge.resolveMagicRailContextForRoute('gstr-1').screenTitle, 'GSTR-1 Return');
});
