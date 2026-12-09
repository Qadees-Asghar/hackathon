import { createHash, randomBytes, timingSafeEqual } from 'crypto';

const PREFIX = 'sg_';

/** New random API key, e.g. `sg_Xk3...` (43 random base64url chars). */
export function generateApiKey(): string {
  return PREFIX + randomBytes(32).toString('base64url');
}

/** Keys are stored only as SHA-256 hex digests. */
export function hashApiKey(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex');
}

/** Short, non-secret part of the key for display and logs. */
export function apiKeyPrefix(key: string): string {
  return key.slice(0, 10);
}

export function looksLikeApiKey(value: string): boolean {
  return value.startsWith(PREFIX) && value.length >= 20 && value.length <= 100;
}

/** Constant-time string comparison for secrets such as the admin token. */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}
