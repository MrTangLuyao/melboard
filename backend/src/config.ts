import path from 'node:path';

function positiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function requiredSecret(name: string): string {
  const value = String(process.env[name] || '').trim();
  if (process.env.NODE_ENV === 'production' && value.length < 32) {
    throw new Error(`Production requires ${name} with at least 32 characters.`);
  }
  return value;
}

const dataDir = process.env.PLANA_DATA_DIR || path.join(process.cwd(), 'data-pg');

export const config = {
  nodeEnv: process.env.NODE_ENV || 'development',
  host: process.env.HOST || '127.0.0.1',
  port: positiveInteger(process.env.PORT, 8002),
  frontendUrl: process.env.PLANA_FRONTEND_URL || 'http://127.0.0.1:3001',
  databaseUrl:
    process.env.DATABASE_URL || 'postgresql://melboard:melboard@127.0.0.1:5432/melboard',
  databasePoolMax: positiveInteger(process.env.PLANA_PG_POOL_MAX, 20),
  databaseIdleTimeoutMs: positiveInteger(process.env.PLANA_PG_IDLE_TIMEOUT_MS, 30_000),
  databaseStatementTimeoutMs: positiveInteger(
    process.env.PLANA_PG_STATEMENT_TIMEOUT_MS,
    10_000,
  ),
  jwtSecret: requiredSecret('PLANA_JWT_SECRET'),
  emailLookupSecret: requiredSecret('PLANA_EMAIL_LOOKUP_SECRET') || requiredSecret('PLANA_JWT_SECRET'),
  adminEmails: new Set(
    String(process.env.PLANA_ADMIN_EMAILS || '')
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean),
  ),
  emailDomainAllowlist: String(process.env.PLANA_EMAIL_DOMAIN_ALLOWLIST || '')
    .split(',')
    .map((value) => value.trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean),
  emailCodeEnabled: process.env.PLANA_EMAIL_CODE_REGISTRATION_ENABLED === '1',
  emailHeaderEnabled: process.env.PLANA_EMAIL_HEADER_REGISTRATION_ENABLED !== '0',
  emailVerificationOptional:
    process.env.NODE_ENV !== 'production' && process.env.PLANA_EMAIL_VERIFICATION_OPTIONAL === '1',
  emailDevCode:
    process.env.NODE_ENV !== 'production' && process.env.PLANA_EMAIL_DEV_CODE === '1',
  mailServiceUrl: String(process.env.PLANA_MAIL_SERVICE_URL || '').trim().replace(/\/$/, ''),
  mailInternalSecret: requiredSecret('PLANA_MAIL_INTERNAL_SECRET'),
  natureDkimDomains: String(process.env.PLANA_NATURE_DKIM_DOMAINS || '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean),
  emailHeaderMaxAgeSeconds: positiveInteger(
    process.env.PLANA_EMAIL_HEADER_MAX_AGE_SECONDS,
    48 * 60 * 60,
  ),
  imageDir: process.env.PLANA_IMAGE_DIR || path.join(dataDir, 'uploads', 'images'),
  imageInputMaxBytes: positiveInteger(process.env.PLANA_IMAGE_INPUT_MAX_BYTES, 12 * 1024 * 1024),
  imageOutputMaxBytes: positiveInteger(process.env.PLANA_IMAGE_OUTPUT_MAX_BYTES, 450 * 1024),
  imageMaxDimension: positiveInteger(process.env.PLANA_IMAGE_MAX_DIMENSION, 1280),
  systemMessageLimit: 50,
} as const;
