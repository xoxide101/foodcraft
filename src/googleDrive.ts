import { getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../firebase-applet-config.json';

export const SCOPES = ['https://www.googleapis.com/auth/drive.readonly'];

const firebaseApp = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(firebaseApp);

const provider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  provider.addScope(scope);
}
// Ensure Google always shows the account picker + granular Drive permission checkbox
provider.setCustomParameters({ prompt: 'select_account consent' });

let isSigningIn = false;
let cachedAccessToken: string | null = null;
let tokenObtainedAt: number | null = null;
const DRIVE_TOKEN_LIFETIME_SEC = 3600;

export interface DriveFileEntry {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
}

export class DriveAuthError extends Error {
  constructor(message = 'Google Drive session expired. Please sign in with Google again.') {
    super(message);
    this.name = 'DriveAuthError';
  }
}

async function parseDriveApiError(res: Response, fallbackContext: string): Promise<Error> {
  const raw = await res.text().catch(() => '');
  let message = raw || res.statusText;
  let reason = '';
  try {
    const parsed = JSON.parse(raw) as {
      error?: {
        message?: string;
        status?: string;
        errors?: Array<{ reason?: string; message?: string }>;
      };
    };
    if (parsed?.error?.message) {
      message = parsed.error.message;
    }
    reason = parsed?.error?.errors?.[0]?.reason || parsed?.error?.status || '';
  } catch {
    // keep raw text
  }

  if (
    res.status === 401 ||
    reason === 'insufficientPermissions' ||
    reason === 'PERMISSION_DENIED' && /insufficient authentication scopes/i.test(message) ||
    /insufficient authentication scopes/i.test(message)
  ) {
    cachedAccessToken = null;
    return new DriveAuthError(
      'Google Drive permission was not granted (Error 403: insufficient scope). Click "Sign in with Google" again and make sure the checkbox to view your Google Drive files is checked.'
    );
  }

  if (res.status === 403 && (reason === 'accessNotConfigured' || /has not been used in project|is disabled/i.test(message))) {
    return new Error(
      `Google Drive API is not enabled on project (${res.status}): ${message}`
    );
  }

  return new Error(`${fallbackContext} (${res.status}${reason ? ` · ${reason}` : ''}): ${message}`);
}

export function initGoogleDriveAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure?.();
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.();
    }
  });
}

export async function googleDriveSignIn(): Promise<{ user: User; accessToken: string }> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Could not obtain Google Drive access token.');
    }
    cachedAccessToken = credential.accessToken;
    tokenObtainedAt = Date.now();
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export async function refreshGoogleDriveToken(): Promise<{ user: User; accessToken: string }> {
  const refreshProvider = new GoogleAuthProvider();
  for (const scope of SCOPES) {
    refreshProvider.addScope(scope);
  }
  const currentEmail = auth.currentUser?.email;
  refreshProvider.setCustomParameters(
    currentEmail ? { login_hint: currentEmail } : { prompt: 'select_account' }
  );
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, refreshProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Could not refresh Google Drive access token.');
    }
    cachedAccessToken = credential.accessToken;
    tokenObtainedAt = Date.now();
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export function getGoogleDriveToken(): string | null {
  return cachedAccessToken;
}

export function getGoogleDriveTokenRemainingSec(): number | null {
  if (!cachedAccessToken || !tokenObtainedAt) return null;
  const elapsedSec = Math.floor((Date.now() - tokenObtainedAt) / 1000);
  return Math.max(0, DRIVE_TOKEN_LIFETIME_SEC - elapsedSec);
}

export async function googleDriveSignOut(): Promise<void> {
  cachedAccessToken = null;
  tokenObtainedAt = null;
  await auth.signOut();
}

function escapeDriveQuery(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export function isDriveFolder(file: DriveFileEntry): boolean {
  return file.mimeType === 'application/vnd.google-apps.folder';
}

export function isGoogleSheet(file: DriveFileEntry): boolean {
  return file.mimeType === 'application/vnd.google-apps.spreadsheet';
}

export function isGoogleDoc(file: DriveFileEntry): boolean {
  return file.mimeType === 'application/vnd.google-apps.document';
}

export function inferDriveFileExt(file: DriveFileEntry): string {
  if (isGoogleSheet(file)) return 'csv';
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (['csv', 'tsv', 'txt', 'json', 'jsonl', 'ndjson'].includes(ext)) return ext;
  if (file.mimeType === 'text/csv') return 'csv';
  if (file.mimeType === 'text/tab-separated-values') return 'tsv';
  if (file.mimeType === 'application/json') return 'json';
  if (file.mimeType === 'text/plain') return 'txt';
  return 'csv';
}

export async function listDriveFiles(params: {
  folderId?: string;
  searchQuery?: string;
  showAllFiles?: boolean;
  pageToken?: string;
}): Promise<{ files: DriveFileEntry[]; nextPageToken?: string }> {
  const token = getGoogleDriveToken();
  if (!token) throw new DriveAuthError();

  const clauses: string[] = ['trashed = false'];
  const qText = (params.searchQuery || '').trim();

  if (qText) {
    clauses.push(`name contains '${escapeDriveQuery(qText)}'`);
  } else {
    const parent = params.folderId || 'root';
    clauses.push(`'${escapeDriveQuery(parent)}' in parents`);
  }

  if (!params.showAllFiles) {
    clauses.push(
      "(" +
        "mimeType = 'application/vnd.google-apps.folder' or " +
        "mimeType = 'application/vnd.google-apps.spreadsheet' or " +
        "mimeType = 'text/csv' or " +
        "mimeType = 'text/tab-separated-values' or " +
        "mimeType = 'application/json' or " +
        "mimeType = 'text/plain' or " +
        "name contains '.csv' or " +
        "name contains '.tsv' or " +
        "name contains '.txt' or " +
        "name contains '.json' or " +
        "name contains '.jsonl' or " +
        "name contains '.ndjson'" +
        ")"
    );
  }

  const url = new URL('https://www.googleapis.com/drive/v3/files');
  url.searchParams.set('q', clauses.join(' and '));
  url.searchParams.set('orderBy', 'folder,modifiedTime desc');
  url.searchParams.set('pageSize', '40');
  url.searchParams.set('fields', 'nextPageToken,files(id,name,mimeType,size,modifiedTime)');
  url.searchParams.set('includeItemsFromAllDrives', 'true');
  url.searchParams.set('supportsAllDrives', 'true');
  if (params.pageToken) {
    url.searchParams.set('pageToken', params.pageToken);
  }

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.status === 401) {
    cachedAccessToken = null;
    throw new DriveAuthError();
  }
  if (!res.ok) {
    throw await parseDriveApiError(res, 'Google Drive error');
  }

  const data = (await res.json()) as {
    files?: DriveFileEntry[];
    nextPageToken?: string;
  };
  return {
    files: data.files || [],
    nextPageToken: data.nextPageToken,
  };
}

export async function findDriveFolderByName(folderName: string): Promise<DriveFileEntry | null> {
  const token = getGoogleDriveToken();
  if (!token) throw new DriveAuthError();

  const q = `trashed = false and mimeType = 'application/vnd.google-apps.folder' and name = '${escapeDriveQuery(folderName)}'`;
  const url = new URL('https://www.googleapis.com/drive/v3/files');
  url.searchParams.set('q', q);
  url.searchParams.set('pageSize', '5');
  url.searchParams.set('fields', 'files(id,name,mimeType,modifiedTime)');
  url.searchParams.set('includeItemsFromAllDrives', 'true');
  url.searchParams.set('supportsAllDrives', 'true');

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.status === 401) {
    cachedAccessToken = null;
    throw new DriveAuthError();
  }
  if (!res.ok) {
    throw await parseDriveApiError(res, `Could not locate folder "${folderName}"`);
  }
  const data = (await res.json()) as { files?: DriveFileEntry[] };
  return data.files?.[0] ?? null;
}

/**
 * Fetches a byte range from a Google Drive file (or exports a Google Sheet as CSV).
 * Uses HTTP Range so multi-GB recipe CSVs preview and test-import in seconds.
 */
export async function fetchDriveFileChunk(
  file: DriveFileEntry,
  startByte: number,
  endByte: number
): Promise<{ text: string; bytesReceived: number; totalBytes: number; isEnd: boolean }> {
  const token = getGoogleDriveToken();
  if (!token) throw new DriveAuthError();

  if (isGoogleSheet(file) || isGoogleDoc(file)) {
    const exportMime = isGoogleDoc(file) ? 'text/plain' : 'text/csv';
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}/export?mimeType=${encodeURIComponent(exportMime)}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (res.status === 401) {
      cachedAccessToken = null;
      throw new DriveAuthError();
    }
    if (!res.ok) {
      throw await parseDriveApiError(res, 'Could not export Google file');
    }
    const text = await res.text();
    return {
      text,
      bytesReceived: text.length,
      totalBytes: text.length,
      isEnd: true,
    };
  }

  const knownSize = file.size ? Number(file.size) : 0;
  const clampedEnd = knownSize > 0 ? Math.min(endByte, Math.max(0, knownSize - 1)) : endByte;
  const rangeUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`;

  let res: Response | null = null;
  let lastNetworkErr: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const activeToken = getGoogleDriveToken();
    if (!activeToken) throw new DriveAuthError();
    try {
      res = await fetch(rangeUrl, {
        headers: {
          Authorization: `Bearer ${activeToken}`,
          Range: `bytes=${startByte}-${clampedEnd}`,
        },
      });
      if (res.status === 401) {
        cachedAccessToken = null;
        tokenObtainedAt = null;
        throw new DriveAuthError();
      }
      if (
        (res.status === 429 || res.status === 500 || res.status === 502 || res.status === 503 || res.status === 504) &&
        attempt < 2
      ) {
        await new Promise((r) => setTimeout(r, 1200 * Math.pow(2, attempt)));
        continue;
      }
      break;
    } catch (err) {
      if (err instanceof DriveAuthError) throw err;
      lastNetworkErr = err;
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 1200 * Math.pow(2, attempt)));
        continue;
      }
      throw lastNetworkErr;
    }
  }

  if (!res) {
    throw lastNetworkErr instanceof Error ? lastNetworkErr : new Error('Could not read Google Drive file.');
  }
  if (res.status === 416) {
    return { text: '', bytesReceived: 0, totalBytes: knownSize, isEnd: true };
  }
  if (!res.ok) {
    throw await parseDriveApiError(res, 'Could not read Google Drive file');
  }

  const buffer = await res.arrayBuffer();
  const text = new TextDecoder('utf-8').decode(buffer);
  const bytesReceived = buffer.byteLength;

  // Parse Content-Range: bytes 0-131071/5000000
  const contentRange = res.headers.get('Content-Range') || '';
  const match = /bytes\s+\d+-(\d+)\/(\d+|\*)/.exec(contentRange);
  let totalBytes = knownSize;
  let isEnd = false;

  if (match) {
    const rangeEnd = Number(match[1]);
    if (match[2] !== '*') {
      totalBytes = Number(match[2]);
      isEnd = rangeEnd + 1 >= totalBytes;
    } else {
      isEnd = bytesReceived < endByte - startByte + 1;
    }
  } else if (res.status === 200) {
    totalBytes = bytesReceived;
    isEnd = true;
  } else {
    isEnd = knownSize > 0 ? startByte + bytesReceived >= knownSize : bytesReceived === 0;
  }

  return { text, bytesReceived, totalBytes, isEnd };
}
