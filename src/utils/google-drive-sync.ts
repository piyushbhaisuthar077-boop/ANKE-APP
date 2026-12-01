/**
 * Pure Google Drive v3 vault helpers, filename normalization, Drive query escaping,
 * multipart/related payload builder, local+Drive company merging, and 2.5s debounced
 * auto-sync scheduler for Anke Cloud OS.
 */

export const DEFAULT_GOOGLE_CLIENT_ID =
  '770901475615-kdh8ellqh5ll3gndg4m59dhrjd2cr06d.apps.googleusercontent.com';

export const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const ANKE_DRIVE_FOLDER_NAME = 'Anke_Cloud_OS_Vault';
export const AUTO_SYNC_DEBOUNCE_MS = 2500;

export interface LocalCompanyEntry {
  id: string;
  name: string;
  tradeName?: string;
  gstRegistrationType?: string;
  gstin?: string;
  state?: string;
  stateCode?: string;
  fyFrom?: string;
  fyTo?: string;
  booksBeginningFrom?: string;
  periodLabel?: string;
  driveFileId?: string;
}

export interface DriveCompanyFile {
  id: string;
  name: string;
  modifiedTime?: string;
  size?: string;
  appProperties?: {
    ankeCompanyId?: string;
    ankeCompanyName?: string;
    ankeFyFrom?: string;
    ankeFyTo?: string;
  };
}

export interface MergedCompanyItem {
  id: string;
  name: string;
  fyFrom: string;
  fyTo: string;
  periodLabel?: string;
  source: 'local' | 'drive' | 'synced';
  driveFileId?: string;
  driveFileName?: string;
  driveModifiedTime?: string;
  localEntry?: LocalCompanyEntry;
}

/**
 * Validates Google OAuth 2.0 Web Client ID format (never accepts secrets).
 */
export function isValidGoogleClientId(raw: string): boolean {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return false;
  return /^[0-9]+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(trimmed);
}

/**
 * Escapes literal strings for Google Drive API v3 `q` search queries.
 */
export function escapeDriveQueryLiteral(value: string): string {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

/**
 * Builds deterministic `<CompanyName>_<CompanyID>.json` filename for `Anke_Cloud_OS_Vault`.
 */
export function buildCompanyDriveFilename(companyName: string, companyId: string): string {
  const safeName = String(companyName || 'Company')
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64) || 'Company';

  const safeId = String(companyId || 'default')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'default';

  return `${safeName}_${safeId}.json`;
}

/**
 * Parses `<CompanyName>_<CompanyID>.json` back into human-readable name & companyId.
 */
export function parseCompanyFromDriveFilename(filename: string): {
  companyName: string;
  companyId: string;
} {
  const stripped = String(filename || '')
    .trim()
    .replace(/\.json$/i, '');

  const lastUnderscore = stripped.lastIndexOf('_');
  if (lastUnderscore > 0 && lastUnderscore < stripped.length - 1) {
    const rawName = stripped.slice(0, lastUnderscore).replace(/_/g, ' ').trim();
    const rawId = stripped.slice(lastUnderscore + 1).trim();
    return {
      companyName: rawName || stripped,
      companyId: rawId || stripped,
    };
  }

  return {
    companyName: stripped.replace(/_/g, ' ').trim() || 'Drive Company',
    companyId: `drive-${stripped.replace(/[^a-zA-Z0-9_-]/g, '') || 'file'}`,
  };
}

/**
 * Builds an RFC 2387 `multipart/related` request body for Google Drive v3 uploads/updates.
 */
export function buildMultipartRelatedBody(
  metadata: Record<string, unknown>,
  jsonContent: string,
  boundary: string = 'anke_drive_multipart_boundary_v3'
): { contentType: string; body: string } {
  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${jsonContent}\r\n` +
    `--${boundary}--`;

  return {
    contentType: `multipart/related; boundary=${boundary}`,
    body,
  };
}

/**
 * Merges local `ANKE_COMPANIES_REGISTRY_V1` entries with Drive files in `Anke_Cloud_OS_Vault`.
 */
export function mergeLocalAndDriveCompanies(
  localCompanies: LocalCompanyEntry[],
  driveFiles: DriveCompanyFile[]
): MergedCompanyItem[] {
  const byId = new Map<string, MergedCompanyItem>();

  for (const loc of localCompanies) {
    if (!loc || !loc.id || !loc.name) continue;
    byId.set(loc.id, {
      id: loc.id,
      name: loc.name,
      fyFrom: loc.fyFrom || '2026-04-01',
      fyTo: loc.fyTo || '2027-03-31',
      periodLabel: loc.periodLabel,
      source: 'local',
      driveFileId: loc.driveFileId,
      localEntry: loc,
    });
  }

  for (const file of driveFiles) {
    if (!file || !file.id || !file.name) continue;
    const parsed = parseCompanyFromDriveFilename(file.name);
    const companyId = file.appProperties?.ankeCompanyId || parsed.companyId;
    const companyName = file.appProperties?.ankeCompanyName || parsed.companyName;

    const existing =
      byId.get(companyId) ||
      Array.from(byId.values()).find((item) => item.driveFileId === file.id);

    if (existing) {
      existing.source = 'synced';
      existing.driveFileId = file.id;
      existing.driveFileName = file.name;
      existing.driveModifiedTime = file.modifiedTime;
    } else {
      byId.set(companyId, {
        id: companyId,
        name: companyName,
        fyFrom: file.appProperties?.ankeFyFrom || '2026-04-01',
        fyTo: file.appProperties?.ankeFyTo || '2027-03-31',
        source: 'drive',
        driveFileId: file.id,
        driveFileName: file.name,
        driveModifiedTime: file.modifiedTime,
      });
    }
  }

  return Array.from(byId.values());
}

/**
 * Validates and unwraps a JSON backup downloaded from Google Drive (`Anke_Cloud_OS_Vault`).
 */
export function extractCompanyStateFromDrivePayload(
  raw: unknown
): { ok: true; companyId?: string; company?: Partial<LocalCompanyEntry>; state: Record<string, unknown> } | { ok: false; message: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, message: 'Invalid JSON payload from Google Drive.' };
  }
  const obj = raw as Record<string, unknown>;
  const stateCandidate =
    obj.state && typeof obj.state === 'object' && !Array.isArray(obj.state)
      ? (obj.state as Record<string, unknown>)
      : obj;

  const hasCompany =
    stateCandidate.company &&
    typeof stateCandidate.company === 'object' &&
    !Array.isArray(stateCandidate.company);

  if (!hasCompany && !Array.isArray(stateCandidate.ledgers) && !Array.isArray(stateCandidate.vouchers)) {
    return { ok: false, message: 'File does not contain valid Anke Cloud OS company data.' };
  }

  const companyMeta =
    (obj.company && typeof obj.company === 'object' ? (obj.company as Partial<LocalCompanyEntry>) : undefined) ||
    (hasCompany ? (stateCandidate.company as Partial<LocalCompanyEntry>) : undefined);

  return {
    ok: true,
    companyId: typeof obj.companyId === 'string' ? obj.companyId : companyMeta?.id,
    company: companyMeta,
    state: stateCandidate,
  };
}

/**
 * Pure debounced auto-sync scheduler (2.5s default) with immediate flush support
 * for Shut Company / Switch Company transitions.
 */
export function createDebouncedSyncScheduler(
  delayMs: number,
  onSync: (companyId: string) => Promise<void> | void
) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pendingCompanyId: string | null = null;

  return {
    schedule(companyId: string) {
      if (!companyId) return;
      pendingCompanyId = companyId;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        const target = pendingCompanyId;
        timer = null;
        pendingCompanyId = null;
        if (target) {
          void onSync(target);
        }
      }, delayMs);
    },

    async flushNow(explicitCompanyId?: string) {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      const target = explicitCompanyId || pendingCompanyId;
      pendingCompanyId = null;
      if (target) {
        await onSync(target);
      }
    },

    cancel() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      pendingCompanyId = null;
    },

    hasPending(): boolean {
      return Boolean(timer && pendingCompanyId);
    },
  };
}
