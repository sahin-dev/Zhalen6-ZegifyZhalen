import { Logger } from '@nestjs/common';
import { registerAs } from '@nestjs/config';

// Development-only fallbacks. Anyone who knows these values can forge tokens,
// so production startup fails instead of silently using them.
const DEV_SECRET = 'your_jwt_secret_key_change_in_production';
const DEV_REFRESH_SECRET = 'your_jwt_refresh_secret_key_change_in_production';

function requireSecret(name: string, fallback: string): string {
  const value = process.env[name]?.trim();
  if (value) return value;
  if (process.env.NODE_ENV === 'production') {
    throw new Error(`${name} must be set in production`);
  }
  new Logger('JwtConfig').warn(
    `${name} is not set; using an insecure development fallback`,
  );
  return fallback;
}

export const jwtConfig = registerAs('jwt', () => ({
  secret: requireSecret('JWT_SECRET', DEV_SECRET),
  expiresIn: process.env.JWT_EXPIRATION || '15m',
  refreshSecret: requireSecret('JWT_REFRESH_SECRET', DEV_REFRESH_SECRET),
  refreshExpiresIn: process.env.JWT_REFRESH_EXPIRATION || '7d',
}));

export default jwtConfig;
