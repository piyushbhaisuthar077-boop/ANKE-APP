import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ANKE_GOOGLE_CLIENT_ID,
  ANKE_CUSTOM_DOMAIN,
  ANKE_DRIVE_ROOT_FOLDER,
  ANKE_VAULT_SCHEMA_VERSION,
  AnkeVaultEngine,
  encryptToAnkeBinary,
  decryptFromAnkeBinary,
  isAnkeBinary,
  getCompanyVaultPaths,
  migrateVaultSchema,
} from './anke-vault-engine.ts';

test('Constants preserve required Anke Cloud OS identity, OAuth Client ID, and CNAME', () => {
  assert.equal(
    ANKE_GOOGLE_CLIENT_ID,
    '770901475615-kdn8ellqh5il3gndq4m59chrjd2cr06d.apps.googleusercontent.com'
  );
  assert.equal(ANKE_CUSTOM_DOMAIN, 'ankeapp.in');
  assert.equal(ANKE_DRIVE_ROOT_FOLDER, 'Anke_Cloud_OS_Vault');
  assert.equal(ANKE_VAULT_SCHEMA_VERSION, 1);
});

test('AES-256-GCM .anke binary encryption hides plaintext, verifies ANKE01 header, and rejects tampering', async () => {
  const secretPayload = {
    companyName: 'Patidar Precision Industries',
    gstin: '24ABCDE1234F1Z5',
    grandTotal: 118000.5,
  };
  const key = 'AnkeStrongVaultKey#2026';

  const encrypted = await encryptToAnkeBinary(secretPayload, key);
  assert.equal(isAnkeBinary(encrypted), true);

  // Magic header must equal "ANKE01"
  const magic = new TextDecoder().decode(encrypted.slice(0, 6));
  assert.equal(magic, 'ANKE01');

  // Zero plain-text JSON substrings in ciphertext
  const rawAscii = new TextDecoder('latin1').decode(encrypted);
  assert.equal(rawAscii.includes('Patidar'), false);
  assert.equal(rawAscii.includes('24ABCDE1234F1Z5'), false);

  // Round-trip decryption succeeds with correct key
  const decrypted = await decryptFromAnkeBinary<typeof secretPayload>(encrypted, key);
  assert.deepEqual(decrypted, secretPayload);

  // Wrong passphrase fails
  await assert.rejects(() => decryptFromAnkeBinary(encrypted, 'WrongKey#9999'));

  // Tampered ciphertext byte fails GCM authentication
  const tampered = new Uint8Array(encrypted);
  tampered[tampered.length - 1] ^= 0xff;
  await assert.rejects(() => decryptFromAnkeBinary(tampered, key));
});

test('getCompanyVaultPaths produces isolated CMP_XXXXX folder & FY-partitioned .anke filenames', () => {
  const paths = getCompanyVaultPaths('10001', '2026-27');
  assert.equal(paths.folderName, 'CMP_10001');
  assert.equal(paths.driveFolderPath, 'Anke_Cloud_OS_Vault/CMP_10001');
  assert.equal(paths.company, 'company.anke');
  assert.equal(paths.masters, 'masters.anke');
  assert.equal(paths.vouchers, 'vouchers_2026_27.anke');
  assert.equal(paths.inventory, 'inventory.anke');
  assert.equal(paths.editLog, 'edit_log.anke');
});

test('migrateVaultSchema upgrades legacy v0 records to schemaVersion 1 with safe defaults', () => {
  const legacyCompany = migrateVaultSchema<Record<string, unknown>>({
    name: 'Legacy Trading Co',
    features: { enableGst: true },
    customUdfTag: 'BRANCH-WEST',
  });
  assert.equal(legacyCompany.schemaVersion, 1);
  assert.equal(legacyCompany.customUdfTag, 'BRANCH-WEST');
  assert.equal((legacyCompany.features as Record<string, boolean>).enableInventory, true);
  assert.ok(legacyCompany.voucherNumbering);

  const legacyMasters = migrateVaultSchema<Record<string, unknown>>({
    ledgers: [{ id: 'L1', name: 'Cash' }],
  });
  assert.equal(legacyMasters.schemaVersion, 1);
  assert.deepEqual(legacyMasters.groups, []);
  assert.deepEqual(legacyMasters.costCenters, []);
});

test('Crash-recovery encrypted Auto-Draft saves, recovers, and clears cleanly', async () => {
  const vault = new AnkeVaultEngine();
  vault.setCompanyVaultKey('CMP_10001', 'CompanyPass#01');

  const draft = { invoiceNo: 'INV/26-27/0042', partyName: 'Apex Traders', grandTotal: 59000 };
  await vault.saveEncryptedAutoDraft('CMP_10001', 'SALES', draft);

  const recovered = await vault.recoverAutoDraft<typeof draft>('CMP_10001', 'SALES');
  assert.ok(recovered);
  assert.equal(recovered.voucherType, 'SALES');
  assert.deepEqual(recovered.data, draft);

  await vault.clearAutoDraft('CMP_10001', 'SALES');
  const afterClear = await vault.recoverAutoDraft('CMP_10001', 'SALES');
  assert.equal(afterClear, null);
  vault.cancelPendingTimers();
});

test('exportFullCompanyVault & importFullCompanyVault round-trip all encrypted company partitions', async () => {
  const sourceVault = new AnkeVaultEngine();
  const passphrase = 'PortableBackupSecret#2026';

  await sourceVault.saveVaultPartition(
    'CMP_10001',
    'company',
    { name: 'Anke Demo Exports', fyStart: '2026-04-01', fyEnd: '2027-03-31' },
    { passphraseOrCompanyKey: passphrase, skipCloudSync: true }
  );
  await sourceVault.saveVaultPartition(
    'CMP_10001',
    'masters',
    { ledgers: [{ id: 'led-1', name: 'Sales GST @ 18%' }] },
    { passphraseOrCompanyKey: passphrase, skipCloudSync: true }
  );
  await sourceVault.saveVaultPartition(
    'CMP_10001',
    'vouchers',
    { vouchers: [{ id: 'vch-1', number: 'INV/26-27/0001', total: 11800 }] },
    { fy: '2026-27', passphraseOrCompanyKey: passphrase, skipCloudSync: true }
  );
  await sourceVault.saveVaultPartition(
    'CMP_10001',
    'inventory',
    { stockItems: [{ id: 'itm-1', name: 'Steel Flange', gstRate: 18 }] },
    { passphraseOrCompanyKey: passphrase, skipCloudSync: true }
  );
  await sourceVault.saveVaultPartition(
    'CMP_10001',
    'edit_log',
    { entries: [{ id: 'log-1', action: 'CREATE', entityType: 'VOUCHER', entityId: 'vch-1' }] },
    { passphraseOrCompanyKey: passphrase, skipCloudSync: true }
  );

  const archiveBlob = await sourceVault.exportFullCompanyVault('CMP_10001', passphrase);
  assert.ok(archiveBlob.size > 60);

  // Import into a brand new vault instance
  const restoredVault = new AnkeVaultEngine();
  const result = await restoredVault.importFullCompanyVault(archiveBlob, passphrase);
  assert.equal(result.companyId, 'CMP_10001');
  assert.equal(result.restoredFiles.includes('company.anke'), true);
  assert.equal(result.restoredFiles.includes('masters.anke'), true);
  assert.equal(result.restoredFiles.includes('vouchers_2026_27.anke'), true);
  assert.equal(result.restoredFiles.includes('inventory.anke'), true);
  assert.equal(result.restoredFiles.includes('edit_log.anke'), true);

  const restoredVouchers = await restoredVault.loadVaultPartition('CMP_10001', 'vouchers', {
    fy: '2026-27',
    passphraseOrCompanyKey: passphrase,
  });
  assert.ok(restoredVouchers);
  assert.equal(restoredVouchers.schemaVersion, 1);
  assert.equal((restoredVouchers.vouchers as Array<{ number: string }>)[0].number, 'INV/26-27/0001');

  sourceVault.cancelPendingTimers();
  restoredVault.cancelPendingTimers();
});
