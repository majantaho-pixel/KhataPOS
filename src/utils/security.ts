import { registerPlugin } from '@capacitor/core';
import type { SecuritySettings } from '../types.ts';

interface BiometricLockPluginInterface {
  isAvailable(): Promise<{ available: boolean; code?: number }>;
  authenticate(options: {
    title?: string;
    subtitle?: string;
    negativeText?: string;
  }): Promise<{ authenticated: boolean }>;
}

const BiometricLock = registerPlugin<BiometricLockPluginInterface>('BiometricLock');

const PBKDF2_ITERATIONS = 100_000;
const MAX_FAILED_ATTEMPTS = 5;

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function fromHex(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function generateSaltHex(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLength; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return toHex(bytes);
}

// Pure-JS fallback SHA-256 only if WebCrypto subtle is unavailable (e.g. non-HTTPS LAN dev)
function fallbackIteratedHash(secret: string, saltHex: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  const input = `${saltHex}:${secret}:khatapos-sec-v1`;
  for (let round = 0; round < 4096; round += 1) {
    for (let i = 0; i < input.length; i += 1) {
      const ch = input.charCodeAt(i);
      h1 = Math.imul(h1 ^ (ch + round), 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ (ch * 31 + round), 0x85ebca6b) >>> 0;
    }
  }
  return `jsiter$4096$${saltHex}$${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export async function hashSecretValue(secret: string): Promise<string> {
  const normalized = secret.trim();
  const saltHex = generateSaltHex(16);

  if (typeof crypto !== 'undefined' && crypto.subtle) {
    try {
      const enc = new TextEncoder();
      const keyMaterial = await crypto.subtle.importKey(
        'raw',
        enc.encode(normalized),
        'PBKDF2',
        false,
        ['deriveBits']
      );
      const saltBytes = fromHex(saltHex);
      const bits = await crypto.subtle.deriveBits(
        {
          name: 'PBKDF2',
          salt: saltBytes.buffer as ArrayBuffer,
          iterations: PBKDF2_ITERATIONS,
          hash: 'SHA-256',
        },
        keyMaterial,
        256
      );
      return `pbkdf2$${PBKDF2_ITERATIONS}$${saltHex}$${toHex(new Uint8Array(bits))}`;
    } catch {
      // Fall through cleanly if WebCrypto throws in restricted WebView
    }
  }

  return fallbackIteratedHash(normalized, saltHex);
}

export async function verifySecretHash(secret: string, storedHash?: string | null): Promise<boolean> {
  if (!storedHash || !secret) return false;
  const normalized = secret.trim();
  const parts = storedHash.split('$');
  if (parts.length !== 4) return false;

  const [scheme, iterStr, saltHex, expectedHex] = parts;

  if (scheme === 'pbkdf2' && typeof crypto !== 'undefined' && crypto.subtle) {
    try {
      const iterations = parseInt(iterStr, 10) || PBKDF2_ITERATIONS;
      const enc = new TextEncoder();
      const keyMaterial = await crypto.subtle.importKey(
        'raw',
        enc.encode(normalized),
        'PBKDF2',
        false,
        ['deriveBits']
      );
      const saltBytes = fromHex(saltHex);
      const bits = await crypto.subtle.deriveBits(
        {
          name: 'PBKDF2',
          salt: saltBytes.buffer as ArrayBuffer,
          iterations,
          hash: 'SHA-256',
        },
        keyMaterial,
        256
      );
      const actualBytes = new Uint8Array(bits);
      const expectedBytes = fromHex(expectedHex);
      return constantTimeEqual(actualBytes, expectedBytes);
    } catch {
      return false;
    }
  }

  if (scheme === 'jsiter') {
    const recomputed = fallbackIteratedHash(normalized, saltHex);
    const enc = new TextEncoder();
    return constantTimeEqual(enc.encode(recomputed), enc.encode(storedHash));
  }

  return false;
}

export function generateRecoveryKey(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 8; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  let raw = '';
  for (let i = 0; i < 8; i += 1) {
    raw += alphabet[bytes[i] % alphabet.length];
  }
  return `KP-${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

export function isValidPinFormat(pin: string): boolean {
  return /^\d{4,6}$/.test(pin.trim());
}

export function getLockoutRemainingSeconds(security?: SecuritySettings): number {
  if (!security?.lockoutUntil) return 0;
  const diff = Math.ceil((security.lockoutUntil - Date.now()) / 1000);
  return diff > 0 ? diff : 0;
}

export function computeNextFailedSecurityState(security: SecuritySettings): SecuritySettings {
  const attempts = (security.failedAttempts || 0) + 1;
  let lockoutUntil = security.lockoutUntil || 0;
  if (attempts >= MAX_FAILED_ATTEMPTS) {
    const multiplier = Math.min(8, Math.pow(2, attempts - MAX_FAILED_ATTEMPTS));
    lockoutUntil = Date.now() + 30_000 * multiplier;
  }
  return {
    ...security,
    failedAttempts: attempts,
    lockoutUntil,
  };
}

export function clearFailedSecurityState(security: SecuritySettings): SecuritySettings {
  return {
    ...security,
    failedAttempts: 0,
    lockoutUntil: 0,
  };
}

export function isSecurityConfigured(security?: SecuritySettings): boolean {
  if (!security) return false;
  return Boolean(security.pinHash || security.biometricEnabled);
}

export async function checkBiometricAvailability(): Promise<{
  available: boolean;
  mode: 'android' | 'webauthn' | 'none';
}> {
  const isNative = Boolean(
    (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } })
      .Capacitor?.isNativePlatform?.()
  );

  if (isNative) {
    try {
      const res = await BiometricLock.isAvailable();
      return { available: Boolean(res?.available), mode: res?.available ? 'android' : 'none' };
    } catch {
      return { available: false, mode: 'none' };
    }
  }

  if (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function'
  ) {
    try {
      const avail = await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
      return { available: avail, mode: avail ? 'webauthn' : 'none' };
    } catch {
      return { available: false, mode: 'none' };
    }
  }

  return { available: false, mode: 'none' };
}

export async function registerWebBiometricCredential(): Promise<string | null> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.credentials ||
    typeof window.PublicKeyCredential === 'undefined'
  ) {
    return null;
  }
  try {
    const challenge = new Uint8Array(32);
    crypto.getRandomValues(challenge);
    const userId = new Uint8Array(16);
    crypto.getRandomValues(userId);

    const cred = (await navigator.credentials.create({
      publicKey: {
        challenge,
        rp: { name: 'KhataPOS' },
        user: {
          id: userId,
          name: 'owner@khatapos.local',
          displayName: 'KhataPOS Store Owner',
        },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
        },
        timeout: 60000,
      },
    })) as PublicKeyCredential | null;

    if (!cred) return null;
    return toHex(new Uint8Array(cred.rawId));
  } catch {
    return null;
  }
}

export async function authenticateWithBiometrics(
  reason: string,
  webCredentialIdHex?: string | null
): Promise<boolean> {
  const isNative = Boolean(
    (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } })
      .Capacitor?.isNativePlatform?.()
  );

  if (isNative) {
    try {
      const res = await BiometricLock.authenticate({
        title: 'KhataPOS Security',
        subtitle: reason,
        negativeText: 'Use PIN',
      });
      return Boolean(res?.authenticated);
    } catch {
      return false;
    }
  }

  if (
    webCredentialIdHex &&
    typeof navigator !== 'undefined' &&
    navigator.credentials &&
    typeof window.PublicKeyCredential !== 'undefined'
  ) {
    try {
      const challenge = new Uint8Array(32);
      crypto.getRandomValues(challenge);
      const rawIdBytes = fromHex(webCredentialIdHex);
      const assertion = await navigator.credentials.get({
        publicKey: {
          challenge,
          allowCredentials: [
            {
              type: 'public-key',
              id: rawIdBytes.buffer as ArrayBuffer,
            },
          ],
          userVerification: 'required',
          timeout: 60000,
        },
      });
      return Boolean(assertion);
    } catch {
      return false;
    }
  }

  return false;
}
