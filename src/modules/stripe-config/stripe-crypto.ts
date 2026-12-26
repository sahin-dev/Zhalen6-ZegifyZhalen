import { BadRequestException } from '@nestjs/common';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'crypto';

/**
 * Encrypts Stripe secrets at rest with AES-256-GCM. The key is derived from
 * STRIPE_CONFIG_ENCRYPTION_KEY, which must stay stable: rotating it makes the
 * stored secret keys unreadable (re-enter them from the dashboard).
 */
const VERSION = 'v1';

function encryptionKey() {
  const secret = process.env.STRIPE_CONFIG_ENCRYPTION_KEY?.trim();
  if (!secret || secret.length < 32) {
    throw new BadRequestException(
      'STRIPE_CONFIG_ENCRYPTION_KEY must be set (at least 32 random characters) to store Stripe keys from the dashboard',
    );
  }
  return createHash('sha256').update(secret).digest();
}

export function canEncryptStripeSecrets() {
  return (process.env.STRIPE_CONFIG_ENCRYPTION_KEY?.trim().length ?? 0) >= 32;
}

export function encryptSecret(plain: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(plain, 'utf8'),
    cipher.final(),
  ]);
  return [
    VERSION,
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    encrypted.toString('base64url'),
  ].join(':');
}

export function decryptSecret(payload: string) {
  const [version, iv, tag, data] = payload.split(':');
  if (version !== VERSION || !iv || !tag || !data) {
    throw new Error('Unsupported encrypted Stripe secret format');
  }
  try {
    const decipher = createDecipheriv(
      'aes-256-gcm',
      encryptionKey(),
      Buffer.from(iv, 'base64url'),
    );
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(data, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  } catch (error) {
    if (error instanceof BadRequestException) throw error;
    throw new Error(
      'Stored Stripe secret cannot be decrypted; was STRIPE_CONFIG_ENCRYPTION_KEY changed?',
    );
  }
}

/** `sk_live_51Ab...wxyz` style hint that never reveals the usable key. */
export function secretHint(secret: string) {
  const prefix = secret.match(/^(sk|rk)_(live|test)_/)?.[0] ?? '';
  return `${prefix}••••${secret.slice(-4)}`;
}
