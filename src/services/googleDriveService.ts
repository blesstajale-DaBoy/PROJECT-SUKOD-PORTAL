import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type Unsubscribe,
  type User,
} from 'firebase/auth';
import { auth } from '../firebase';

export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.readonly'] as const;

const driveProvider = new GoogleAuthProvider();
DRIVE_SCOPES.forEach((scope) => driveProvider.addScope(scope));
driveProvider.setCustomParameters({ prompt: 'select_account' });

// CRITICAL SECURITY REQUIREMENT:
// Store the Google OAuth access token strictly in memory ONLY (never localStorage or sessionStorage).
let cachedDriveAccessToken: string | null = null;
let cachedDriveUserEmail: string | null = null;
let cachedDriveUserName: string | null = null;

export interface DriveAuthState {
  connected: boolean;
  accessToken: string | null;
  userEmail: string | null;
  userName: string | null;
}

export interface GoogleDriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  size?: string;
  webViewLink?: string;
  formatLabel: string;
}

export interface GoogleDriveDownloadResult {
  fileId: string;
  fileName: string;
  mimeType: string;
  buffer: ArrayBuffer;
  fileBase64: string;
}

export function getDriveAuthState(): DriveAuthState {
  return {
    connected: Boolean(cachedDriveAccessToken),
    accessToken: cachedDriveAccessToken,
    userEmail: cachedDriveUserEmail,
    userName: cachedDriveUserName,
  };
}

export function getDriveAccessToken(): string | null {
  return cachedDriveAccessToken;
}

export function clearDriveAccessToken(): void {
  cachedDriveAccessToken = null;
  cachedDriveUserEmail = null;
  cachedDriveUserName = null;
}

/**
 * Watches Firebase Auth state so any sign-out immediately clears the in-memory Drive token.
 */
export function subscribeDriveAuthReset(
  onReset: (state: DriveAuthState) => void
): Unsubscribe {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (!user) {
      clearDriveAccessToken();
      onReset(getDriveAuthState());
    } else if (cachedDriveAccessToken && !cachedDriveUserEmail && user.email) {
      cachedDriveUserEmail = user.email;
      cachedDriveUserName = user.displayName || user.email;
      onReset(getDriveAuthState());
    }
  });
}

/**
 * Initiates client-side Google OAuth popup requesting read-only Google Drive access.
 */
export async function connectGoogleDrive(): Promise<DriveAuthState> {
  const result = await signInWithPopup(auth, driveProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const token = credential?.accessToken ?? null;
  if (!token) {
    throw new Error(
      'Google did not return a Drive access token. Please try connecting Google Drive again and allow read-only Drive access.'
    );
  }
  cachedDriveAccessToken = token;
  cachedDriveUserEmail = result.user.email || null;
  cachedDriveUserName = result.user.displayName || result.user.email || 'Google Drive User';
  return getDriveAuthState();
}

export function disconnectGoogleDrive(): DriveAuthState {
  clearDriveAccessToken();
  return getDriveAuthState();
}

/**
 * Extracts a Google Drive / Docs / Sheets / Slides file ID from any standard share URL or raw ID.
 */
export function extractGoogleDriveFileId(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  // Allow pasting a raw 20+ character Google Drive File ID directly
  if (/^[a-zA-Z0-9_-]{20,}$/.test(trimmed)) {
    return trimmed;
  }

  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withProto);
    const pathMatch =
      parsed.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) ||
      parsed.pathname.match(/\/document\/d\/([a-zA-Z0-9_-]+)/) ||
      parsed.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/) ||
      parsed.pathname.match(/\/presentation\/d\/([a-zA-Z0-9_-]+)/) ||
      parsed.pathname.match(/\/d\/([a-zA-Z0-9_-]+)/);
    if (pathMatch?.[1]) return pathMatch[1];

    const idParam = parsed.searchParams.get('id');
    if (idParam && /^[a-zA-Z0-9_-]{10,}$/.test(idParam)) return idParam;
  } catch {
    // Fallback regex
    const m =
      trimmed.match(/\/d\/([a-zA-Z0-9_-]{10,})/) ||
      trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
    if (m?.[1]) return m[1];
  }
  return null;
}

export function getDriveFormatLabel(mimeType: string, fileName = ''): string {
  const lowerMime = (mimeType || '').toLowerCase();
  const lowerName = (fileName || '').toLowerCase();
  if (lowerMime === 'application/vnd.google-apps.document') return 'Google Doc';
  if (lowerMime === 'application/vnd.google-apps.spreadsheet') return 'Google Sheet';
  if (lowerMime === 'application/vnd.google-apps.presentation') return 'Google Slides';
  if (lowerMime === 'application/pdf' || lowerName.endsWith('.pdf')) return 'PDF';
  if (
    lowerMime.includes('wordprocessingml.document') ||
    lowerName.endsWith('.docx')
  ) {
    return 'DOCX';
  }
  if (lowerMime === 'application/msword' || lowerName.endsWith('.doc')) return 'DOC';
  if (
    lowerMime.includes('spreadsheetml') ||
    lowerMime.includes('ms-excel') ||
    lowerName.endsWith('.xlsx') ||
    lowerName.endsWith('.xls')
  ) {
    return 'XLSX';
  }
  if (lowerMime === 'text/csv' || lowerName.endsWith('.csv')) return 'CSV';
  if (lowerMime.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(lowerName)) {
    return lowerName.endsWith('.png') || lowerMime.includes('png') ? 'PNG' : 'JPG';
  }
  if (lowerMime.startsWith('text/') || lowerName.endsWith('.txt')) return 'TXT';
  return 'FILE';
}

const SUPPORTED_DRIVE_MIMES = [
  'application/pdf',
  'application/vnd.google-apps.document',
  'application/vnd.google-apps.spreadsheet',
  'application/vnd.google-apps.presentation',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'text/plain',
  'text/csv',
  'image/jpeg',
  'image/png',
];

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

async function handleDriveApiError(res: Response, fallbackMsg: string): Promise<never> {
  if (res.status === 401) {
    clearDriveAccessToken();
    throw new Error(
      'Your Google Drive session expired. Please click "Sign in with Google" to reconnect Google Drive.'
    );
  }
  let detail = '';
  try {
    const json = (await res.json()) as { error?: { message?: string } };
    detail = json?.error?.message || '';
  } catch {
    // ignore non-JSON body
  }
  if (res.status === 403) {
    throw new Error(
      detail ||
        'Access denied to this Google Drive file. Make sure your signed-in Google account has permission to view it.'
    );
  }
  if (res.status === 404) {
    throw new Error(
      'Google Drive file not found. Verify the file link or check that you signed in with the Google account that owns or has access to the file.'
    );
  }
  throw new Error(detail || `${fallbackMsg} (HTTP ${res.status})`);
}

/**
 * Lists recent questionnaire-compatible files from the authenticated teacher's Google Drive.
 */
export async function listGoogleDriveQuestionnaires(
  accessToken: string,
  searchQuery = ''
): Promise<GoogleDriveFileItem[]> {
  const mimeClause = SUPPORTED_DRIVE_MIMES.map((m) => `mimeType='${m}'`).join(' or ');
  const trimmedSearch = searchQuery.trim().replace(/'/g, "\\'");
  const qParts = ['trashed = false', `(${mimeClause})`];
  if (trimmedSearch) {
    qParts.push(`name contains '${trimmedSearch}'`);
  }

  const params = new URLSearchParams({
    q: qParts.join(' and '),
    pageSize: '30',
    orderBy: 'modifiedTime desc',
    fields: 'files(id,name,mimeType,modifiedTime,size,webViewLink)',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });

  const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    await handleDriveApiError(res, 'Could not list files from Google Drive');
  }

  const data = (await res.json()) as {
    files?: Array<{
      id: string;
      name: string;
      mimeType: string;
      modifiedTime?: string;
      size?: string;
      webViewLink?: string;
    }>;
  };

  return (data.files || []).map((f) => ({
    ...f,
    formatLabel: getDriveFormatLabel(f.mimeType, f.name),
  }));
}

/**
 * Downloads or exports a Google Drive file via the official Google Drive API v3:
 * - Google Docs -> files.export as DOCX (fallback TXT)
 * - Google Sheets -> files.export as XLSX
 * - Google Slides -> files.export as TXT
 * - Uploaded binary files (PDF, DOCX, DOC, XLSX, JPG, PNG, TXT) -> files.get?alt=media
 */
export async function downloadGoogleDriveFileViaApi(
  fileId: string,
  accessToken: string
): Promise<GoogleDriveDownloadResult> {
  const metaParams = new URLSearchParams({
    fields: 'id,name,mimeType,size',
    supportsAllDrives: 'true',
  });

  const metaRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?${metaParams.toString()}`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );

  if (!metaRes.ok) {
    await handleDriveApiError(metaRes, 'Could not inspect Google Drive file metadata');
  }

  const meta = (await metaRes.json()) as {
    id: string;
    name?: string;
    mimeType?: string;
  };

  const origName = meta.name || `Google_Drive_${fileId.slice(0, 8)}`;
  const origMime = (meta.mimeType || '').toLowerCase();

  let downloadUrl = '';
  let resolvedMime = origMime || 'application/octet-stream';
  let resolvedName = origName;
  let fallbackUrl = '';
  let fallbackMime = '';
  let fallbackName = origName;

  if (origMime === 'application/vnd.google-apps.document') {
    resolvedMime =
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    resolvedName = origName.toLowerCase().endsWith('.docx') ? origName : `${origName}.docx`;
    downloadUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      fileId
    )}/export?mimeType=${encodeURIComponent(resolvedMime)}`;
    fallbackMime = 'text/plain';
    fallbackName = `${origName}.txt`;
    fallbackUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      fileId
    )}/export?mimeType=${encodeURIComponent(fallbackMime)}`;
  } else if (origMime === 'application/vnd.google-apps.spreadsheet') {
    resolvedMime =
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    resolvedName = origName.toLowerCase().endsWith('.xlsx') ? origName : `${origName}.xlsx`;
    downloadUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      fileId
    )}/export?mimeType=${encodeURIComponent(resolvedMime)}`;
    fallbackMime = 'text/csv';
    fallbackName = `${origName}.csv`;
    fallbackUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      fileId
    )}/export?mimeType=${encodeURIComponent(fallbackMime)}`;
  } else if (origMime === 'application/vnd.google-apps.presentation') {
    resolvedMime = 'text/plain';
    resolvedName = `${origName}.txt`;
    downloadUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      fileId
    )}/export?mimeType=${encodeURIComponent(resolvedMime)}`;
  } else {
    downloadUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      fileId
    )}?alt=media&supportsAllDrives=true`;
  }

  let fileRes = await fetch(downloadUrl, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!fileRes.ok && fallbackUrl) {
    fileRes = await fetch(fallbackUrl, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (fileRes.ok) {
      resolvedMime = fallbackMime;
      resolvedName = fallbackName;
    }
  }

  if (!fileRes.ok) {
    await handleDriveApiError(fileRes, 'Could not download file from Google Drive');
  }

  const buffer = await fileRes.arrayBuffer();
  if (!buffer || buffer.byteLength === 0) {
    throw new Error('The selected Google Drive file is empty.');
  }

  return {
    fileId,
    fileName: resolvedName,
    mimeType: fileRes.headers.get('content-type') || resolvedMime,
    buffer,
    fileBase64: arrayBufferToBase64(buffer),
  };
}
