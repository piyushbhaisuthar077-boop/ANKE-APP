import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import module from 'node:module';

// Register minimal no-op CSS loader so Node unit tests can import modules referencing anke-ui-kit.ts
if (typeof module.registerHooks === 'function') {
  module.registerHooks({
    load(url, context, nextLoad) {
      if (url.endsWith('.css')) {
        return { format: 'module', source: 'export default {};', shortCircuit: true };
      }
      return nextLoad(url, context);
    },
  });
}

const { AnkeVaultEngine, ANKE_BINARY_MAGIC } = await import('../core/anke-vault-engine.ts');
const {
  INDIAN_GST_STATES,
  computeFinancialYearRange,
  computeGstinChecksumChar,
  deactivateCompanyWithSnapshot,
  generateNextCompanyId,
  listCompanyDirectory,
  persistCompanyProfile,
  renderCompanyFormHtml,
  renderF3CompanySwitcherHtml,
  validateGstinChecksum,
  verifyCompanyPasscode,
} = await import('./company-manager.ts');

describe('Anke Cloud OS — Multi-Company Manager, F3 Switcher & Snapshot Guard (Rules 11, 12, 34, 36, 67, 73, 100)', () => {
  it('validates 15-character GSTIN Mod-36 checksums, state codes, PAN extraction, and Financial Year auto-range', () => {
    assert.ok(INDIAN_GST_STATES.length >= 37);

    // Construct a mathematically valid Gujarat (24) GSTIN using the official Mod-36 checksum
    const first14 = '24AABCM1234F1Z';
    const checkChar = computeGstinChecksumChar(first14);
    assert.ok(checkChar && /^[0-9A-Z]$/.test(checkChar));
    const validGstin = `${first14}${checkChar}`;

    const ok = validateGstinChecksum(validGstin);
    assert.equal(ok.valid, true);
    assert.equal(ok.stateCode, '24');
    assert.equal(ok.stateName, 'Gujarat');
    assert.equal(ok.pan, 'AABCM1234F');

    // Altering last character must fail Mod-36 checksum
    const wrongCheck = checkChar === 'A' ? 'B' : 'A';
    const bad = validateGstinChecksum(`${first14}${wrongCheck}`);
    assert.equal(bad.valid, false);
    assert.ok(bad.error?.includes('checksum'));

    // Financial Year auto-computation (01-04-YYYY -> 31-03-YYYY+1)
    const fy = computeFinancialYearRange('01-04-2026');
    assert.equal(fy.fyStartIso, '2026-04-01');
    assert.equal(fy.fyEndIso, '2027-03-31');
    assert.equal(fy.fyStartDisplay, '01-04-2026');
    assert.equal(fy.fyEndDisplay, '31-03-2027');
    assert.equal(fy.fyLabel, 'FY 2026-27');
    assert.equal(fy.fyKey, '2026_27');

    // Sequential CMP_XXXXX company ID generation ignoring CMP_DEMO and CMP_INDEX
    assert.equal(generateNextCompanyId([]), 'CMP_10001');
    assert.equal(generateNextCompanyId(['CMP_DEMO', 'CMP_INDEX', 'CMP_10001']), 'CMP_10002');
    assert.equal(generateNextCompanyId(['CMP_10001', 'CMP_10005']), 'CMP_10006');
  });

  it('creates and alters encrypted CMP_XXXXX/company.anke vaults with salted SHA-256 passcodes and lists companies in F3 directory', async () => {
    const vault = new AnkeVaultEngine();
    const validGstin = `27AABCP5678K1Z${computeGstinChecksumChar('27AABCP5678K1Z')}`;

    const created1 = await persistCompanyProfile(
      {
        name: 'Horizon Precision Works Pvt Ltd',
        mailingName: 'Horizon Precision Works',
        address: 'Plot 44, MIDC Industrial Estate, Pune',
        stateCode: '27',
        stateName: 'Maharashtra',
        pinCode: '411026',
        mobile: '+91 9820012345',
        email: 'finance@horizonprecision.in',
        gstin: validGstin,
        pan: 'AABCP5678K',
        fyStart: '2026-04-01',
        passcode: '7391',
      },
      { vault, skipCloudSync: true }
    );

    assert.equal(created1.companyId, 'CMP_10001');
    assert.equal(created1.companyFile.fyEnd, '2027-03-31');
    assert.equal(created1.companyFile.stateCode, '27');
    assert.equal(await verifyCompanyPasscode(created1.companyFile, '7391'), true);
    assert.equal(await verifyCompanyPasscode(created1.companyFile, '0000'), false);
    // Raw passcode must never be stored in plaintext on companyFile
    assert.equal('passcode' in created1.companyFile, false);

    // Second company receives CMP_10002 cleanly
    const created2 = await persistCompanyProfile(
      {
        name: 'Surya Textile Exports LLP',
        mailingName: 'Surya Textile Exports LLP',
        address: 'Ring Road, Surat',
        stateCode: '24',
        stateName: 'Gujarat',
        pinCode: '395002',
        mobile: '+91 9825099887',
        email: 'accounts@suryatextiles.in',
        gstin: '',
        pan: 'AAAFS4421R',
        fyStart: '2026-04-01',
        passcode: '8824',
      },
      { vault, skipCloudSync: true }
    );
    assert.equal(created2.companyId, 'CMP_10002');

    // Alter CMP_10001 without rotating passcode -> retains original passcode hash
    const altered1 = await persistCompanyProfile(
      {
        companyId: 'CMP_10001',
        name: 'Horizon Precision Works (India) Pvt Ltd',
        mailingName: 'Horizon Precision Works',
        address: 'Plot 44, MIDC Industrial Estate, Pune',
        stateCode: '27',
        stateName: 'Maharashtra',
        pinCode: '411026',
        mobile: '+91 9820012345',
        email: 'finance@horizonprecision.in',
        gstin: validGstin,
        pan: 'AABCP5678K',
        fyStart: '2026-04-01',
        passcode: '',
      },
      { vault, skipCloudSync: true, isAlteration: true }
    );
    assert.equal(altered1.companyId, 'CMP_10001');
    assert.equal(altered1.entry.name, 'Horizon Precision Works (India) Pvt Ltd');
    assert.equal(await verifyCompanyPasscode(altered1.companyFile, '7391'), true);

    // List directory including Demo Sandbox
    const directory = await listCompanyDirectory({ vault, includeDemoSandbox: true });
    assert.equal(directory.length, 3);
    assert.equal(directory[0].companyId, 'CMP_10001');
    assert.equal(directory[1].companyId, 'CMP_10002');
    assert.equal(directory[2].companyId, 'CMP_DEMO');
    assert.equal(directory[2].syncBadge, 'Sandbox');

    // Render F3 Switcher HTML and Form HTML safely with XSS escaping
    const f3Html = renderF3CompanySwitcherHtml(directory, 0, '', 'CMP_10001');
    assert.ok(f3Html.includes('F3: Switch Company'));
    assert.ok(f3Html.includes('CMP_10001'));
    assert.ok(f3Html.includes('FY 2026-27'));
    assert.ok(f3Html.includes('Sandbox'));

    const formHtml = renderCompanyFormHtml(
      {
        name: 'Test <script>alert(1)</script>',
        mailingName: 'Test',
        address: '',
        stateCode: '24',
        stateName: 'Gujarat',
        pinCode: '',
        mobile: '',
        email: '',
        gstin: '',
        pan: '',
        fyStart: '2026-04-01',
        passcode: '',
      },
      { previewCompanyId: 'CMP_10003' }
    );
    assert.ok(formHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(!formHtml.includes('<script>alert(1)</script>'));
    assert.ok(formHtml.includes('Anke_Cloud_OS_Vault/CMP_10003/company.anke'));
  });

  it('enforces passcode verification and automatic encrypted .anke snapshot export before archiving or removing a company', async () => {
    const vault = new AnkeVaultEngine();

    const created = await persistCompanyProfile(
      {
        name: 'Kaveri Agro Mills',
        mailingName: 'Kaveri Agro Mills',
        address: 'GIDC Phase 2, Rajkot',
        stateCode: '24',
        stateName: 'Gujarat',
        pinCode: '360003',
        mobile: '9825011223',
        email: 'ops@kaveriagro.in',
        gstin: '',
        pan: 'AABFK7788M',
        fyStart: '2026-04-01',
        passcode: '5519',
      },
      { vault, skipCloudSync: true }
    );

    // Wrong passcode MUST throw and leave vault untouched
    await assert.rejects(
      () =>
        deactivateCompanyWithSnapshot(created.companyId, '9999', {
          vault,
          mode: 'remove',
          skipCloudSync: true,
          triggerDownload: false,
        }),
      /Invalid company passcode/
    );
    const stillPresent = await vault.loadVaultPartition(created.companyId, 'company');
    assert.ok(stillPresent);

    // Valid passcode in archive mode generates valid ANKE01 encrypted snapshot and hides company from active directory
    const archived = await deactivateCompanyWithSnapshot(created.companyId, '5519', {
      vault,
      mode: 'archive',
      skipCloudSync: true,
      triggerDownload: false,
    });
    assert.equal(archived.mode, 'archive');
    assert.ok(archived.snapshotFileName.startsWith('CMP_10001_snapshot_'));
    assert.ok(archived.snapshotFileName.endsWith('.anke'));
    const snapBytes = new Uint8Array(await archived.snapshotBlob.arrayBuffer());
    const magic = new TextDecoder().decode(snapBytes.slice(0, 6));
    assert.equal(magic, ANKE_BINARY_MAGIC);

    const activeDir = await listCompanyDirectory({ vault, includeDemoSandbox: false });
    assert.equal(activeDir.length, 0);
    const allDir = await listCompanyDirectory({
      vault,
      includeDemoSandbox: false,
      includeArchived: true,
    });
    assert.equal(allDir.length, 1);
    assert.equal(allDir[0].syncBadge, 'Archived');

    // Valid passcode in remove mode exports snapshot AND clears local vault folder cleanly
    const removed = await deactivateCompanyWithSnapshot(created.companyId, '5519', {
      vault,
      mode: 'remove',
      skipCloudSync: true,
      triggerDownload: false,
    });
    assert.equal(removed.mode, 'remove');
    assert.ok(removed.removedFilesCount >= 1);
    const afterRemove = await vault.loadVaultPartition(created.companyId, 'company');
    assert.equal(afterRemove, null);

    // Snapshot remains restorable via importFullCompanyVault!
    const restored = await vault.importFullCompanyVault(removed.snapshotBlob, undefined, created.companyId);
    assert.equal(restored.companyId, created.companyId);
    assert.ok(restored.restoredFiles.includes('company.anke'));
    vault.cancelPendingTimers();
  });
});
