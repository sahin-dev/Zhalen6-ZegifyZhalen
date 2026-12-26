import { BadRequestException } from '@nestjs/common';
import { decryptSecret, encryptSecret, secretHint } from './stripe-crypto';

describe('stripe-crypto', () => {
  const original = process.env.STRIPE_CONFIG_ENCRYPTION_KEY;

  afterEach(() => {
    if (original === undefined) delete process.env.STRIPE_CONFIG_ENCRYPTION_KEY;
    else process.env.STRIPE_CONFIG_ENCRYPTION_KEY = original;
  });

  it('round-trips a secret without storing it in clear text', () => {
    process.env.STRIPE_CONFIG_ENCRYPTION_KEY = 'k'.repeat(40);
    const encrypted = encryptSecret('sk_test_abcdefghijkl1234');

    expect(encrypted).not.toContain('sk_test');
    expect(encryptSecret('sk_test_abcdefghijkl1234')).not.toBe(encrypted);
    expect(decryptSecret(encrypted)).toBe('sk_test_abcdefghijkl1234');
  });

  it('refuses a tampered value or a changed encryption key', () => {
    process.env.STRIPE_CONFIG_ENCRYPTION_KEY = 'k'.repeat(40);
    const encrypted = encryptSecret('sk_test_abcdefghijkl1234');
    const [version, iv, tag, data] = encrypted.split(':');
    const flipped = `${data[0] === 'A' ? 'B' : 'A'}${data.slice(1)}`;

    expect(() =>
      decryptSecret([version, iv, tag, flipped].join(':')),
    ).toThrow();
    process.env.STRIPE_CONFIG_ENCRYPTION_KEY = 'x'.repeat(40);
    expect(() => decryptSecret(encrypted)).toThrow(
      /STRIPE_CONFIG_ENCRYPTION_KEY/,
    );
  });

  it('requires a strong encryption key', () => {
    process.env.STRIPE_CONFIG_ENCRYPTION_KEY = 'short';
    expect(() => encryptSecret('sk_test_x')).toThrow(BadRequestException);
  });

  it('shows only the mode and last characters of a key', () => {
    expect(secretHint('sk_live_51Abcdefghijwxyz')).toBe('sk_live_••••wxyz');
  });
});
