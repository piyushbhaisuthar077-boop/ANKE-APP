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

// Polyfill minimal localStorage for Node.js test execution
const memoryStore = new Map<string, string>();
if (typeof globalThis.localStorage === 'undefined') {
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
      getItem: (k: string) => memoryStore.get(k) ?? null,
      setItem: (k: string, v: string) => memoryStore.set(k, String(v)),
      removeItem: (k: string) => memoryStore.delete(k),
      clear: () => memoryStore.clear(),
      key: (idx: number) => Array.from(memoryStore.keys())[idx] ?? null,
      get length() {
        return memoryStore.size;
      },
    },
    configurable: true,
  });
}

const { AnkeVaultEngine } = await import('../core/anke-vault-engine.ts');
const { persistCompanyProfile } = await import('./company-manager.ts');
const {
  ALL_ANKE_PERMISSION_KEYS,
  DEFAULT_ROLE_PERMISSIONS,
  checkRolePermission,
  clearSecurityConfigCache,
  loadCompanySecurityConfig,
  parseLockDateSmartInput,
  renderOwnerPinOverrideModalHtml,
  renderSecurityRolesAndLockHtml,
  saveCompanySecurityConfig,
  setActiveCompanyRole,
  validateVoucherDateLock,
  verifyOwnerPinForLockedPeriod,
} = await import('./security-roles-and-lock.ts');

describe('Anke Cloud OS — User Role Permissions & GST/ITR Lock Date Protection (Rule 32)', () => {
  it('enforces default RBAC permissions, persists custom company overrides in encrypted company.anke, and fails closed', async () => {
    clearSecurityConfigCache();
    const vault = new AnkeVaultEngine();

    const created = await persistCompanyProfile(
      {
        name: 'Shreeji Precision Tools LLP',
        mailingName: 'Shreeji Tools',
        address: 'Odhav GIDC, Ahmedabad',
        stateCode: '24',
        stateName: 'Gujarat',
        pinCode: '382415',
        mobile: '9825011223',
        email: 'finance@shreejitools.in',
        gstin: '',
        pan: 'AABCS1234F',
        fyStart: '2025-04-01',
        passcode: '7391',
      },
      { vault, skipCloudSync: true }
    );
    const companyId = created.companyId;

    // 1. Hydrate defaults from encrypted company.anke
    const loadedDefaults = await loadCompanySecurityConfig(companyId, { vault });
    assert.equal(loadedDefaults.activeRole, 'Owner');
    assert.equal(loadedDefaults.booksLockDate, null);
    assert.equal(loadedDefaults.staffBackdateLimitDays, null);
    for (const key of ALL_ANKE_PERMISSION_KEYS) {
      assert.equal(loadedDefaults.rolePermissions.Owner[key], true);
    }

    // 2. Verify JuniorTrainee defaults: can create vouchers, blocked from delete / statements / security
    setActiveCompanyRole(companyId, 'JuniorTrainee');
    const traineeCreate = checkRolePermission(companyId, 'canCreateVouchers', { silent: true });
    assert.equal(traineeCreate.allowed, true);

    const traineeDelete = checkRolePermission(companyId, 'canDeleteVouchers', { silent: true });
    assert.equal(traineeDelete.allowed, false);
    assert.ok(traineeDelete.reason.includes('Junior Trainee'));

    const traineeFs = checkRolePermission(companyId, 'canViewFinancialStatements', { silent: true });
    assert.equal(traineeFs.allowed, false);

    // 3. Verify SeniorOperator defaults: can alter vouchers & view statements, blocked from delete & vault export
    setActiveCompanyRole(companyId, 'SeniorOperator');
    assert.equal(checkRolePermission(companyId, 'canAlterVouchers', { silent: true }).allowed, true);
    assert.equal(
      checkRolePermission(companyId, 'canViewFinancialStatements', { silent: true }).allowed,
      true
    );
    assert.equal(checkRolePermission(companyId, 'canDeleteVouchers', { silent: true }).allowed, false);
    assert.equal(
      checkRolePermission(companyId, 'canExportOrRestoreVault', { silent: true }).allowed,
      false
    );

    // 4. Customize company role permissions and attempt to disable Owner security control (must stay true)
    await saveCompanySecurityConfig(
      companyId,
      {
        activeRole: 'SeniorOperator',
        rolePermissions: {
          ...DEFAULT_ROLE_PERMISSIONS,
          Owner: {
            ...DEFAULT_ROLE_PERMISSIONS.Owner,
            canManageSecurityAndF11: false, // Must be prevented by non-lockout invariant
          },
          SeniorOperator: {
            ...DEFAULT_ROLE_PERMISSIONS.SeniorOperator,
            canDeleteVouchers: true,
          },
          JuniorTrainee: {
            ...DEFAULT_ROLE_PERMISSIONS.JuniorTrainee,
            canAlterMasters: true,
          },
        },
        booksLockDate: '2026-03-31',
        staffBackdateLimitDays: 7,
      },
      { vault, skipCloudSync: true, userId: 'OWNER_ADMIN' }
    );

    // 5. Clear cache and reload from AES-256 encrypted company.anke
    clearSecurityConfigCache(companyId);
    const reloaded = await loadCompanySecurityConfig(companyId, { vault });
    assert.equal(reloaded.activeRole, 'SeniorOperator');
    assert.equal(reloaded.booksLockDate, '2026-03-31');
    assert.equal(reloaded.staffBackdateLimitDays, 7);
    assert.equal(reloaded.rolePermissions.Owner.canManageSecurityAndF11, true);
    assert.equal(reloaded.rolePermissions.SeniorOperator.canDeleteVouchers, true);
    assert.equal(reloaded.rolePermissions.JuniorTrainee.canAlterMasters, true);

    // Also verify top-level company.lockDate stayed synchronized
    const rawCompany = await vault.loadVaultPartition(companyId, 'company');
    assert.equal(rawCompany?.lockDate, '2026-03-31');

    // Verify immutable edit_log.anke captured the security policy update
    const editLog = await vault.loadVaultPartition(companyId, 'edit_log');
    assert.ok(
      (editLog?.entries as Array<{ entityType: string }>).some(
        (e) => e.entityType === 'SECURITY_ROLES_AND_LOCK'
      )
    );

    // 6. Fail-closed check for unknown action or unknown role
    const invalidAction = checkRolePermission(
      companyId,
      'unknownAction' as unknown as 'canCreateVouchers',
      { silent: true }
    );
    assert.equal(invalidAction.allowed, false);
  });

  it('enforces GST/ITR booksLockDate, staffBackdateLimitDays, and salted SHA-256 Owner PIN override with edit_log audit', async () => {
    clearSecurityConfigCache();
    const vault = new AnkeVaultEngine();

    const created = await persistCompanyProfile(
      {
        name: 'Navrang Textiles Exports',
        mailingName: 'Navrang Textiles',
        address: 'Ring Road, Surat',
        stateCode: '24',
        stateName: 'Gujarat',
        pinCode: '395002',
        mobile: '9825044556',
        email: 'audit@navrangtex.in',
        gstin: '',
        pan: 'AABCN5678G',
        fyStart: '2026-04-01',
        passcode: '8842',
      },
      { vault, skipCloudSync: true }
    );
    const companyId = created.companyId;

    // Lock filed GST period up to 2026-06-30 and limit staff back-dating to 7 days
    await saveCompanySecurityConfig(
      companyId,
      {
        booksLockDate: '2026-06-30',
        staffBackdateLimitDays: 7,
      },
      { vault, skipCloudSync: true }
    );

    const today = '2026-07-20';

    // 1. Voucher on or before booksLockDate is blocked even for Owner unless PIN override is verified
    const ownerLocked = validateVoucherDateLock(companyId, '2026-06-30', 'Owner', {
      operation: 'alter',
      referenceTodayIso: today,
      showToastOnBlock: false,
    });
    assert.equal(ownerLocked.allowed, false);
    assert.equal(ownerLocked.requiresOwnerPinOverride, true);
    assert.equal(ownerLocked.reasonCode, 'BOOKS_LOCKED');

    const staffLockedDelete = validateVoucherDateLock(companyId, '2026-06-15', 'SeniorOperator', {
      operation: 'delete',
      referenceTodayIso: today,
      showToastOnBlock: false,
    });
    assert.equal(staffLockedDelete.allowed, false);
    assert.equal(staffLockedDelete.reasonCode, 'BOOKS_LOCKED');

    // 2. Date after booksLockDate (2026-07-05 = 15 days ago):
    //    - Blocked for SeniorOperator & JuniorTrainee (exceeds 7-day back-date limit)
    //    - Allowed for Owner (no staff back-date restriction outside booksLockDate)
    const staffBackdated = validateVoucherDateLock(companyId, '2026-07-05', 'SeniorOperator', {
      operation: 'create',
      referenceTodayIso: today,
      showToastOnBlock: false,
    });
    assert.equal(staffBackdated.allowed, false);
    assert.equal(staffBackdated.requiresOwnerPinOverride, true);
    assert.equal(staffBackdated.reasonCode, 'STAFF_BACKDATE_EXCEEDED');
    assert.equal(staffBackdated.daysInPast, 15);

    const ownerOpenBackdated = validateVoucherDateLock(companyId, '2026-07-05', 'Owner', {
      operation: 'create',
      referenceTodayIso: today,
      showToastOnBlock: false,
    });
    assert.equal(ownerOpenBackdated.allowed, true);
    assert.equal(ownerOpenBackdated.reasonCode, 'ALLOWED');

    // 3. Date within 7-day window (2026-07-15 = 5 days ago): allowed for JuniorTrainee
    const traineeWithinWindow = validateVoucherDateLock(companyId, '2026-07-15', 'JuniorTrainee', {
      operation: 'create',
      referenceTodayIso: today,
      showToastOnBlock: false,
    });
    assert.equal(traineeWithinWindow.allowed, true);
    assert.equal(traineeWithinWindow.daysInPast, 5);

    // 4. Verify Owner PIN override rejects wrong/blank PINs and accepts real PIN
    const blankPin = await verifyOwnerPinForLockedPeriod(
      companyId,
      '',
      { voucherIsoDate: '2026-06-30', operation: 'alter', activeRole: 'Owner' },
      { vault, skipCloudSync: true }
    );
    assert.equal(blankPin.authorized, false);

    const wrongPin = await verifyOwnerPinForLockedPeriod(
      companyId,
      '0000',
      { voucherIsoDate: '2026-06-30', operation: 'alter', activeRole: 'Owner' },
      { vault, skipCloudSync: true }
    );
    assert.equal(wrongPin.authorized, false);

    const validPin = await verifyOwnerPinForLockedPeriod(
      companyId,
      '8842',
      {
        voucherIsoDate: '2026-06-30',
        operation: 'alter',
        activeRole: 'SeniorOperator',
        voucherRef: 'INV/26-27/0104',
      },
      { vault, skipCloudSync: true }
    );
    assert.equal(validPin.authorized, true);
    assert.ok(validPin.auditLogId);

    // Re-evaluating with ownerPinOverrideVerified: true permits the locked-period modification
    const unlockedAfterPin = validateVoucherDateLock(companyId, '2026-06-30', 'SeniorOperator', {
      operation: 'alter',
      referenceTodayIso: today,
      ownerPinOverrideVerified: true,
      showToastOnBlock: false,
    });
    assert.equal(unlockedAfterPin.allowed, true);
    assert.equal(unlockedAfterPin.overrideApplied, true);
    assert.equal(unlockedAfterPin.reasonCode, 'ALLOWED_WITH_OWNER_PIN');

    // Verify override audit record was persisted to edit_log.anke
    const editLog = await vault.loadVaultPartition(companyId, 'edit_log');
    const overrideEntry = (editLog?.entries as Array<{ entityType: string; summary: string }>).find(
      (e) => e.entityType === 'LOCKED_PERIOD_PIN_OVERRIDE'
    );
    assert.ok(overrideEntry);
    assert.ok(overrideEntry.summary.includes('INV/26-27/0104'));
  });

  it('supports smart date shorthand for Lock Date and renders XSS-safe Matte Ivory screen & override modal HTML', () => {
    // Smart date shorthand checks
    const unlocked = parseLockDateSmartInput('');
    assert.equal(unlocked.ok, true);
    if (unlocked.ok) assert.equal(unlocked.isoDate, null);

    const dmy = parseLockDateSmartInput('31-03-2026');
    assert.equal(dmy.ok, true);
    if (dmy.ok) assert.equal(dmy.isoDate, '2026-03-31');

    const dayOnly = parseLockDateSmartInput('5', { referenceDateIso: '2026-07-18' });
    assert.equal(dayOnly.ok, true);
    if (dayOnly.ok) assert.equal(dayOnly.isoDate, '2026-07-05');

    const plusDay = parseLockDateSmartInput('+', {
      referenceDateIso: '2026-07-18',
      currentLockDateIso: '2026-06-30',
    });
    assert.equal(plusDay.ok, true);
    if (plusDay.ok) assert.equal(plusDay.isoDate, '2026-07-01');

    const impossibleDate = parseLockDateSmartInput('2026-02-30');
    assert.equal(impossibleDate.ok, false);

    // XSS-safe full-width configuration screen HTML
    const html = renderSecurityRolesAndLockHtml({
      companyId: 'CMP_10001',
      companyName: 'Apex <script>alert(1)</script> Corp',
      config: {
        activeRole: 'Owner',
        rolePermissions: {
          Owner: { ...DEFAULT_ROLE_PERMISSIONS.Owner },
          SeniorOperator: { ...DEFAULT_ROLE_PERMISSIONS.SeniorOperator },
          JuniorTrainee: { ...DEFAULT_ROLE_PERMISSIONS.JuniorTrainee },
        },
        booksLockDate: '2026-03-31',
        staffBackdateLimitDays: 7,
        requireOwnerPinForLockedPeriod: true,
      },
    });

    assert.ok(!html.includes('<script>alert(1)</script>'));
    assert.ok(html.includes('Apex &lt;script&gt;alert(1)&lt;/script&gt; Corp'));
    assert.ok(html.includes('31-03-2026'));
    assert.ok(html.includes('canCreateVouchers'));
    assert.ok(html.includes('canExportOrRestoreVault'));
    assert.ok(html.includes('Save Security Policy (Ctrl+A)'));

    // XSS-safe Owner PIN override dialog HTML
    const lockedRes = validateVoucherDateLock('CMP_10001', '2026-03-31', 'SeniorOperator', {
      showToastOnBlock: false,
      securityConfig: {
        activeRole: 'SeniorOperator',
        rolePermissions: {
          Owner: { ...DEFAULT_ROLE_PERMISSIONS.Owner },
          SeniorOperator: { ...DEFAULT_ROLE_PERMISSIONS.SeniorOperator },
          JuniorTrainee: { ...DEFAULT_ROLE_PERMISSIONS.JuniorTrainee },
        },
        booksLockDate: '2026-03-31',
        staffBackdateLimitDays: 7,
        requireOwnerPinForLockedPeriod: true,
      },
    });
    const modalHtml = renderOwnerPinOverrideModalHtml(lockedRes, '<img src=x onerror=alert(1)>');
    assert.ok(!modalHtml.includes('<img src=x'));
    assert.ok(modalHtml.includes('&lt;img src=x onerror=alert(1)&gt;'));
    assert.ok(modalHtml.includes('Owner Company Vault PIN'));
  });
});
