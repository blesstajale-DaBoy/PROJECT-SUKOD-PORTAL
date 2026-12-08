import type { FullWorkspacePayload } from './cloudSyncService';

export interface WorkspaceSyncEnvelope {
  initialized: boolean;
  revision: number;
  updatedAt: string;
  updatedByClientId?: string;
  fingerprint?: string;
  baselineVersion?: string;
  payload: FullWorkspacePayload | null;
}

export interface RemoteWorkspaceUpdate {
  revision: number;
  updatedAt: string;
  fingerprint: string;
  payload: FullWorkspacePayload;
  source: 'sse' | 'broadcast' | 'storage' | 'poll';
}

const BROADCAST_CHANNEL_NAME = 'sukod_portal_realtime_sync_v3';
export const SYNC_META_STORAGE_KEY = 'sukod_portal_sync_meta_v3';

const TAB_CLIENT_ID = `tab-${Date.now().toString(36)}-${Math.random()
  .toString(36)
  .slice(2, 9)}`;

export function getRealtimeClientId(): string {
  return TAB_CLIENT_ID;
}

/**
 * Fast, deterministic FNV-1a 64-bit-ish dual hash over serialized workspace state.
 * Used to avoid redundant writes and prevent remote-update echo loops.
 */
export function computeWorkspaceFingerprint(payload: FullWorkspacePayload): string {
  const json = JSON.stringify(payload);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < json.length; i++) {
    const ch = json.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((h1 >>> 0) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${json.length.toString(36)}-${(h1 >>> 0).toString(36)}-${(h2 >>> 0).toString(36)}`;
}

export function saveLocalSyncMeta(meta: {
  revision: number;
  updatedAt: string;
  fingerprint: string;
  clientId: string;
}): void {
  try {
    localStorage.setItem(SYNC_META_STORAGE_KEY, JSON.stringify(meta));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadLocalSyncMeta(): {
  revision: number;
  updatedAt: string;
  fingerprint: string;
  clientId: string;
} | null {
  try {
    const raw = localStorage.getItem(SYNC_META_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      revision?: number;
      updatedAt?: string;
      fingerprint?: string;
      clientId?: string;
    };
    if (!parsed || typeof parsed.fingerprint !== 'string') return null;
    return {
      revision: typeof parsed.revision === 'number' ? parsed.revision : 0,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
      fingerprint: parsed.fingerprint,
      clientId: typeof parsed.clientId === 'string' ? parsed.clientId : '',
    };
  } catch {
    return null;
  }
}

let lastWorkspaceFetchError: string | null = null;

export function getLastWorkspaceFetchError(): string | null {
  return lastWorkspaceFetchError;
}

export async function fetchServerWorkspaceState(
  timeoutMs = 30_000
): Promise<WorkspaceSyncEnvelope | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch('/api/workspace/state', {
      method: 'GET',
      cache: 'no-store',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    const finalUrl = (response.url || '').toLowerCase();
    const isAiStudioPreviewHost =
      typeof window !== 'undefined' &&
      window.location.hostname.toLowerCase().startsWith('ais-dev-');
    const redirectedToAuthGate =
      finalUrl.includes('__cookie_check') ||
      finalUrl.includes('accounts.google.com') ||
      finalUrl.includes('/servicelogin');

    if (redirectedToAuthGate) {
      lastWorkspaceFetchError = isAiStudioPreviewHost
        ? 'This AI Studio Preview link only syncs inside your signed-in AI Studio browser. Open your live Vercel or Published portal URL on other devices and browsers.'
        : 'The sync server redirected to a sign-in page. Open the public live portal link instead of a private preview link.';
      return null;
    }

    if (!response.ok) {
      let serverMsg = '';
      try {
        const ctErr = response.headers.get('content-type') || '';
        if (ctErr.includes('application/json')) {
          const parsedErr = (await response.json()) as { error?: string };
          if (typeof parsedErr?.error === 'string' && parsedErr.error.trim()) {
            serverMsg = parsedErr.error.trim();
          }
        }
      } catch {
        // Ignore non-JSON error body
      }
      lastWorkspaceFetchError =
        serverMsg ||
        (response.status === 404
          ? 'The live sync API was not found (HTTP 404). Push the latest code to GitHub so Vercel redeploys the /api server.'
          : response.status >= 500
            ? `The live sync server returned an error (HTTP ${response.status}). Check your Vercel deployment and database environment variable.`
            : `Unable to load shared portal data (HTTP ${response.status}).`);
      return null;
    }
    const ct = response.headers.get('content-type') || '';
    if (!ct.includes('application/json')) {
      lastWorkspaceFetchError = isAiStudioPreviewHost
        ? 'This AI Studio Preview link cannot be accessed from an unsigned browser. Open your live Vercel or Published portal link on other devices.'
        : 'The live sync API returned an HTML page instead of portal data. Push the latest code to GitHub and redeploy on Vercel.';
      return null;
    }
    lastWorkspaceFetchError = null;
    return (await response.json()) as WorkspaceSyncEnvelope;
  } catch (err) {
    const isAbort = err instanceof DOMException && err.name === 'AbortError';
    lastWorkspaceFetchError = isAbort
      ? 'Connection to the shared cloud server timed out. Click Cloud Synced to retry.'
      : 'Could not connect to the shared cloud server. Check your internet connection and click Cloud Synced to retry.';
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function sendWorkspaceSaveRequest(
  method: 'POST' | 'PUT',
  payload: FullWorkspacePayload,
  fingerprint: string,
  keepalive: boolean,
  timeoutMs: number
): Promise<{
  ok: boolean;
  revision?: number;
  updatedAt?: string;
  status?: number;
  error?: string;
  retryable?: boolean;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch('/api/workspace/state', {
      method,
      keepalive,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        clientId: TAB_CLIENT_ID,
        fingerprint,
        payload,
      }),
    });
    const ct = response.headers.get('content-type') || '';
    const isJson = ct.includes('application/json');
    const data = isJson
      ? ((await response.json().catch(() => null)) as {
          ok?: boolean;
          revision?: number;
          updatedAt?: string;
          error?: string;
        } | null)
      : null;

    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error:
          data?.error ||
          (response.status === 404
            ? 'Shared portal server is not reachable yet. Please refresh or republish.'
            : response.status === 413
              ? 'Workspace data exceeds maximum sync size.'
              : `Sync server returned HTTP ${response.status}.`),
        retryable: response.status === 405 || response.status >= 500 || response.status === 408,
      };
    }

    if (!data || !data.ok) {
      return {
        ok: false,
        status: response.status,
        error: data?.error || 'Unexpected response while saving changes.',
        retryable: true,
      };
    }

    return {
      ok: true,
      revision: data.revision,
      updatedAt: data.updatedAt,
      status: response.status,
    };
  } catch (err) {
    const isAbort = err instanceof DOMException && err.name === 'AbortError';
    return {
      ok: false,
      error: isAbort
        ? 'Cloud server took too long to respond while waking up. Retrying...'
        : 'Network interruption while saving changes.',
      retryable: true,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function pushServerWorkspaceState(
  payload: FullWorkspacePayload,
  fingerprint: string,
  options?: { keepalive?: boolean; timeoutMs?: number }
): Promise<{ ok: boolean; revision?: number; updatedAt?: string; error?: string }> {
  const keepalive = Boolean(options?.keepalive);
  const timeoutMs = options?.timeoutMs ?? 30_000;

  // Use POST first (universally permitted across school/mobile proxies), falling back to PUT or retrying once on cold start
  const first = await sendWorkspaceSaveRequest('POST', payload, fingerprint, keepalive, timeoutMs);
  if (first.ok) {
    return { ok: true, revision: first.revision, updatedAt: first.updatedAt };
  }

  if (first.status === 405 || first.status === 404) {
    const putFallback = await sendWorkspaceSaveRequest(
      'PUT',
      payload,
      fingerprint,
      keepalive,
      timeoutMs
    );
    if (putFallback.ok) {
      return { ok: true, revision: putFallback.revision, updatedAt: putFallback.updatedAt };
    }
    return { ok: false, error: putFallback.error || first.error };
  }

  if (first.retryable && !keepalive) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const retry = await sendWorkspaceSaveRequest(
      'POST',
      payload,
      fingerprint,
      false,
      timeoutMs
    );
    if (retry.ok) {
      return { ok: true, revision: retry.revision, updatedAt: retry.updatedAt };
    }
    return { ok: false, error: retry.error || first.error };
  }

  return { ok: false, error: first.error };
}

export function sendWorkspaceBeacon(
  payload: FullWorkspacePayload,
  fingerprint: string
): boolean {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.sendBeacon !== 'function') {
      return false;
    }
    const body = JSON.stringify({
      clientId: TAB_CLIENT_ID,
      fingerprint,
      payload,
    });
    const blob = new Blob([body], { type: 'application/json' });
    return navigator.sendBeacon('/api/workspace/beacon', blob);
  } catch {
    return false;
  }
}

export function broadcastWorkspaceToLocalTabs(
  payload: FullWorkspacePayload,
  fingerprint: string,
  revision: number
): void {
  if (typeof window === 'undefined') return;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      channel.postMessage({
        type: 'workspace_update',
        clientId: TAB_CLIENT_ID,
        revision,
        updatedAt: new Date().toISOString(),
        fingerprint,
        payload,
      });
      channel.close();
    }
  } catch {
    // Ignore BroadcastChannel unavailability in restricted iframes
  }
}

export function subscribeRealtimeWorkspace(options: {
  getLocalFingerprint: () => string;
  getLocalRevision: () => number;
  readLocalStorageWorkspace: () => FullWorkspacePayload | null;
  onRemoteUpdate: (update: RemoteWorkspaceUpdate) => void;
}): () => void {
  let closed = false;
  let eventSource: EventSource | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectDelayMs = 3000;
  let channel: BroadcastChannel | null = null;

  const pullLatestFromServer = async (source: 'sse' | 'poll') => {
    if (closed) return;
    const envelope = await fetchServerWorkspaceState();
    if (!envelope || !envelope.initialized || !envelope.payload) return;
    const remoteFp =
      envelope.fingerprint || computeWorkspaceFingerprint(envelope.payload);
    if (remoteFp === options.getLocalFingerprint()) return;
    options.onRemoteUpdate({
      revision: envelope.revision,
      updatedAt: envelope.updatedAt || new Date().toISOString(),
      fingerprint: remoteFp,
      payload: envelope.payload,
      source,
    });
  };

  // 1. Live Server-Sent Events (SSE) stream with gentle backoff for serverless hosts
  const connectStream = () => {
    if (closed || typeof EventSource === 'undefined') return;
    try {
      const url = `/api/workspace/stream?clientId=${encodeURIComponent(TAB_CLIENT_ID)}`;
      const es = new EventSource(url, { withCredentials: true });
      eventSource = es;

      es.onopen = () => {
        reconnectDelayMs = 3000;
      };

      es.onmessage = (event) => {
        if (closed) return;
        try {
          const msg = JSON.parse(event.data) as {
            type?: string;
            revision?: number;
            updatedAt?: string;
            clientId?: string;
            fingerprint?: string;
            payload?: FullWorkspacePayload;
          };

          if (msg.type === 'connected') {
            if (
              typeof msg.revision === 'number' &&
              msg.revision > options.getLocalRevision() &&
              msg.fingerprint &&
              msg.fingerprint !== options.getLocalFingerprint()
            ) {
              void pullLatestFromServer('sse');
            }
            return;
          }

          if (msg.type === 'workspace_update' && msg.payload) {
            if (msg.clientId === TAB_CLIENT_ID) return;
            const fp = msg.fingerprint || computeWorkspaceFingerprint(msg.payload);
            if (fp === options.getLocalFingerprint()) return;
            options.onRemoteUpdate({
              revision: typeof msg.revision === 'number' ? msg.revision : options.getLocalRevision() + 1,
              updatedAt: msg.updatedAt || new Date().toISOString(),
              fingerprint: fp,
              payload: msg.payload,
              source: 'sse',
            });
          }
        } catch {
          // Ignore malformed keepalive frames
        }
      };

      es.onerror = () => {
        es.close();
        if (eventSource === es) eventSource = null;
        if (!closed) {
          reconnectTimer = setTimeout(() => {
            reconnectDelayMs = Math.min(Math.round(reconnectDelayMs * 2), 60_000);
            connectStream();
          }, reconnectDelayMs);
        }
      };
    } catch {
      // EventSource not available; visibility/online polling still keeps data fresh
    }
  };

  connectStream();

  // 2. Instant same-browser cross-tab sync via BroadcastChannel
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      channel.onmessage = (ev: MessageEvent) => {
        if (closed) return;
        const msg = ev.data as {
          type?: string;
          clientId?: string;
          revision?: number;
          updatedAt?: string;
          fingerprint?: string;
          payload?: FullWorkspacePayload;
        };
        if (msg?.type !== 'workspace_update' || !msg.payload) return;
        if (msg.clientId === TAB_CLIENT_ID) return;
        const fp = msg.fingerprint || computeWorkspaceFingerprint(msg.payload);
        if (fp === options.getLocalFingerprint()) return;
        options.onRemoteUpdate({
          revision: typeof msg.revision === 'number' ? msg.revision : options.getLocalRevision(),
          updatedAt: msg.updatedAt || new Date().toISOString(),
          fingerprint: fp,
          payload: msg.payload,
          source: 'broadcast',
        });
      };
    }
  } catch {
    channel = null;
  }

  // 3. Cross-tab localStorage event fallback (Safari / iOS WebViews)
  const handleStorageEvent = (ev: StorageEvent) => {
    if (closed || ev.key !== SYNC_META_STORAGE_KEY || !ev.newValue) return;
    try {
      const meta = JSON.parse(ev.newValue) as {
        clientId?: string;
        fingerprint?: string;
        revision?: number;
        updatedAt?: string;
      };
      if (meta.clientId === TAB_CLIENT_ID) return;
      if (meta.fingerprint && meta.fingerprint === options.getLocalFingerprint()) return;
      const snapshot = options.readLocalStorageWorkspace();
      if (!snapshot) return;
      const fp = meta.fingerprint || computeWorkspaceFingerprint(snapshot);
      if (fp === options.getLocalFingerprint()) return;
      options.onRemoteUpdate({
        revision: typeof meta.revision === 'number' ? meta.revision : options.getLocalRevision(),
        updatedAt: meta.updatedAt || new Date().toISOString(),
        fingerprint: fp,
        payload: snapshot,
        source: 'storage',
      });
    } catch {
      // Ignore storage parse issues
    }
  };
  window.addEventListener('storage', handleStorageEvent);

  // 4. Auto-pull fresh updates when returning to tab or coming back online
  const handleVisibilityOrOnline = () => {
    if (document.visibilityState === 'visible') {
      void pullLatestFromServer('poll');
      if (!eventSource) {
        connectStream();
      }
    }
  };
  document.addEventListener('visibilitychange', handleVisibilityOrOnline);
  window.addEventListener('online', handleVisibilityOrOnline);

  return () => {
    closed = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (eventSource) eventSource.close();
    if (channel) channel.close();
    window.removeEventListener('storage', handleStorageEvent);
    document.removeEventListener('visibilitychange', handleVisibilityOrOnline);
    window.removeEventListener('online', handleVisibilityOrOnline);
  };
}
