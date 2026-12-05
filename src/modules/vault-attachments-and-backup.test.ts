import test from 'node:test';
import assert from 'node:assert/strict';
import module from 'node:module';

// Stub CSS imports under Node tsx test runner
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

// In-memory localStorage polyfill for Node.js vault tests
const lsStore = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => (lsStore.has(key) ? lsStore.get(key)! : null),
    setItem: (key: string, val: string) => {
      lsStore.set(key, String(val));
    },
    removeItem: (key: string) => {
      lsStore.delete(key);
    },
    clear: () => lsStore.clear(),
    key: (i: number) => Array.from(lsStore.keys())[i] ?? null,
    get length() {
      return lsStore.size;
    },
  },
});

const vaultMod = await import('../core/anke-vault-engine');
const companyMod = await import('./company-manager');
const secMod = await import('./security-roles-and-lock');
const govMod = await import('./governance-maker-checker-and-editlog');
const attBkpMod = await import('./vault-attachments-and-backup');

const {
  AnkeVaultEngine,
  ANKE_VAULT_SCHEMA_VERSION,
  DEFAULT_COMPANY_FEATURES,
  createDefaultVoucherNumbering,
  isAnkeBinary,
} = vaultMod;
const { hashCompanyPasscode } = companyMod;
const { setActiveCompanyRole } = secMod;
const { loadTamperProofEditLog, verifyEditLogHashChain } = govMod;
const {
  ANKE_MAX_ATTACHMENT_BYTES,
  validateAttachmentFileInput,
  attachEncryptedVoucherDocument,
  listVoucherAttachments,
  decryptVoucherAttachment,
  deleteVoucherAttachment,
  renderVoucherAttachmentBadgeHtml,
  renderAttachmentViewerModalHtml,
  createVaultBackupSnapshot,
  ensureDailyBackupSnapshot,
  listVaultSnapshots,
  inspectEncryptedArchive,
  exportCompanyArchiveDownload,
  safeRestoreCompanyVault,
  renderBackupManagerShellHtml,
} = attBkpMod;

const PASS = 'AnkeVaultSecureKey#2026';

// Authentic minimal file headers for JPG, PNG, WEBP, and PDF
function makeFakeJpg(size = 256): Uint8Array {
  const b = new Uint8Array(size);
  b.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
  for (let i = 10; i < size - 2; i += 1) b[i] = (i * 17) & 0xff;
  b[size - 2] = 0xff;
  b[size - 1] = 0xd9;
  return b;
}

function makeFakePng(size = 256): Uint8Array {
  const b = new Uint8Array(size);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (let i = 8; i < size; i += 1) b[i] = (i * 31) & 0xff;
  return b;
}

function makeFakeWebp(size = 256): Uint8Array {
  const b = new Uint8Array(size);
  b.set([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);
  for (let i = 12; i < size; i += 1) b[i] = (i * 7) & 0xff;
  return b;
}

function makeFakePdf(): Uint8Array {
  const repeatedBody = 'Anke Cloud OS Supplier Tax Invoice Line Item '.repeat(12);
  return new TextEncoder().encode(`%PDF-1.7\n1 0 obj\n(${repeatedBody})\nendobj\n%%EOF`);
}

test('Encrypted Digital Bill Attachments: validates magic bytes & 5MB cap, encrypts to ATT_<voucherId>_<index>.anke, and decrypts losslessly', async () => {
  lsStore.clear();
  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_84001';
  setActiveCompanyRole(companyId, 'Owner');

  // Reject oversized file (> 5 MB)
  const oversized = new Uint8Array(ANKE_MAX_ATTACHMENT_BYTES + 1);
  oversized.set([0x25, 0x50, 0x44, 0x46, 0x2d]);
  const overCheck = validateAttachmentFileInput({
    fileName: 'huge_bill.pdf',
    mimeType: 'application/pdf',
    bytes: oversized,
  });
  assert.equal(overCheck.valid, false);
  assert.ok(overCheck.error?.includes('5 MB'));

  // Reject spoofed HTML masquerading as PDF
  const spoofed = new TextEncoder().encode('<html><script>alert(1)</script></html>');
  const spoofCheck = validateAttachmentFileInput({
    fileName: 'fake_invoice.pdf',
    mimeType: 'application/pdf',
    bytes: spoofed,
  });
  assert.equal(spoofCheck.valid, false);

  // Reject path traversal in vault subfolder helper
  await assert.rejects(async () => {
    await vault.saveEncryptedVaultFile(companyId, '../company.anke', new Uint8Array(64));
  });

  // Attach JPG, PNG, WEBP, and PDF bills to voucher VCH_PUR_901
  const jpgBytes = makeFakeJpg(320);
  const pdfBytes = makeFakePdf();
  const webpBytes = makeFakeWebp(200);
  const pngBytes = makeFakePng(240);

  const att1 = await attachEncryptedVoucherDocument(
    companyId,
    'VCH_PUR_901',
    { fileName: 'supplier_bill_01.jpg', mimeType: 'image/jpeg', bytes: jpgBytes, voucherType: 'F9' },
    { vault, passphraseOrCompanyKey: PASS, skipCloudSync: true, userName: 'Ananya' }
  );
  assert.equal(att1.success, true);
  assert.equal(att1.attachment?.relativePath, 'attachments/ATT_VCH_PUR_901_1.anke');
  assert.equal(
    att1.attachment?.drivePath,
    'Anke_Cloud_OS_Vault/CMP_84001/attachments/ATT_VCH_PUR_901_1.anke'
  );

  const att2 = await attachEncryptedVoucherDocument(
    companyId,
    'VCH_PUR_901',
    { fileName: 'eway_bill.pdf', mimeType: 'application/pdf', bytes: pdfBytes, voucherType: 'F9' },
    { vault, passphraseOrCompanyKey: PASS, skipCloudSync: true, userName: 'Ananya' }
  );
  assert.equal(att2.success, true);
  assert.equal(att2.attachment?.relativePath, 'attachments/ATT_VCH_PUR_901_2.anke');

  const att3 = await attachEncryptedVoucherDocument(
    companyId,
    'VCH_PUR_901',
    { fileName: 'lr_copy.webp', mimeType: 'image/webp', bytes: webpBytes, voucherType: 'F9' },
    { vault, passphraseOrCompanyKey: PASS, skipCloudSync: true }
  );
  assert.equal(att3.success, true);

  const att4 = await attachEncryptedVoucherDocument(
    companyId,
    'VCH_SAL_102',
    { fileName: 'signed_challan.png', mimeType: 'image/png', bytes: pngBytes, voucherType: 'F8' },
    { vault, passphraseOrCompanyKey: PASS, skipCloudSync: true }
  );
  assert.equal(att4.success, true);
  assert.equal(att4.attachment?.relativePath, 'attachments/ATT_VCH_SAL_102_1.anke');

  // Verify raw stored bytes are AES-256 ANKE01 binary with ZERO plain-text PDF/filename leak
  const rawStored = await vault.loadEncryptedVaultFile(
    companyId,
    'attachments/ATT_VCH_PUR_901_2.anke'
  );
  assert.ok(rawStored && isAnkeBinary(rawStored));
  const storedAscii = new TextDecoder().decode(rawStored);
  assert.ok(!storedAscii.includes('%PDF-1.7'));
  assert.ok(!storedAscii.includes('Supplier Tax Invoice'));

  // List attachments scoped to VCH_PUR_901
  const listed = await listVoucherAttachments(companyId, 'VCH_PUR_901', {
    vault,
    passphraseOrCompanyKey: PASS,
  });
  assert.equal(listed.length, 3);

  // Decrypt and verify exact bit-for-bit equality for both JPG and compressed PDF
  const decJpg = await decryptVoucherAttachment(companyId, att1.attachment!, {
    vault,
    passphraseOrCompanyKey: PASS,
  });
  assert.deepEqual(decJpg.bytes, jpgBytes);
  assert.equal(decJpg.meta.mimeType, 'image/jpeg');

  const decPdf = await decryptVoucherAttachment(companyId, att2.attachment!, {
    vault,
    passphraseOrCompanyKey: PASS,
  });
  assert.deepEqual(decPdf.bytes, pdfBytes);
  assert.equal(decPdf.meta.mimeType, 'application/pdf');

  // Unauthorized JuniorTrainee cannot delete attachment; Owner can
  const deniedDel = await deleteVoucherAttachment(companyId, att3.attachment!.attachmentId, {
    vault,
    passphraseOrCompanyKey: PASS,
    skipCloudSync: true,
    role: 'JuniorTrainee',
  });
  assert.equal(deniedDel, false);

  const okDel = await deleteVoucherAttachment(companyId, att3.attachment!.attachmentId, {
    vault,
    passphraseOrCompanyKey: PASS,
    skipCloudSync: true,
    role: 'Owner',
  });
  assert.equal(okDel, true);

  const afterDel = await listVoucherAttachments(companyId, 'VCH_PUR_901', {
    vault,
    passphraseOrCompanyKey: PASS,
  });
  assert.equal(afterDel.length, 2);

  // Tamper-proof edit_log.anke hash chain stays intact
  const logs = await loadTamperProofEditLog(companyId, { vault, passphraseOrCompanyKey: PASS });
  assert.equal(logs.length, 5);
  const chain = await verifyEditLogHashChain(companyId, logs);
  assert.equal(chain.valid, true);
});

test('Backup Snapshots & Passcode-Verified Safe Restore with automatic Pre-Restore Safety Snapshot', async () => {
  lsStore.clear();
  const vault = new AnkeVaultEngine();
  const companyId = 'CMP_36001';
  const fyKey = '2026_27';
  const passcode = '784512';
  const { hash: passcodeHash, salt: passcodeSalt } = await hashCompanyPasscode(passcode);

  setActiveCompanyRole(companyId, 'Owner');

  // Seed initial state (1 voucher)
  await vault.saveVaultPartition(
    companyId,
    'company',
    {
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId,
      name: 'Anke Precision Metals LLP',
      fyStart: '2026-04-01',
      fyEnd: '2027-03-31',
      lockDate: null,
      features: { ...DEFAULT_COMPANY_FEATURES },
      voucherNumbering: createDefaultVoucherNumbering(),
      passcodeHash,
      passcodeSalt,
      updatedAt: '2026-04-05T10:00:00.000Z',
    },
    { passphraseOrCompanyKey: PASS, skipCloudSync: true }
  );

  await vault.saveVaultPartition(
    companyId,
    'masters',
    {
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId,
      groups: [],
      ledgers: [{ id: 'LDG_1', name: 'Cash' }, { id: 'LDG_2', name: 'Sales' }],
      costCenters: [],
      taxSlabs: [],
      priceLists: [],
      updatedAt: '2026-04-05T10:00:00.000Z',
    },
    { passphraseOrCompanyKey: PASS, skipCloudSync: true }
  );

  await vault.saveVaultPartition(
    companyId,
    'vouchers',
    {
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId,
      fyKey,
      vouchers: [{ id: 'VCH_001', voucherNo: 'INV/0001', type: 'Sales', totalAmount: 25000 }],
      billReferences: [],
      updatedAt: '2026-04-05T10:00:00.000Z',
    },
    { fy: fyKey, passphraseOrCompanyKey: PASS, skipCloudSync: true }
  );

  // 1. Create daily encrypted backup snapshot (idempotent for same day)
  const day = new Date('2026-05-15T10:30:00.000Z');
  const daily1 = await ensureDailyBackupSnapshot(companyId, {
    vault,
    passphraseOrCompanyKey: PASS,
    skipCloudSync: true,
    nowDate: day,
  });
  const daily2 = await ensureDailyBackupSnapshot(companyId, {
    vault,
    passphraseOrCompanyKey: PASS,
    skipCloudSync: true,
    nowDate: day,
  });
  assert.equal(daily1.fileName, 'snapshots/backup_2026_05_15.anke');
  assert.equal(daily1.snapshotId, daily2.snapshotId);
  assert.equal(daily1.voucherCount, 1);
  assert.equal(daily1.ledgerCount, 2);

  // Export encrypted archive of State #1 (1 voucher)
  const exported = await exportCompanyArchiveDownload(companyId, {
    vault,
    passphraseOrCompanyKey: PASS,
    skipCloudSync: true,
    role: 'Owner',
  });
  assert.ok(exported.fileName.endsWith('.anke'));
  const archiveState1Bytes = new Uint8Array(await exported.blob.arrayBuffer());
  assert.equal(isAnkeBinary(archiveState1Bytes), true);

  // Inspect encrypted archive without mutating live state
  const inspected = await inspectEncryptedArchive(archiveState1Bytes, PASS);
  assert.equal(inspected.companyName, 'Anke Precision Metals LLP');
  assert.equal(inspected.voucherCount, 1);
  assert.equal(inspected.ledgerCount, 2);

  // JuniorTrainee is blocked from exporting or creating manual snapshots
  await assert.rejects(async () => {
    await createVaultBackupSnapshot(companyId, {
      vault,
      passphraseOrCompanyKey: PASS,
      skipCloudSync: true,
      role: 'JuniorTrainee',
    });
  });

  // 2. Mutate live vault to State #2 (add a 2nd voucher)
  await vault.saveVaultPartition(
    companyId,
    'vouchers',
    {
      schemaVersion: ANKE_VAULT_SCHEMA_VERSION,
      companyId,
      fyKey,
      vouchers: [
        { id: 'VCH_001', voucherNo: 'INV/0001', type: 'Sales', totalAmount: 25000 },
        { id: 'VCH_002', voucherNo: 'INV/0002', type: 'Sales', totalAmount: 90000 },
      ],
      billReferences: [],
      updatedAt: '2026-05-16T12:00:00.000Z',
    },
    { fy: fyKey, passphraseOrCompanyKey: PASS, skipCloudSync: true }
  );

  // 3. Attempt restore with WRONG passcode -> MUST fail with ZERO mutation
  const wrongPassRes = await safeRestoreCompanyVault(companyId, archiveState1Bytes, {
    vault,
    passphraseOrCompanyKey: PASS,
    companyPasscode: '000000',
    skipCloudSync: true,
    role: 'Owner',
  });
  assert.equal(wrongPassRes.success, false);
  assert.ok(wrongPassRes.error?.includes('Incorrect Company Vault Passcode'));

  const stillState2 = await vault.loadVaultPartition<{ vouchers: unknown[] }>(companyId, 'vouchers', {
    fy: fyKey,
    passphraseOrCompanyKey: PASS,
  });
  assert.equal(stillState2?.vouchers.length, 2);

  // 4. Restore State #1 with CORRECT passcode -> MUST auto-create PRE_RESTORE safety snapshot first
  const restoreRes = await safeRestoreCompanyVault(companyId, archiveState1Bytes, {
    vault,
    passphraseOrCompanyKey: PASS,
    companyPasscode: passcode,
    skipCloudSync: true,
    role: 'Owner',
  });
  assert.equal(restoreRes.success, true);
  assert.ok(restoreRes.preRestoreSnapshot);
  assert.equal(restoreRes.preRestoreSnapshot?.kind, 'PRE_RESTORE');
  assert.equal(restoreRes.preRestoreSnapshot?.voucherCount, 2);

  // Live vault is now rolled back to State #1 (1 voucher)
  const afterRestore = await vault.loadVaultPartition<{ vouchers: unknown[] }>(companyId, 'vouchers', {
    fy: fyKey,
    passphraseOrCompanyKey: PASS,
  });
  assert.equal(afterRestore?.vouchers.length, 1);

  // Confirm the automatic PRE_RESTORE safety snapshot preserves State #2 (2 vouchers) for rollback!
  const safetyBytes = await vault.loadEncryptedVaultFile(
    companyId,
    restoreRes.preRestoreSnapshot!.fileName
  );
  assert.ok(safetyBytes && isAnkeBinary(safetyBytes));
  const safetyInspection = await inspectEncryptedArchive(safetyBytes, PASS);
  assert.equal(safetyInspection.voucherCount, 2);

  // List all snapshots (daily + pre-restore safety snapshot)
  const allSnapshots = await listVaultSnapshots(companyId, {
    vault,
    passphraseOrCompanyKey: PASS,
  });
  assert.ok(allSnapshots.some((s) => s.kind === 'DAILY'));
  assert.ok(allSnapshots.some((s) => s.kind === 'PRE_RESTORE'));
});

test('Attachment Badge, Viewer Modal, and Backup Manager HTML renderers escape XSS safely', () => {
  const badgeHtml = renderVoucherAttachmentBadgeHtml({
    voucherId: 'VCH_<script>x</script>',
    count: 2,
    readOnly: false,
  });
  assert.ok(!badgeHtml.includes('<script>'));
  assert.ok(badgeHtml.includes('(2)'));

  const modalHtml = renderAttachmentViewerModalHtml({
    voucherLabel: 'INV/<img src=x onerror=1>',
    attachments: [
      {
        attachmentId: 'ATT_1',
        companyId: 'CMP_10001',
        voucherId: 'V1',
        voucherType: 'F9',
        index: 1,
        relativePath: 'attachments/ATT_V1_1.anke',
        drivePath: 'Anke_Cloud_OS_Vault/CMP_10001/attachments/ATT_V1_1.anke',
        fileName: '<script>evil</script>.pdf',
        mimeType: 'application/pdf',
        originalSizeBytes: 12000,
        encryptedSizeBytes: 14000,
        compressed: true,
        sha256Hex: 'abc',
        attachedBy: 'Owner',
        attachedAt: '2026-05-01T00:00:00.000Z',
      },
    ],
    activeId: 'ATT_1',
    canDownload: true,
  });
  assert.ok(!modalHtml.includes('<script>evil</script>'));
  assert.ok(!modalHtml.includes('<img src=x'));
  assert.ok(modalHtml.includes('Download Decrypted'));

  const backupHtml = renderBackupManagerShellHtml({
    companyId: 'CMP_10001',
    companyName: 'Anke <b>Industries</b>',
    snapshots: [],
    restoreTargetLabel: 'Backup <script>alert(1)</script>',
    restoreInspection: null,
  });
  assert.ok(!backupHtml.includes('<script>'));
  assert.ok(!backupHtml.includes('<b>Industries</b>'));
  assert.ok(backupHtml.includes('Verify Passcode &amp; Safe Restore'));
});
