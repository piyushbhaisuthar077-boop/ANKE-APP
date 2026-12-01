import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_GOOGLE_CLIENT_ID,
  GOOGLE_DRIVE_SCOPE,
  ANKE_DRIVE_FOLDER_NAME,
  AUTO_SYNC_DEBOUNCE_MS,
  isValidGoogleClientId,
  escapeDriveQueryLiteral,
  buildCompanyDriveFilename,
  parseCompanyFromDriveFilename,
  buildMultipartRelatedBody,
  mergeLocalAndDriveCompanies,
  extractCompanyStateFromDrivePayload,
  createDebouncedSyncScheduler,
} from './google-drive-sync.ts';

describe('google-drive-sync utilities', () => {
  it('enforces exact default Client ID, privacy-safe drive.file scope, folder name, and 2.5s debounce', () => {
    assert.equal(
      DEFAULT_GOOGLE_CLIENT_ID,
      '770901475615-kdh8ellqh5ll3gndg4m59dhrjd2cr06d.apps.googleusercontent.com'
    );
    assert.equal(GOOGLE_DRIVE_SCOPE, 'https://www.googleapis.com/auth/drive.file');
    assert.equal(ANKE_DRIVE_FOLDER_NAME, 'Anke_Cloud_OS_Vault');
    assert.equal(AUTO_SYNC_DEBOUNCE_MS, 2500);
    assert.equal(isValidGoogleClientId(DEFAULT_GOOGLE_CLIENT_ID), true);
    assert.equal(isValidGoogleClientId('not-a-valid-client-id'), false);
    assert.equal(isValidGoogleClientId(''), false);
  });

  it('escapes Drive v3 search query literals safely', () => {
    assert.equal(
      escapeDriveQueryLiteral("O'Brien \\ Traders"),
      "O\\'Brien \\\\ Traders"
    );
  });

  it('builds and parses deterministic <CompanyName>_<CompanyID>.json filenames', () => {
    const filename = buildCompanyDriveFilename('Shree Ganesh & Co.', 'comp-101');
    assert.equal(filename, 'Shree_Ganesh_Co_comp-101.json');

    const parsed = parseCompanyFromDriveFilename(filename);
    assert.equal(parsed.companyName, 'Shree Ganesh Co');
    assert.equal(parsed.companyId, 'comp-101');
  });

  it('builds valid RFC 2387 multipart/related payload for Drive v3 upload/patch', () => {
    const { contentType, body } = buildMultipartRelatedBody(
      { name: 'Test_comp-1.json', mimeType: 'application/json', parents: ['folder-123'] },
      '{"ok":true}',
      'test_boundary'
    );
    assert.equal(contentType, 'multipart/related; boundary=test_boundary');
    assert.equal(body.includes('--test_boundary\r\nContent-Type: application/json; charset=UTF-8'), true);
    assert.equal(body.includes('"parents":["folder-123"]'), true);
    assert.equal(body.includes('{"ok":true}\r\n--test_boundary--'), true);
  });

  it('merges local companies with remote Anke_Cloud_OS_Vault Drive files cleanly', () => {
    const merged = mergeLocalAndDriveCompanies(
      [
        { id: 'comp-1', name: 'Shree Ganesh Traders', fyFrom: '2026-04-01', fyTo: '2027-03-31' },
        { id: 'comp-2', name: 'Local Only Firm', fyFrom: '2026-04-01', fyTo: '2027-03-31' },
      ],
      [
        {
          id: 'drv-file-1',
          name: 'Shree_Ganesh_Traders_comp-1.json',
          modifiedTime: '2026-12-01T10:00:00Z',
          appProperties: { ankeCompanyId: 'comp-1', ankeCompanyName: 'Shree Ganesh Traders' },
        },
        {
          id: 'drv-file-3',
          name: 'Patel_Agro_comp-3.json',
          modifiedTime: '2026-12-01T09:00:00Z',
          appProperties: {
            ankeCompanyId: 'comp-3',
            ankeCompanyName: 'Patel Agro',
            ankeFyFrom: '2025-04-01',
            ankeFyTo: '2026-03-31',
          },
        },
      ]
    );

    assert.equal(merged.length, 3);
    assert.equal(merged[0].source, 'synced');
    assert.equal(merged[0].driveFileId, 'drv-file-1');
    assert.equal(merged[1].source, 'local');
    assert.equal(merged[2].source, 'drive');
    assert.equal(merged[2].name, 'Patel Agro');
    assert.equal(merged[2].fyFrom, '2025-04-01');
  });

  it('validates downloaded Drive backup payloads and rejects malformed JSON', () => {
    const wrapped = extractCompanyStateFromDrivePayload({
      anke_drive_version: '3.0',
      companyId: 'comp-1',
      company: { id: 'comp-1', name: 'Karma Traders' },
      state: { company: { id: 'comp-1', name: 'Karma Traders' }, ledgers: [], vouchers: [] },
    });
    assert.equal(wrapped.ok, true);
    if (wrapped.ok) {
      assert.equal(wrapped.companyId, 'comp-1');
    }

    const bad = extractCompanyStateFromDrivePayload({ random: 123 });
    assert.equal(bad.ok, false);
  });

  it('debounces rapid mutations and flushes immediately on Shut/Switch Company', async () => {
    const synced: string[] = [];
    const scheduler = createDebouncedSyncScheduler(40, (id) => {
      synced.push(id);
    });

    scheduler.schedule('comp-1');
    scheduler.schedule('comp-1');
    scheduler.schedule('comp-1');
    assert.equal(scheduler.hasPending(), true);
    assert.equal(synced.length, 0);

    await new Promise((r) => setTimeout(r, 70));
    assert.deepEqual(synced, ['comp-1']);

    scheduler.schedule('comp-2');
    assert.equal(scheduler.hasPending(), true);
    await scheduler.flushNow('comp-2');
    assert.equal(scheduler.hasPending(), false);
    assert.deepEqual(synced, ['comp-1', 'comp-2']);
  });
});
