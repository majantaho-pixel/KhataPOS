import type { KiranaAppState } from '../types.ts';

export function isNativeCapacitorApp(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } })
      .Capacitor?.isNativePlatform?.()
  );
}

export function resolveApiBaseUrl(customServerUrl?: string): string {
  const trimmed = (customServerUrl || '').trim().replace(/\/+$/, '');
  if (trimmed) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.origin;
      }
    } catch {
      // ignore invalid URL and fall back
    }
  }

  if (typeof window !== 'undefined' && !isNativeCapacitorApp()) {
    const origin = window.location.origin;
    if (origin.startsWith('http://') || origin.startsWith('https://')) {
      return '';
    }
  }

  const envUrl = String(import.meta.env.VITE_PUBLIC_APP_URL || '').trim().replace(/\/+$/, '');
  return envUrl;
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
}

export async function syncStoreToCloud(state: KiranaAppState): Promise<CloudSyncResponse> {
  const url = buildApiUrl('/api/sync', state.cloudServerUrl);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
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
): Promise<{ token: string; shareUrl: string; createdAt: string }> {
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
