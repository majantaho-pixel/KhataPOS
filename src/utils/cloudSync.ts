import type { KiranaAppState, LedgerAttachment } from '../types.ts';

export function isNativeCapacitorApp(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } })
      .Capacitor?.isNativePlatform?.()
  );
}

function isLoopbackHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '::1';
}

export function isValidCloudServerUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') return true;
    // Allow HTTP only for local development/testing on loopback
    if (parsed.protocol === 'http:' && isLoopbackHostname(parsed.hostname)) return true;
    return false;
  } catch {
    return false;
  }
}

export function resolveApiBaseUrl(customServerUrl?: string): string {
  const trimmed = (customServerUrl || '').trim().replace(/\/+$/, '');
  if (trimmed) {
    try {
      const parsed = new URL(trimmed);
      if (
        parsed.protocol === 'https:' ||
        (parsed.protocol === 'http:' && isLoopbackHostname(parsed.hostname))
      ) {
        return parsed.origin;
      }
    } catch {
      // ignore invalid URL and fall back
    }
  }

  if (typeof window !== 'undefined' && !isNativeCapacitorApp()) {
    const origin = window.location.origin;
    if (origin.startsWith('https://') || origin.startsWith('http://localhost') || origin.startsWith('http://127.0.0.1')) {
      return '';
    }
  }

  const envUrl = String(import.meta.env.VITE_PUBLIC_APP_URL || '').trim().replace(/\/+$/, '');
  if (envUrl && isValidCloudServerUrl(envUrl)) {
    return envUrl;
  }
  return '';
}

export function buildApiUrl(path: string, customServerUrl?: string): string {
  const base = resolveApiBaseUrl(customServerUrl);
  return `${base}${path}`;
}

export function isCloudReachableFromRuntime(customServerUrl?: string): boolean {
  if (!isNativeCapacitorApp()) return true;
  return Boolean(resolveApiBaseUrl(customServerUrl));
}

export interface CloudSyncResponse {
  storeId: string;
  syncSecret?: string;
  lastSync: string;
  activeTokens: Record<string, string>;
  shareUrls: Record<string, string>;
  publicAppUrl: string;
  deduplicated?: boolean;
}

export function generateSyncIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `sync_${crypto.randomUUID()}`;
  }
  return `sync_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export async function syncStoreToCloud(state: KiranaAppState): Promise<CloudSyncResponse> {
  const url = buildApiUrl('/api/sync', state.cloudServerUrl);
  const idempotencyKey = state.pendingSyncKey || generateSyncIdempotencyKey();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Idempotency-Key': idempotencyKey,
  };
  if (state.storeId && state.syncSecret) {
    headers['X-Store-Id'] = state.storeId;
    headers['Authorization'] = `Bearer ${state.syncSecret}`;
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      shopName: state.shopName || '',
      sharingPreference: state.sharingPreference || 'whatsapp',
      customShareTemplate: state.customShareTemplate || '',
      products: state.products,
      bills: state.bills,
      customers: state.customers,
      idempotencyKey,
    }),
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody.error || `Sync failed (${res.status})`);
  }

  return res.json();
}

export async function requestCustomerShareLink(
  state: KiranaAppState,
  customerId: string,
  regenerate = false
): Promise<{ token: string; shareUrl: string; createdAt: string; expiresAt?: string }> {
  if (!state.storeId || !state.syncSecret) {
    throw new Error('Store must be synced online before generating a customer link');
  }
  const url = buildApiUrl(
    `/api/customers/${encodeURIComponent(customerId)}/share-link`,
    state.cloudServerUrl
  );
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Store-Id': state.storeId,
      Authorization: `Bearer ${state.syncSecret}`,
    },
    body: JSON.stringify({ regenerate }),
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody.error || `Unable to generate link (${res.status})`);
  }

  return res.json();
}

export async function revokeCustomerShareLink(
  state: KiranaAppState,
  customerId: string
): Promise<void> {
  if (!state.storeId || !state.syncSecret) return;
  const url = buildApiUrl(
    `/api/customers/${encodeURIComponent(customerId)}/share-link/revoke`,
    state.cloudServerUrl
  );
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Store-Id': state.storeId,
      Authorization: `Bearer ${state.syncSecret}`,
    },
  });
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody.error || `Unable to revoke link (${res.status})`);
  }
}

export async function clearCustomerKhataRemote(
  state: KiranaAppState,
  customerId: string
): Promise<void> {
  if (!state.storeId || !state.syncSecret) return;
  const url = buildApiUrl(
    `/api/customers/${encodeURIComponent(customerId)}/clear-khata`,
    state.cloudServerUrl
  );
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Store-Id': state.storeId,
      Authorization: `Bearer ${state.syncSecret}`,
    },
  });
  if (!res.ok && res.status !== 404) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody.error || `Unable to clear remote Khata (${res.status})`);
  }
}

export async function deleteCustomerRemote(
  state: KiranaAppState,
  customerId: string
): Promise<void> {
  if (!state.storeId || !state.syncSecret) return;
  const url = buildApiUrl(
    `/api/customers/${encodeURIComponent(customerId)}`,
    state.cloudServerUrl
  );
  const res = await fetch(url, {
    method: 'DELETE',
    headers: {
      'X-Store-Id': state.storeId,
      Authorization: `Bearer ${state.syncSecret}`,
    },
  });
  if (!res.ok && res.status !== 404) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody.error || `Unable to delete remote customer (${res.status})`);
  }
}

export async function syncAttachmentsToCloud(
  state: KiranaAppState,
  attachments: LedgerAttachment[]
): Promise<{ syncedIds: string[]; skippedIds: string[] }> {
  if (!state.storeId || !state.syncSecret || attachments.length === 0) {
    return { syncedIds: [], skippedIds: [] };
  }
  const url = buildApiUrl('/api/attachments/sync', state.cloudServerUrl);
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Store-Id': state.storeId,
      Authorization: `Bearer ${state.syncSecret}`,
    },
    body: JSON.stringify({ attachments }),
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody.error || `Attachment sync failed (${res.status})`);
  }

  return res.json();
}

export async function fetchAttachmentFromCloud(
  state: KiranaAppState,
  attachmentId: string
): Promise<LedgerAttachment | null> {
  if (!state.storeId || !state.syncSecret || !attachmentId) return null;
  const url = buildApiUrl(
    `/api/attachments/${encodeURIComponent(attachmentId)}`,
    state.cloudServerUrl
  );
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      'X-Store-Id': state.storeId,
      Authorization: `Bearer ${state.syncSecret}`,
    },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody.error || `Unable to load attachment (${res.status})`);
  }
  const body = (await res.json()) as { attachment?: LedgerAttachment };
  return body.attachment || null;
}

