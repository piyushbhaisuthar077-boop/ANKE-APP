import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { AnkeCompanyFile, AnkeVaultEngine } from '../core/anke-vault-engine';
import {
  ANKE_AUTO_SAVE_INTERVAL_OPTIONS,
  DEFAULT_ANKE_WORKSPACE_PREFERENCES,
  F12_OPTIONAL_FIELD_DEFINITIONS,
  applyTableDensityToShell,
  clearStickyVoucherDate,
  getEffectiveVoucherDate,
  isStickyDateEnabled,
  loadCompanyWorkspacePreferences,
  normalizeIsoDateString,
  normalizeWorkspacePreferences,
  recordStickyVoucherDate,
  renderF12ConfigDrawerHtml,
  saveCompanyWorkspacePreferences,
  setStickyDateEnabled,
} from './anke-workspace-preferences';

describe('Anke Cloud OS — F12 Configure Drawer & Workspace Preferences (Rules 1, 22, 27, 67, 88)', () => {
  it('renders F12 drawer HTML with all 5 optional fields, Sticky Date, Density, Auto-Save and XSS escaping', () => {
    const html = renderF12ConfigDrawerHtml('Sales Voucher <script>alert(1)</script>', {
      showTransporterVehicle: true,
      showOrderChallanRef: false,
      showLineDiscountPct: true,
      showPartyLiveBalance: true,
      confirmBeforeSave: false,
      stickyDateEnabled: false,
      tableDensity: 'comfortable',
      autoSaveDebounceMs: 5000,
    });

    assert.equal(F12_OPTIONAL_FIELD_DEFINITIONS.length, 5);
    assert.ok(html.includes('Show Transporter &amp; Vehicle No.'));
    assert.ok(html.includes('Show Order / Challan Ref'));
    assert.ok(html.includes('Show Line Discount %'));
    assert.ok(html.includes('Show Party Live Balance'));
    assert.ok(html.includes('Confirm Before Save'));
    assert.ok(html.includes('Sticky Voucher Date'));
    assert.ok(html.includes('Table Row Density'));
    assert.ok(html.includes('Vault Auto-Save Interval'));
    assert.ok(html.includes('value="comfortable" selected'));
    assert.ok(html.includes('value="5000" selected'));
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(!html.includes('<script>alert(1)</script>'));
  });

  it('normalizes partial and invalid preference inputs safely to valid defaults', () => {
    const normalized = normalizeWorkspacePreferences({
      showTransporterVehicle: true,
      tableDensity: 'invalid-mode' as unknown as 'compact',
      autoSaveDebounceMs: 9999 as unknown as 2000,
    });

    assert.equal(normalized.showTransporterVehicle, true);
    assert.equal(normalized.showOrderChallanRef, DEFAULT_ANKE_WORKSPACE_PREFERENCES.showOrderChallanRef);
    assert.equal(normalized.showPartyLiveBalance, true);
    assert.equal(normalized.confirmBeforeSave, true);
    assert.equal(normalized.stickyDateEnabled, true);
    assert.equal(normalized.tableDensity, 'compact');
    assert.equal(normalized.autoSaveDebounceMs, 2000);
    assert.deepEqual([...ANKE_AUTO_SAVE_INTERVAL_OPTIONS], [1000, 2000, 5000]);
  });

  it('retains last entered voucher date across consecutive entries when Sticky Date is On and resets to today when Off', () => {
    const companyA = 'CMP_STICKY_A';
    const companyB = 'CMP_STICKY_B';
    clearStickyVoucherDate(companyA);
    clearStickyVoucherDate(companyB);
    setStickyDateEnabled(companyA, true);
    setStickyDateEnabled(companyB, true);

    assert.equal(isStickyDateEnabled(companyA), true);
    // Before any entry, defaults to todayIso
    assert.equal(getEffectiveVoucherDate(companyA, '2026-04-15'), '2026-04-15');

    // Record a backdated voucher entry
    assert.equal(recordStickyVoucherDate(companyA, '2026-04-03'), '2026-04-03');
    // Consecutive entry in companyA automatically retains sticky date
    assert.equal(getEffectiveVoucherDate(companyA, '2026-04-15'), '2026-04-03');
    // Company B stays isolated
    assert.equal(getEffectiveVoucherDate(companyB, '2026-04-15'), '2026-04-15');

    // Turning Sticky Date Off resets every new voucher to todayIso
    setStickyDateEnabled(companyA, false);
    assert.equal(isStickyDateEnabled(companyA), false);
    assert.equal(getEffectiveVoucherDate(companyA, '2026-04-15'), '2026-04-15');

    // Turning Sticky Date back On resumes the remembered date
    setStickyDateEnabled(companyA, true);
    assert.equal(getEffectiveVoucherDate(companyA, '2026-04-15'), '2026-04-03');

    // Rejects invalid calendar dates (e.g., Feb 31) without corrupting stored sticky date
    assert.equal(normalizeIsoDateString('2026-02-31'), null);
    assert.equal(recordStickyVoucherDate(companyA, '2026-02-31'), null);
    assert.equal(getEffectiveVoucherDate(companyA, '2026-04-15'), '2026-04-03');

    clearStickyVoucherDate(companyA);
    clearStickyVoucherDate(companyB);
  });

  it('toggles .anke-density-compact and .anke-density-comfortable cleanly on an .anke-shell element', () => {
    const classes = new Set<string>(['anke-shell', 'anke-density-compact']);
    const attrs = new Map<string, string>();
    const mockShell = {
      classList: {
        add: (...items: string[]) => items.forEach((c) => classes.add(c)),
        remove: (...items: string[]) => items.forEach((c) => classes.delete(c)),
      },
      setAttribute: (k: string, v: string) => {
        attrs.set(k, v);
      },
    } as unknown as HTMLElement;

    const applied1 = applyTableDensityToShell('comfortable', mockShell);
    assert.equal(applied1, 'comfortable');
    assert.equal(classes.has('anke-density-comfortable'), true);
    assert.equal(classes.has('anke-density-compact'), false);
    assert.equal(attrs.get('data-anke-density'), 'comfortable');

    const applied2 = applyTableDensityToShell('compact', mockShell);
    assert.equal(applied2, 'compact');
    assert.equal(classes.has('anke-density-compact'), true);
    assert.equal(classes.has('anke-density-comfortable'), false);
    assert.equal(attrs.get('data-anke-density'), 'compact');
  });

  it('persists preferences inside AES-256 encrypted company.anke and syncs vault debounce timing', async () => {
    const vault = new AnkeVaultEngine();
    const companyId = 'CMP_PREF_001';
    const key = 'Anke-Test-Vault-Key-2026';

    // Seed an existing company.anke record to verify non-destructive merge
    const initialCompany: AnkeCompanyFile = {
      schemaVersion: 1,
      companyId,
      name: 'Apex Precision Instruments Pvt Ltd',
      gstin: '27AABCA1234F1Z5',
      stateCode: '27',
      stateName: 'Maharashtra',
      fyStart: '2026-04-01',
      fyEnd: '2027-03-31',
      lockDate: null,
      features: {
        enableGst: true,
        enableInventory: true,
        enableBillByBill: true,
        enableCostCenters: false,
        enableMultiGodown: false,
        enableBatchExpiry: false,
        enableTdsTcs: false,
        enableMultiCurrency: false,
        enableBudgets: false,
        enablePayroll: false,
      },
      voucherNumbering: {},
      updatedAt: '2026-04-01T00:00:00.000Z',
    };
    await vault.saveVaultPartition(companyId, 'company', initialCompany, {
      passphraseOrCompanyKey: key,
      skipCloudSync: true,
    });

    const saved = await saveCompanyWorkspacePreferences(
      companyId,
      {
        showTransporterVehicle: true,
        showOrderChallanRef: true,
        showLineDiscountPct: true,
        showPartyLiveBalance: false,
        confirmBeforeSave: false,
        stickyDateEnabled: false,
        tableDensity: 'comfortable',
        autoSaveDebounceMs: 5000,
      },
      {
        vault,
        passphraseOrCompanyKey: key,
        skipCloudSync: true,
      }
    );

    assert.equal(saved.tableDensity, 'comfortable');
    assert.equal(saved.autoSaveDebounceMs, 5000);
    assert.equal(saved.stickyDateEnabled, false);
    assert.equal(vault.getSyncDebounceMs(), 5000);
    assert.equal(isStickyDateEnabled(companyId), false);

    // Reload and decrypt from company.anke to confirm full round-trip and company metadata preservation
    vault.setSyncDebounceMs(1000);
    setStickyDateEnabled(companyId, true);

    const reloaded = await loadCompanyWorkspacePreferences(companyId, {
      vault,
      passphraseOrCompanyKey: key,
    });

    assert.deepEqual(reloaded, saved);
    assert.equal(vault.getSyncDebounceMs(), 5000);
    assert.equal(isStickyDateEnabled(companyId), false);

    const rawCompany = await vault.loadVaultPartition<AnkeCompanyFile>(companyId, 'company', {
      passphraseOrCompanyKey: key,
    });
    assert.equal(rawCompany?.name, 'Apex Precision Instruments Pvt Ltd');
    assert.equal(rawCompany?.gstin, '27AABCA1234F1Z5');
    assert.deepEqual(rawCompany?.workspacePreferences, saved);

    // Switch back to 1000ms interval and verify vault accepts all allowed intervals
    await saveCompanyWorkspacePreferences(
      companyId,
      { autoSaveDebounceMs: 1000, tableDensity: 'compact', stickyDateEnabled: true },
      { vault, passphraseOrCompanyKey: key, skipCloudSync: true }
    );
    assert.equal(vault.getSyncDebounceMs(), 1000);
    assert.equal(isStickyDateEnabled(companyId), true);
  });
});
