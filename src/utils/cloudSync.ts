import type {
  Bill,
  Customer,
  KiranaAppState,
  LedgerAttachment,
  OwnerAccountProfile,
  OwnerDeviceInfo,
  Product,
  SharingPreference,
} from '../types.ts';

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
    if (
      origin.startsWith('https://') ||
      origin.startsWith('http://localhost') ||
      origin.startsWith('http://127.0.0.1')
    ) {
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

export interface CloudRestorePayload {
  storeId: string;
  shopName: string;
  sharingPreference: SharingPreference;
  customShareTemplate: string;
  lastSync: string;
  products: Product[];
  deletedProductIds: string[];
  bills: Bill[];
  customers: Customer[];
  activeTokens: Record<string, string>;
  attachments: LedgerAttachment[];
  account: Omit<OwnerAccountProfile, 'deviceId' | 'deviceName'> | null;
}

export interface AuthSessionResponse {
  ok: boolean;
  storeId: string;
  syncSecret: string;
  deviceId: string;
  deviceName: string;
  account: OwnerAccountProfile;
  recoveryKey?: string;
  restore: CloudRestorePayload;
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
      deletedProductIds: state.deletedProductIds || [],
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

export async function fetchCloudConfig(
  cloudServerUrl?: string
): Promise<{ publicAppUrl: string; smsConfigured: boolean }> {
  const url = buildApiUrl('/api/config', cloudServerUrl);
  const res = await fetch(url, { method: 'GET', cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Unable to read server configuration (${res.status})`);
  }
  const body = await res.json();
  return {
    publicAppUrl: String(body.publicAppUrl || ''),
    smsConfigured: Boolean(body.smsConfigured),
  };
}

export async function requestPhoneOtp(
  cloudServerUrl: string | undefined,
  phone: string,
  purpose: 'register' | 'login' | 'recover'
): Promise<{
  ok: boolean;
  challengeId: string;
  phoneE164: string;
  expiresAt: string;
  delivery: 'twilio' | 'webhook';
}> {
  const url = buildApiUrl('/api/auth/request-otp', cloudServerUrl);
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone, purpose }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body.error || `Unable to send OTP (${res.status})`);
  }
  return body;
}

export async function verifyPhoneOtpAndAuth(
  cloudServerUrl: string | undefined,
  params: {
    phone: string;
    challengeId: string;
    otp: string;
    purpose: 'register' | 'login' | 'recover';
    deviceName?: string;
    ownerName?: string;
    existingStoreId?: string;
    existingSyncSecret?: string;
  }
): Promise<AuthSessionResponse> {
  const url = buildApiUrl('/api/auth/verify-otp', cloudServerUrl);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (params.existingStoreId && params.existingSyncSecret) {
    headers['X-Store-Id'] = params.existingStoreId;
    headers['Authorization'] = `Bearer ${params.existingSyncSecret}`;
  }
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body.error || `OTP verification failed (${res.status})`);
  }
  return body;
}

export async function recoverAccountWithKeyRemote(
  cloudServerUrl: string | undefined,
  params: {
    phone: string;
    recoveryKey: string;
    deviceName?: string;
  }
): Promise<AuthSessionResponse> {
  const url = buildApiUrl('/api/auth/recover-key', cloudServerUrl);
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body.error || `Account recovery failed (${res.status})`);
  }
  return body;
}

export async function fetchFullStoreRestore(
  state: KiranaAppState
): Promise<CloudRestorePayload> {
  if (!state.storeId || !state.syncSecret) {
    throw new Error('Sign in or sync store first before restoring cloud data');
  }
  const url = buildApiUrl('/api/store/restore', state.cloudServerUrl);
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      'X-Store-Id': state.storeId,
      Authorization: `Bearer ${state.syncSecret}`,
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.restore) {
    throw new Error(body.error || `Unable to restore cloud store (${res.status})`);
  }
  return body.restore;
}

export async function listStoreDevicesRemote(
  state: KiranaAppState
): Promise<OwnerDeviceInfo[]> {
  if (!state.storeId || !state.syncSecret) return [];
  const url = buildApiUrl('/api/auth/devices', state.cloudServerUrl);
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      'X-Store-Id': state.storeId,
      Authorization: `Bearer ${state.syncSecret}`,
    },
  });
  if (!res.ok) return [];
  const body = await res.json().catch(() => ({}));
  return Array.isArray(body.devices) ? body.devices : [];
}

export async function revokeStoreDeviceRemote(
  state: KiranaAppState,
  deviceId: string
): Promise<OwnerDeviceInfo[]> {
  if (!state.storeId || !state.syncSecret) {
    throw new Error('Store session missing');
  }
  const url = buildApiUrl(
    `/api/auth/devices/${encodeURIComponent(deviceId)}/revoke`,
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
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body.error || `Unable to revoke device (${res.status})`);
  }
  return Array.isArray(body.devices) ? body.devices : [];
}

export async function logoutCurrentDeviceRemote(state: KiranaAppState): Promise<void> {
  if (!state.storeId || !state.syncSecret) return;
  const url = buildApiUrl('/api/auth/logout', state.cloudServerUrl);
  await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Store-Id': state.storeId,
      Authorization: `Bearer ${state.syncSecret}`,
    },
  }).catch(() => undefined);
}

export async function rotateRecoveryKeyRemote(state: KiranaAppState): Promise<string> {
  if (!state.storeId || !state.syncSecret) {
    throw new Error('Store authentication required');
  }
  const url = buildApiUrl('/api/auth/rotate-recovery-key', state.cloudServerUrl);
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Store-Id': state.storeId,
      Authorization: `Bearer ${state.syncSecret}`,
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.recoveryKey) {
    throw new Error(body.error || `Unable to rotate recovery key (${res.status})`);
  }
  return body.recoveryKey;
}

export async function deleteAccountRemote(state: KiranaAppState): Promise<void> {
  if (!state.storeId || !state.syncSecret) return;
  const url = buildApiUrl('/api/account', state.cloudServerUrl);
  const res = await fetch(url, {
    method: 'DELETE',
    headers: {
      'X-Store-Id': state.storeId,
      Authorization: `Bearer ${state.syncSecret}`,
    },
  });
  if (!res.ok && res.status !== 404) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Unable to delete account (${res.status})`);
  }
}

export async function createCloudSnapshotRemote(
  state: KiranaAppState
): Promise<{ fileName: string; sizeBytes: number; createdAt: string }> {
  if (!state.storeId || !state.syncSecret) {
    throw new Error('Sync your store online first before creating a cloud snapshot');
  }
  const url = buildApiUrl('/api/backup/snapshot', state.cloudServerUrl);
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Store-Id': state.storeId,
      Authorization: `Bearer ${state.syncSecret}`,
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.snapshot) {
    throw new Error(body.error || `Snapshot backup failed (${res.status})`);
  }
  return body.snapshot;
}

export async function deleteProductRemote(
  state: KiranaAppState,
  productId: string
): Promise<void> {
  if (!state.storeId || !state.syncSecret) return;
  const url = buildApiUrl(
    `/api/products/${encodeURIComponent(productId)}/delete`,
    state.cloudServerUrl
  );
  await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Store-Id': state.storeId,
      Authorization: `Bearer ${state.syncSecret}`,
    },
  }).catch(() => undefined);
}

export async function requestCustomerShareLink(
  state: KiranaAppState,
  customerId: string,
  regenerate = false
): Promise<{ token: string; shareUrl: string; createdAt: string; permanent?: boolean }> {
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
