import crypto from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { config } from '../../config.ts';
import { pool } from '../../db/pool.ts';

type TokenPayload = {
  sub: number;
  ver: number;
  admin?: boolean;
  exp?: number;
};

export type DatabaseUser = {
  id: number;
  email: string;
  password_hash: string;
  password_salt: string;
  password_iterations: number;
  token_version: number;
  admin: boolean;
  email_verified: boolean;
  banned_at: number | null;
  banned_until: number | null;
  banned_reason: string | null;
};

export type AuthenticatedUser = {
  id: number;
  admin: boolean;
  tokenVersion: number;
  bannedAt: number | null;
  bannedUntil: number | null;
  bannedReason: string | null;
};

function decodeBase64Url(value: string): Buffer {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(normalized + '='.repeat((4 - (normalized.length % 4)) % 4), 'base64');
}

export function tokenFromRequest(request: FastifyRequest): string {
  const authorization = request.headers.authorization || '';
  if (authorization.toLowerCase().startsWith('bearer ')) return authorization.slice(7).trim();
  const query = request.query as Record<string, unknown> | undefined;
  const body = request.body as Record<string, unknown> | undefined;
  return String(query?.user_token || body?.user_token || body?.token || '').trim();
}

function base64Url(value: Buffer | string): string {
  return Buffer.from(value).toString('base64url');
}

export function issueToken(user: Pick<DatabaseUser, 'id' | 'admin' | 'token_version'>, source = 'password'): string {
  const timestamp = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64Url(JSON.stringify({
    sub: user.id,
    admin: Boolean(user.admin),
    ver: user.token_version,
    source,
    iat: timestamp,
    exp: timestamp + 7 * 24 * 60 * 60,
  }));
  const input = `${header}.${payload}`;
  const signature = crypto.createHmac('sha256', config.jwtSecret).update(input).digest();
  return `${input}.${base64Url(signature)}`;
}

export async function databaseUserById(id: number): Promise<DatabaseUser | null> {
  const result = await pool.query<DatabaseUser>('SELECT * FROM users WHERE id = $1', [id]);
  return result.rows[0] || null;
}

export async function optionalAuthenticate(request: FastifyRequest): Promise<AuthenticatedUser | null> {
  if (!tokenFromRequest(request)) return null;
  return authenticate(request);
}

export function assertWritable(user: AuthenticatedUser): void {
  const timestamp = Math.floor(Date.now() / 1000);
  if (!user.bannedAt || (user.bannedUntil && user.bannedUntil <= timestamp)) return;
  const until = user.bannedUntil
    ? `至 ${new Date(user.bannedUntil * 1000).toISOString().replace('T', ' ').slice(0, 19)}`
    : '永久';
  throw new Error(`账号已被封禁（${until}）：${user.bannedReason || '违反社区规范'}。封禁期间可以浏览树洞，但不能发帖、回复、关注、表态或举报。`);
}

function verifySignature(token: string): TokenPayload {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('登录状态无效，请重新登录');
  const signingInput = `${parts[0]}.${parts[1]}`;
  const expected = crypto.createHmac('sha256', config.jwtSecret).update(signingInput).digest();
  const actual = decodeBase64Url(parts[2] || '');
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
    throw new Error('登录状态无效，请重新登录');
  }
  const payload = JSON.parse(decodeBase64Url(parts[1] || '').toString('utf8')) as TokenPayload;
  if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) {
    throw new Error('登录状态已过期，请重新登录');
  }
  return payload;
}

export async function authenticate(request: FastifyRequest): Promise<AuthenticatedUser> {
  const token = tokenFromRequest(request);
  if (!token) throw new Error('请先登录');
  const payload = verifySignature(token);
  const result = await pool.query<{
    id: number;
    admin: boolean;
    token_version: number;
    banned_at: number | null;
    banned_until: number | null;
    banned_reason: string | null;
  }>(
    `SELECT id, admin, token_version, banned_at, banned_until, banned_reason
     FROM users WHERE id = $1`,
    [payload.sub],
  );
  const user = result.rows[0];
  if (!user || user.token_version !== Number(payload.ver)) {
    throw new Error('登录状态已失效，请重新登录');
  }
  return {
    id: user.id,
    admin: user.admin,
    tokenVersion: user.token_version,
    bannedAt: user.banned_at,
    bannedUntil: user.banned_until,
    bannedReason: user.banned_reason,
  };
}
