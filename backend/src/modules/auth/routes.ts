import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { config } from '../../config.ts';
import { pool, withTransaction } from '../../db/pool.ts';
import {
  authenticate,
  databaseUserById,
  issueToken,
  type DatabaseUser,
} from './token-service.ts';

const PASSWORD_ITERATIONS = 210_000;
const CODE_TTL_SECONDS = 600;
const LOGIN_FAILURE_LIMIT = 5;
const LOGIN_WINDOW_SECONDS = 600;
const LOGIN_LOCK_SECONDS = 900;

type Json = Record<string, unknown>;

const require = createRequire(import.meta.url);
const { parseTrustedDomains, verifyEducationEmailHeader } = require('../../email-header-verification.cjs') as {
  parseTrustedDomains: (value: string | string[]) => string[];
  verifyEducationEmailHeader: (
    header: unknown,
    options: {
      validEmail: (email: string) => boolean;
      trustedSigningDomains: string[];
      maxAgeSeconds: number;
    },
  ) => Promise<{ email: string; fingerprint: string }>;
};

function now(): number {
  return Math.floor(Date.now() / 1000);
}

function bodyOf(request: FastifyRequest): Json {
  return (request.body || {}) as Json;
}

function normalizeEmail(value: unknown): string {
  return String(value || '').trim().toLowerCase();
}

function emailIdentifier(email: string): string {
  return crypto.createHmac('sha256', config.emailLookupSecret).update(normalizeEmail(email)).digest('hex');
}

function validEmail(email: string): boolean {
  const domain = email.split('@')[1] || '';
  return domain === 'unimelb.edu.au' || domain.endsWith('.unimelb.edu.au') ||
    domain === 'melboard.org' || domain.endsWith('.melboard.org') ||
    config.emailDomainAllowlist.includes(domain);
}

function validPassword(password: string): boolean {
  return password.length >= 8 && /[a-z]/.test(password) && /[A-Z]/.test(password) && /\d/.test(password);
}

function pbkdf2(password: string, salt: string, iterations = PASSWORD_ITERATIONS, length = 32): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.pbkdf2(password, salt, iterations, length, 'sha256', (error, result) =>
      error ? reject(error) : resolve(result));
  });
}

async function passwordRecord(password: string) {
  const salt = crypto.randomBytes(16).toString('base64');
  return { salt, hash: (await pbkdf2(password, salt)).toString('base64') };
}

async function passwordMatches(password: string, user: DatabaseUser): Promise<boolean> {
  const expected = Buffer.from(user.password_hash, 'base64');
  const actual = await pbkdf2(password, user.password_salt, user.password_iterations, expected.length);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function codeHash(email: string, purpose: string, code: string, salt: string): string {
  return crypto.createHmac('sha256', config.jwtSecret)
    .update(`${normalizeEmail(email)}:${purpose}:${code.trim()}:${salt}`).digest('base64');
}

async function userByEmail(email: string): Promise<DatabaseUser | null> {
  const result = await pool.query<DatabaseUser>('SELECT * FROM users WHERE email = $1', [emailIdentifier(email)]);
  return result.rows[0] || null;
}

async function addMessage(userId: number, title: string, content: string): Promise<void> {
  await pool.query(
    'INSERT INTO system_messages(user_id, title, content, created_at) VALUES ($1, $2, $3, $4)',
    [userId, title, content, now()],
  );
}

function userPublic(user: DatabaseUser) {
  const active = Boolean(user.banned_at && (!user.banned_until || user.banned_until > now()));
  return {
    id: user.id,
    admin: Boolean(user.admin),
    emailVerified: Boolean(user.email_verified),
    bannedAt: active ? user.banned_at : null,
    bannedUntil: active ? user.banned_until : null,
    bannedReason: active ? user.banned_reason : null,
    banPermanent: active && !user.banned_until,
  };
}

async function session(user: DatabaseUser, source = 'password') {
  const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
  await Promise.all([
    addMessage(user.id, '登录提醒', `你的账号于 ${stamp} 登录墨大树洞。`),
    pool.query(
      'INSERT INTO admin_events(type, actor_user_id, target_user_id, title, details, created_at) VALUES ($1,$2,$3,$4,$5,$6)',
      ['login', user.id, user.id, `用户 #${user.id.toString(36).toUpperCase().padStart(4, '0')} 登录`, `登录时间：${stamp}；方式：${source}`, now()],
    ),
  ]);
  return { token: issueToken(user, source), user: userPublic(user) };
}

async function verifyCode(email: string, purpose: string, code: string): Promise<{ ok: boolean; bypassed?: boolean; error?: string }> {
  if (!code.trim() && config.emailVerificationOptional) return { ok: true, bypassed: true };
  if (!code.trim()) return { ok: false, error: '请输入邮箱验证码。' };
  const result = await pool.query<{
    id: number; code_hash: string; salt: string; attempts: number;
  }>(
    `SELECT id, code_hash, salt, attempts FROM verification_codes
     WHERE email=$1 AND purpose=$2 AND used_at IS NULL AND expires_at >= $3
     ORDER BY id DESC LIMIT 1`,
    [emailIdentifier(email), purpose, now()],
  );
  const row = result.rows[0];
  if (!row) return { ok: false, error: '验证码不存在或已过期，请重新发送。' };
  if (row.attempts >= 5) return { ok: false, error: '验证码尝试次数过多，请重新发送。' };
  const expected = Buffer.from(row.code_hash, 'base64');
  const actual = Buffer.from(codeHash(email, purpose, code, row.salt), 'base64');
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
    await pool.query('UPDATE verification_codes SET attempts=attempts+1 WHERE id=$1', [row.id]);
    return { ok: false, error: '验证码不正确。' };
  }
  await pool.query('UPDATE verification_codes SET used_at=$1 WHERE id=$2', [now(), row.id]);
  return { ok: true };
}

function fail(reply: FastifyReply, error: string, status = 400) {
  return reply.code(status).send({ error });
}

export async function authRoutes(app: FastifyInstance) {
  app.get('/api/registration-methods', async () => ({
    methods: {
      emailCode: { enabled: config.emailCodeEnabled },
      emailHeader: { enabled: config.emailHeaderEnabled },
    },
    natureResetUrl: 'https://mts-spd.nature.com/apps/spd.plex?form_type=forgot_password&j_id=18',
    emailHeaderMaxAgeHours: 48,
  }));

  app.post('/api/send-verification-code', async (request, reply) => {
    if (!config.emailCodeEnabled) return fail(reply, '邮箱验证暂不可用，请选择邮箱信头验证。', 503);
    const body = bodyOf(request);
    const email = normalizeEmail(body.email);
    const purpose = ['register', 'login', 'reset'].includes(String(body.purpose)) ? String(body.purpose) : 'register';
    if (!validEmail(email)) return fail(reply, '请使用墨大邮箱或获准的管理员邮箱。');
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    const salt = crypto.randomBytes(12).toString('base64');
    const inserted = await pool.query<{ id: number }>(
      `INSERT INTO verification_codes(email,purpose,code_hash,salt,expires_at,created_at)
       VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
      [emailIdentifier(email), purpose, codeHash(email, purpose, code, salt), salt, now() + CODE_TTL_SECONDS, now()],
    );
    try {
      if (!config.mailServiceUrl || !config.mailInternalSecret) throw new Error('邮件服务尚未配置');
      const response = await fetch(`${config.mailServiceUrl}/v1/send-verification`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.mailInternalSecret}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, purpose, code }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error('邮件发送失败');
    } catch (error) {
      await pool.query('UPDATE verification_codes SET used_at=$1 WHERE id=$2', [now(), inserted.rows[0]?.id]);
      request.log.error(error);
      return fail(reply, '验证码邮件暂时无法发送，请稍后重试。', 502);
    }
    return { ok: true, purpose, expiresIn: CODE_TTL_SECONDS, message: '验证码已发送。', ...(config.emailDevCode ? { devCode: code } : {}) };
  });

  app.post('/api/register', async (request, reply) => {
    const body = bodyOf(request);
    let email = normalizeEmail(body.email);
    const password = String(body.password || '');
    if (!validPassword(password)) return fail(reply, '密码至少 8 位，并包含大写、小写和数字。');
    const method = String(body.verificationMethod || 'email-code');
    let source = 'email-code';
    let fingerprint: string | null = null;
    let bypassed = false;
    if (method === 'email-header') {
      if (!config.emailHeaderEnabled) return fail(reply, '邮箱信头验证暂不可用。', 503);
      try {
        const verified = await verifyEducationEmailHeader(body.emailHeader, {
          validEmail,
          trustedSigningDomains: parseTrustedDomains(config.natureDkimDomains),
          maxAgeSeconds: config.emailHeaderMaxAgeSeconds,
        });
        email = verified.email;
        fingerprint = verified.fingerprint;
        source = 'email-header';
      } catch (error) {
        return fail(reply, (error as Error).message || '邮箱信头验证失败。');
      }
    } else if (method === 'email-code') {
      if (!config.emailCodeEnabled) return fail(reply, '邮箱验证暂不可用，请选择邮箱信头验证。', 503);
      const checked = await verifyCode(email, 'register', String(body.verificationCode || body.code || ''));
      if (!checked.ok) return fail(reply, checked.error || '验证码无效');
      bypassed = Boolean(checked.bypassed);
      source = bypassed ? 'dev-email-bypass' : 'email-code';
    } else return fail(reply, '不支持的注册验证方式。');
    if (!validEmail(email)) return fail(reply, '请使用墨大邮箱或获准的管理员邮箱。');
    if (await userByEmail(email)) return fail(reply, '该邮箱已注册，请直接登录。', 409);
    const passwordData = await passwordRecord(password);
    try {
      const user = await withTransaction(async (client) => {
        const result = await client.query<DatabaseUser>(
          `INSERT INTO users(email,password_hash,password_salt,password_iterations,admin,email_verified,created_at,updated_at)
           VALUES($1,$2,$3,$4,$5,TRUE,$6,$6) RETURNING *`,
          [emailIdentifier(email), passwordData.hash, passwordData.salt, PASSWORD_ITERATIONS, config.adminEmails.has(email), now()],
        );
        if (fingerprint) {
          await client.query(
            'INSERT INTO registration_verifications(fingerprint,email_hash,method,verified_at) VALUES($1,$2,$3,$4)',
            [fingerprint, emailIdentifier(email), source, now()],
          );
        }
        return result.rows[0]!;
      });
      return reply.code(201).send({ ...(await session(user, source)), verificationMethod: source, emailVerificationBypassed: bypassed });
    } catch (error) {
      if ((error as { code?: string }).code === '23505') return fail(reply, '该邮箱已注册，请直接登录。', 409);
      throw error;
    }
  });

  app.post('/api/login', async (request, reply) => {
    const body = bodyOf(request);
    const email = normalizeEmail(body.email);
    const key = crypto.createHmac('sha256', config.jwtSecret).update(`login-failure:${email}`).digest('hex');
    await pool.query('DELETE FROM auth_failures WHERE failed_at < $1', [now() - LOGIN_LOCK_SECONDS * 3]);
    const failures = await pool.query<{ failed_at: number }>(
      'SELECT failed_at FROM auth_failures WHERE email_hash=$1 AND failed_at >= $2 ORDER BY failed_at DESC LIMIT $3',
      [key, now() - LOGIN_WINDOW_SECONDS, LOGIN_FAILURE_LIMIT],
    );
    if (failures.rowCount && failures.rowCount >= LOGIN_FAILURE_LIMIT) {
      const remaining = failures.rows[0]!.failed_at + LOGIN_LOCK_SECONDS - now();
      if (remaining > 0) return fail(reply, `登录失败次数过多，请约 ${Math.ceil(remaining / 60)} 分钟后再试。`, 429);
    }
    const user = await userByEmail(email);
    const matched = user ? await passwordMatches(String(body.password || ''), user).catch(() => false) : false;
    if (!user || !matched) {
      await pool.query('INSERT INTO auth_failures(email_hash,failed_at) VALUES($1,$2)', [key, now()]);
      return fail(reply, '邮箱或密码不正确。', 401);
    }
    await pool.query('DELETE FROM auth_failures WHERE email_hash=$1', [key]);
    return session(user);
  });

  app.post('/api/login-with-code', async (request, reply) => {
    const body = bodyOf(request);
    const email = normalizeEmail(body.email);
    const user = await userByEmail(email);
    if (!user) return fail(reply, '该邮箱尚未注册。', 404);
    const checked = await verifyCode(email, 'login', String(body.verificationCode || body.code || ''));
    if (!checked.ok) return fail(reply, checked.error || '验证码无效');
    return { ...(await session(user, 'email-code')), emailVerificationBypassed: Boolean(checked.bypassed) };
  });

  app.post('/api/reset-password', async (request, reply) => {
    const body = bodyOf(request);
    const method = String(body.verificationMethod || 'email-code');
    let email = normalizeEmail(body.email);
    const password = String(body.newPassword || '');
    if (!validPassword(password)) return fail(reply, '新密码至少 8 位，并包含大写、小写和数字。');
    let source = 'email-code-password-reset';
    let fingerprint: string | null = null;
    if (method === 'email-header') {
      try {
        const verified = await verifyEducationEmailHeader(body.emailHeader, {
          validEmail,
          trustedSigningDomains: parseTrustedDomains(config.natureDkimDomains),
          maxAgeSeconds: config.emailHeaderMaxAgeSeconds,
        });
        email = verified.email;
        fingerprint = verified.fingerprint;
        source = 'email-header-password-reset';
      } catch (error) {
        return fail(reply, (error as Error).message || '邮箱信头验证失败。');
      }
    } else if (method === 'email-code') {
      const checked = await verifyCode(email, 'reset', String(body.verificationCode || body.code || ''));
      if (!checked.ok) return fail(reply, checked.error || '验证码无效');
    } else return fail(reply, '不支持的密码重置验证方式。');
    const user = await userByEmail(email);
    if (!user) return fail(reply, '该邮箱尚未注册。', 404);
    const record = await passwordRecord(password);
    try {
      const updated = await withTransaction(async (client) => {
        const result = await client.query<DatabaseUser>(
          `UPDATE users SET password_hash=$1,password_salt=$2,password_iterations=$3,token_version=token_version+1,updated_at=$4
           WHERE id=$5 RETURNING *`,
          [record.hash, record.salt, PASSWORD_ITERATIONS, now(), user.id],
        );
        if (fingerprint) await client.query(
          'INSERT INTO password_reset_verifications(fingerprint,email_hash,verified_at) VALUES($1,$2,$3)',
          [fingerprint, emailIdentifier(email), now()],
        );
        return result.rows[0]!;
      });
      return { ...(await session(updated, source)), passwordReset: true };
    } catch (error) {
      if ((error as { code?: string }).code === '23505') return fail(reply, '这份邮箱信头已经用于重置密码，请重新获取邮件。', 409);
      throw error;
    }
  });

  app.post('/api/me', async (request, reply) => {
    try {
      const auth = await authenticate(request);
      const user = await databaseUserById(auth.id);
      return { user: userPublic(user!) };
    } catch (error) {
      return fail(reply, (error as Error).message, 401);
    }
  });

  app.post('/api/token', async (request, reply) => {
    try {
      const auth = await authenticate(request);
      const user = await databaseUserById(auth.id);
      return { token: String(bodyOf(request).token || ''), imported: true, user: userPublic(user!) };
    } catch (error) {
      return fail(reply, (error as Error).message, 401);
    }
  });

  app.post('/api/change-password', async (request, reply) => {
    try {
      const body = bodyOf(request);
      const auth = await authenticate(request);
      const user = await databaseUserById(auth.id);
      if (!user || !(await passwordMatches(String(body.currentPassword || ''), user))) return fail(reply, '当前密码不正确。', 401);
      const password = String(body.newPassword || '');
      if (!validPassword(password)) return fail(reply, '新密码至少 8 位，并包含大写、小写和数字。');
      const record = await passwordRecord(password);
      const updated = await pool.query<DatabaseUser>(
        `UPDATE users SET password_hash=$1,password_salt=$2,password_iterations=$3,token_version=token_version+1,updated_at=$4
         WHERE id=$5 RETURNING *`,
        [record.hash, record.salt, PASSWORD_ITERATIONS, now(), user.id],
      );
      return { token: issueToken(updated.rows[0]!), user: userPublic(updated.rows[0]!) };
    } catch (error) {
      return fail(reply, (error as Error).message, 401);
    }
  });

  app.post('/api_xmcp/hole/reset_usertoken', async (request, reply) => {
    try {
      const user = await authenticate(request);
      await pool.query('UPDATE users SET token_version=token_version+1,updated_at=$1 WHERE id=$2', [now(), user.id]);
      return { result: 'ok' };
    } catch (error) {
      return fail(reply, (error as Error).message, 401);
    }
  });
}
