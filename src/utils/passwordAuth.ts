const DEFAULT_INITIAL_PASSWORD = 'bnhs2026';
const PBKDF2_ITERATIONS = 100_000;
const PBKDF2_KEY_BYTES = 32;

export function isHashedPassword(value?: string): boolean {
  if (typeof value !== 'string') return false;
  return value.startsWith('pbkdf2$') || value.startsWith('scrypt$');
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function constantTimeEqualStrings(a: string, b: string): boolean {
  const lenA = a.length;
  const lenB = b.length;
  const maxLen = Math.max(lenA, lenB);
  let diff = lenA ^ lenB;
  for (let i = 0; i < maxLen; i++) {
    const codeA = i < lenA ? a.charCodeAt(i) : 0;
    const codeB = i < lenB ? b.charCodeAt(i) : 0;
    diff |= codeA ^ codeB;
  }
  return diff === 0;
}

async function derivePbkdf2Hex(password: string, saltHex: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API is unavailable in this browser context.');
  }
  const encoder = new TextEncoder();
  const keyMaterial = await subtle.importKey(
    'raw',
    encoder.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const derivedBits = await subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: encoder.encode(saltHex),
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    PBKDF2_KEY_BYTES * 8
  );
  return bytesToHex(new Uint8Array(derivedBits));
}

async function hashPasswordLocal(password: string): Promise<string> {
  const saltBytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(saltBytes);
  const saltHex = bytesToHex(saltBytes);
  const derivedHex = await derivePbkdf2Hex(password, saltHex);
  return `pbkdf2$${saltHex}$${derivedHex}`;
}

async function verifyPasswordLocal(
  password: string,
  storedHash?: string,
  fallbackPlain?: string
): Promise<{ valid: boolean; error?: string }> {
  if (typeof storedHash === 'string' && storedHash.startsWith('pbkdf2$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 3) return { valid: false };
    const [, saltHex, expectedHex] = parts;
    if (!saltHex || !expectedHex) return { valid: false };
    try {
      const derivedHex = await derivePbkdf2Hex(password, saltHex);
      return { valid: constantTimeEqualStrings(derivedHex, expectedHex) };
    } catch {
      return { valid: false };
    }
  }

  if (typeof storedHash === 'string' && storedHash.startsWith('scrypt$')) {
    return {
      valid: false,
      error:
        'This account password was encrypted with an older server-only format. Please use "Change Password" or sign in while connected to the backend server.',
    };
  }

  const target =
    typeof fallbackPlain === 'string' && fallbackPlain.length > 0
      ? fallbackPlain
      : DEFAULT_INITIAL_PASSWORD;
  return { valid: constantTimeEqualStrings(password, target) };
}

function isJsonResponse(res: Response): boolean {
  const contentType = res.headers.get('content-type') || '';
  return contentType.toLowerCase().includes('application/json');
}

export async function verifyPortalPassword(params: {
  password: string;
  passwordHash?: string;
  fallbackPlain?: string;
}): Promise<{ valid: boolean; error?: string }> {
  const { password, passwordHash, fallbackPlain } = params;
  if (!password || password.length > 128) {
    return { valid: false, error: 'Please enter your password.' };
  }

  try {
    const res = await fetch('/api/auth/verify-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password, passwordHash, fallbackPlain }),
    });
    if (isJsonResponse(res) && (res.ok || res.status === 400 || res.status === 401)) {
      const data = (await res.json()) as { valid?: boolean; error?: string };
      return { valid: Boolean(data.valid), error: data.error };
    }
  } catch {
    // Fall through to Web Crypto verification when backend API is unavailable (e.g. static live deploy)
  }

  return verifyPasswordLocal(password, passwordHash, fallbackPlain);
}

export async function hashPortalPassword(password: string): Promise<{
  passwordHash: string;
  passwordUpdatedAt: string;
}> {
  if (typeof password !== 'string' || password.trim().length < 6 || password.length > 128) {
    throw new Error('Password must be between 6 and 128 characters.');
  }

  try {
    const res = await fetch('/api/auth/hash-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    if (isJsonResponse(res)) {
      const data = (await res.json()) as {
        passwordHash?: string;
        passwordUpdatedAt?: string;
        error?: string;
      };
      if (res.ok && data.passwordHash) {
        return {
          passwordHash: data.passwordHash,
          passwordUpdatedAt: data.passwordUpdatedAt || new Date().toISOString(),
        };
      }
      if (res.status === 400 && data.error) {
        throw new Error(data.error);
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('Password must be')) {
      throw err;
    }
    // Fall through to Web Crypto PBKDF2 hashing
  }

  const passwordHash = await hashPasswordLocal(password);
  return {
    passwordHash,
    passwordUpdatedAt: new Date().toISOString(),
  };
}

export async function changePortalPassword(params: {
  accountName: string;
  email: string;
  roleLabel: string;
  currentPassword: string;
  existingPasswordHash?: string;
  existingPlainPassword?: string;
  newPassword: string;
}): Promise<{
  ok: boolean;
  error?: string;
  passwordHash?: string;
  passwordUpdatedAt?: string;
  emailStatus?: 'sent' | 'smtp_not_configured' | 'failed';
  emailMessage?: string;
}> {
  try {
    const res = await fetch('/api/auth/change-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    if (isJsonResponse(res) && (res.ok || res.status === 400 || res.status === 401)) {
      return (await res.json()) as {
        ok: boolean;
        error?: string;
        passwordHash?: string;
        passwordUpdatedAt?: string;
        emailStatus?: 'sent' | 'smtp_not_configured' | 'failed';
        emailMessage?: string;
      };
    }
  } catch {
    // Fall through to Web Crypto local verification & hashing when backend is unavailable
  }

  const verified = await verifyPasswordLocal(
    params.currentPassword,
    params.existingPasswordHash,
    params.existingPlainPassword
  );
  if (!verified.valid) {
    return {
      ok: false,
      error: verified.error || 'Current password is incorrect.',
    };
  }

  const passwordHash = await hashPasswordLocal(params.newPassword);
  const passwordUpdatedAt = new Date().toISOString();
  return {
    ok: true,
    passwordHash,
    passwordUpdatedAt,
    emailStatus: 'smtp_not_configured',
    emailMessage: `Password updated for ${params.accountName} (${params.email}).`,
  };
}
