#!/usr/bin/env node
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const sharp = require('sharp');
const { URL } = require('node:url');
const { DatabaseSync } = require('node:sqlite');
const {
  parseTrustedDomains,
  verifyEducationEmailHeader,
} = require('./email-header-verification');
const {
  normalizeAllowedDomains,
  validRegistrationEmail,
} = require('./email-domain-policy');

const PORT = Number(process.env.PORT || 8000);
const HOST = process.env.HOST || '0.0.0.0';
const FRONTEND_URL = process.env.PLANA_FRONTEND_URL || 'http://127.0.0.1:3001';
const DATA_DIR = process.env.PLANA_DATA_DIR || path.join(__dirname, 'data');
const DB_PATH = process.env.PLANA_DB_PATH || path.join(DATA_DIR, 'plana.sqlite');
const IMAGE_DIR = path.join(DATA_DIR, 'uploads', 'images');
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const CONFIGURED_JWT_SECRET = String(process.env.PLANA_JWT_SECRET || '').trim();
if (IS_PRODUCTION && CONFIGURED_JWT_SECRET.length < 32) {
  throw new Error('生产环境必须设置至少 32 个字符的 PLANA_JWT_SECRET。');
}
const JWT_SECRET = CONFIGURED_JWT_SECRET || crypto.randomBytes(32).toString('hex');
const CONFIGURED_EMAIL_LOOKUP_SECRET = String(
  process.env.PLANA_EMAIL_LOOKUP_SECRET || '',
).trim();
if (IS_PRODUCTION && CONFIGURED_EMAIL_LOOKUP_SECRET.length < 32) {
  throw new Error('生产环境必须设置至少 32 个字符的 PLANA_EMAIL_LOOKUP_SECRET。');
}
const EMAIL_LOOKUP_SECRET = CONFIGURED_EMAIL_LOOKUP_SECRET || JWT_SECRET;
const ADMIN_EMAILS = new Set(
  String(process.env.PLANA_ADMIN_EMAILS || '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean),
);

const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 7;
const VERIFICATION_CODE_TTL_SECONDS = 10 * 60;
const POST_RATE_LIMIT_WINDOW_SECONDS = 60;
const POST_RATE_LIMIT_COUNT = 2;
const LOGIN_FAILURE_LIMIT = 5;
const LOGIN_FAILURE_WINDOW_SECONDS = 10 * 60;
const LOGIN_LOCK_SECONDS = 15 * 60;
const HEADER_VERIFICATION_ATTEMPT_LIMIT = 10;
const HEADER_VERIFICATION_WINDOW_SECONDS = 10 * 60;
const EMAIL_VERIFICATION_OPTIONAL =
  !IS_PRODUCTION && process.env.PLANA_EMAIL_VERIFICATION_OPTIONAL === '1';
const DEV_EMAIL_CODE_IN_RESPONSE =
  !IS_PRODUCTION && process.env.PLANA_EMAIL_DEV_CODE === '1';
const EMAIL_CODE_REGISTRATION_ENABLED =
  process.env.PLANA_EMAIL_CODE_REGISTRATION_ENABLED === '1';
const EMAIL_HEADER_REGISTRATION_ENABLED =
  process.env.PLANA_EMAIL_HEADER_REGISTRATION_ENABLED !== '0';
const CONFIGURED_EMAIL_HEADER_MAX_AGE_SECONDS = Number(
  process.env.PLANA_EMAIL_HEADER_MAX_AGE_SECONDS || 48 * 60 * 60,
);
const EMAIL_HEADER_MAX_AGE_SECONDS = Number.isFinite(
  CONFIGURED_EMAIL_HEADER_MAX_AGE_SECONDS,
)
  ? Math.max(300, CONFIGURED_EMAIL_HEADER_MAX_AGE_SECONDS)
  : 48 * 60 * 60;
const NATURE_DKIM_DOMAINS = parseTrustedDomains(
  process.env.PLANA_NATURE_DKIM_DOMAINS,
);
const EMAIL_DOMAIN_ALLOWLIST = new Set(
  normalizeAllowedDomains(process.env.PLANA_EMAIL_DOMAIN_ALLOWLIST),
);
const MAIL_SERVICE_URL = String(process.env.PLANA_MAIL_SERVICE_URL || '')
  .trim()
  .replace(/\/$/, '');
const MAIL_INTERNAL_SECRET = String(process.env.PLANA_MAIL_INTERNAL_SECRET || '').trim();
if (
  IS_PRODUCTION &&
  EMAIL_CODE_REGISTRATION_ENABLED &&
  (!MAIL_SERVICE_URL || MAIL_INTERNAL_SECRET.length < 32)
) {
  throw new Error(
    '生产环境必须设置 PLANA_MAIL_SERVICE_URL 和至少 32 个字符的 PLANA_MAIL_INTERNAL_SECRET。',
  );
}
const PASSWORD_ITERATIONS = 210000;
const PASSWORD_KEYLEN = 32;
const PASSWORD_DIGEST = 'sha256';
const PAGE_SIZE = 20;
const MAX_BODY_BYTES = 10 * 1024 * 1024;
const MAX_IMAGE_INPUT_BYTES = 12 * 1024 * 1024;
const MAX_IMAGE_OUTPUT_BYTES = 450 * 1024;
const SYSTEM_MESSAGE_LIMIT = 50;

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function emailIdentifier(email) {
  return crypto
    .createHmac('sha256', EMAIL_LOOKUP_SECRET)
    .update(normalizeEmail(email))
    .digest('hex');
}

fs.mkdirSync(IMAGE_DIR, { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  password_iterations INTEGER NOT NULL,
  token_version INTEGER NOT NULL DEFAULT 1,
  admin INTEGER NOT NULL DEFAULT 0,
  email_verified INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS verification_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  purpose TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS registration_verifications (
  fingerprint TEXT PRIMARY KEY,
  email_hash TEXT NOT NULL,
  method TEXT NOT NULL,
  verified_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS password_reset_verifications (
  fingerprint TEXT PRIMARY KEY,
  email_hash TEXT NOT NULL,
  verified_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  author_user_id INTEGER NOT NULL REFERENCES users(id),
  text TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'text',
  media_path TEXT,
  room_id INTEGER NOT NULL DEFAULT 0,
  tag TEXT,
  deleted_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL REFERENCES posts(id),
  author_user_id INTEGER NOT NULL REFERENCES users(id),
  text TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'text',
  tag TEXT,
  deleted_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS thread_names (
  post_id INTEGER NOT NULL REFERENCES posts(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS attentions (
  user_id INTEGER NOT NULL REFERENCES users(id),
  post_id INTEGER NOT NULL REFERENCES posts(id),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, post_id)
);

CREATE TABLE IF NOT EXISTS reactions (
  user_id INTEGER NOT NULL REFERENCES users(id),
  post_id INTEGER NOT NULL REFERENCES posts(id),
  status INTEGER NOT NULL CHECK (status IN (-1, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, post_id)
);

CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_user_id INTEGER NOT NULL REFERENCES users(id),
  post_id INTEGER NOT NULL REFERENCES posts(id),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  author_user_id INTEGER REFERENCES users(id),
  deleted_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS system_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id),
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  post_id INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  actor_user_id INTEGER REFERENCES users(id),
  target_user_id INTEGER REFERENCES users(id),
  title TEXT NOT NULL,
  details TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_failures (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email_hash TEXT NOT NULL,
  failed_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_posts_created_at ON posts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_room ON posts(room_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id, id);
CREATE INDEX IF NOT EXISTS idx_attentions_user ON attentions(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reactions_post ON reactions(post_id);
CREATE INDEX IF NOT EXISTS idx_verification_codes_email ON verification_codes(email, purpose, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_registration_verifications_email ON registration_verifications(email_hash);
CREATE INDEX IF NOT EXISTS idx_password_reset_verifications_email ON password_reset_verifications(email_hash);
CREATE INDEX IF NOT EXISTS idx_admin_events_created_at ON admin_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_auth_failures_email ON auth_failures(email_hash, failed_at DESC);
`);

function ensureColumn(table, column, spec) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some((item) => item.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${spec}`);
  }
}

ensureColumn('users', 'banned_at', 'INTEGER');
ensureColumn('users', 'banned_until', 'INTEGER');
ensureColumn('users', 'banned_reason', 'TEXT');
ensureColumn('users', 'banned_by_user_id', 'INTEGER REFERENCES users(id)');
ensureColumn('reports', 'handled_by_user_id', 'INTEGER REFERENCES users(id)');
ensureColumn('reports', 'handled_at', 'INTEGER');
ensureColumn('reports', 'resolution_note', 'TEXT');
ensureColumn('system_messages', 'post_id', 'INTEGER');

db.exec(`
DELETE FROM system_messages
WHERE id IN (
  SELECT id FROM (
    SELECT id,
           ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY id DESC) AS message_rank
    FROM system_messages
  ) ranked
  WHERE message_rank > 50
);
`);

function migrateEmailIdentifiers() {
  const usersWithPlainEmail = db
    .prepare("SELECT id, email FROM users WHERE instr(email, '@') > 0")
    .all();
  const codesWithPlainEmail = db
    .prepare("SELECT id, email FROM verification_codes WHERE instr(email, '@') > 0")
    .all();
  if (!usersWithPlainEmail.length && !codesWithPlainEmail.length) return;
  db.exec('BEGIN IMMEDIATE;');
  try {
    const updateUser = db.prepare('UPDATE users SET email = ? WHERE id = ?');
    const updateCode = db.prepare('UPDATE verification_codes SET email = ? WHERE id = ?');
    usersWithPlainEmail.forEach((row) => updateUser.run(emailIdentifier(row.email), row.id));
    codesWithPlainEmail.forEach((row) => updateCode.run(emailIdentifier(row.email), row.id));
    db.exec('COMMIT;');
    console.log(
      `Migrated ${usersWithPlainEmail.length} user emails and ${codesWithPlainEmail.length} verification records to HMAC identifiers.`,
    );
  } catch (error) {
    db.exec('ROLLBACK;');
    throw error;
  }
}

migrateEmailIdentifiers();

try {
  db.prepare("INSERT OR IGNORE INTO sqlite_sequence(name, seq) VALUES ('posts', 10000)").run();
} catch (error) {
  // sqlite_sequence is created lazily with AUTOINCREMENT tables; safe to ignore in old DBs.
}

function now() {
  return Math.floor(Date.now() / 1000);
}

function formatTimestamp(ts = now()) {
  return new Date(ts * 1000).toISOString().replace('T', ' ').slice(0, 19);
}

function jsonResponse(res, payload, status = 200) {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    ...corsHeaders(),
  });
  res.end(body);
}

function holeOk(res, payload = {}) {
  jsonResponse(res, { code: 0, ...payload });
}

function holeError(res, msg, status = 200) {
  jsonResponse(res, { code: 1, msg }, status);
}

function authError(res, error, status = 400) {
  jsonResponse(res, { error }, status);
}

function htmlResponse(res, html, status = 200) {
  const body = Buffer.from(html);
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': body.length,
    ...corsHeaders(),
  });
  res.end(body);
}

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

function base64url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64urlBuffer(input) {
  return base64url(input);
}

function parseBase64url(input) {
  const base64 = input.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(base64 + '='.repeat((4 - (base64.length % 4)) % 4), 'base64');
}

function signJwt(payload) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const encodedHeader = base64url(JSON.stringify(header));
  const encodedPayload = base64url(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = crypto
    .createHmac('sha256', JWT_SECRET)
    .update(signingInput)
    .digest();
  return `${signingInput}.${base64urlBuffer(signature)}`;
}

function verifyJwt(token) {
  if (!token || typeof token !== 'string') throw new Error('请先登录');
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('登录状态无效，请重新登录');
  const signingInput = `${parts[0]}.${parts[1]}`;
  const expected = crypto
    .createHmac('sha256', JWT_SECRET)
    .update(signingInput)
    .digest();
  const actual = parseBase64url(parts[2]);
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
    throw new Error('登录状态无效，请重新登录');
  }
  const payload = JSON.parse(parseBase64url(parts[1]).toString('utf8'));
  if (payload.exp && payload.exp < now()) throw new Error('登录状态已过期，请重新登录');
  const user = getUserById(payload.sub);
  if (!user) throw new Error('账号不存在，请重新登录');
  if (Number(user.token_version) !== Number(payload.ver)) {
    throw new Error('登录状态已失效，请重新登录');
  }
  return user;
}

function issueToken(user, source = 'password') {
  const ts = now();
  return signJwt({
    sub: user.id,
    admin: !!user.admin,
    ver: user.token_version,
    source,
    iat: ts,
    exp: ts + TOKEN_TTL_SECONDS,
  });
}

function validEmail(email) {
  return validRegistrationEmail(email, [...EMAIL_DOMAIN_ALLOWLIST]);
}

function emailPolicyError() {
  return '请使用墨大邮箱或获准的管理员邮箱。';
}

function validPassword(password) {
  return (
    typeof password === 'string' &&
    password.length >= 8 &&
    /[a-z]/.test(password) &&
    /[A-Z]/.test(password) &&
    /\d/.test(password)
  );
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('base64')) {
  const hash = crypto
    .pbkdf2Sync(password, salt, PASSWORD_ITERATIONS, PASSWORD_KEYLEN, PASSWORD_DIGEST)
    .toString('base64');
  return { salt, hash };
}

function verifyPassword(password, user) {
  const expected = Buffer.from(user.password_hash, 'base64');
  const actual = crypto.pbkdf2Sync(
    password,
    user.password_salt,
    user.password_iterations,
    expected.length,
    PASSWORD_DIGEST,
  );
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function normalizeVerificationPurpose(purpose) {
  return ['register', 'login', 'reset'].includes(purpose) ? purpose : 'register';
}

function randomVerificationCode() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}

function verificationCodeHash(email, purpose, code, salt) {
  return crypto
    .createHmac('sha256', JWT_SECRET)
    .update(`${email.toLowerCase()}:${purpose}:${String(code).trim()}:${salt}`)
    .digest('base64');
}

function createVerificationCode(email, purpose) {
  const code = randomVerificationCode();
  const salt = crypto.randomBytes(12).toString('base64');
  const ts = now();
  const result = db.prepare(
    `INSERT INTO verification_codes(email, purpose, code_hash, salt, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    emailIdentifier(email),
    purpose,
    verificationCodeHash(email, purpose, code, salt),
    salt,
    ts + VERIFICATION_CODE_TTL_SECONDS,
    ts,
  );
  return { id: Number(result.lastInsertRowid), code };
}

function invalidateVerificationCode(id) {
  db.prepare('UPDATE verification_codes SET used_at = ? WHERE id = ?').run(now(), id);
}

async function deliverVerificationEmail(email, purpose, code) {
  if (!MAIL_SERVICE_URL || !MAIL_INTERNAL_SECRET) {
    if (!IS_PRODUCTION && (EMAIL_VERIFICATION_OPTIONAL || DEV_EMAIL_CODE_IN_RESPONSE)) {
      return { delivered: false, developmentOnly: true };
    }
    throw new Error('邮件服务尚未配置');
  }
  const response = await fetch(`${MAIL_SERVICE_URL}/v1/send-verification`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${MAIL_INTERNAL_SECRET}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email: normalizeEmail(email), purpose, code }),
    signal: AbortSignal.timeout(10000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || '邮件发送失败');
  return { delivered: true };
}

function verifyEmailCode(email, purpose, code) {
  const cleanCode = String(code || '').trim();
  if (!cleanCode) {
    if (EMAIL_VERIFICATION_OPTIONAL) {
      return { ok: true, bypassed: true };
    }
    return { ok: false, error: '请输入邮箱验证码。' };
  }

  const row = db
    .prepare(
      `SELECT *
       FROM verification_codes
       WHERE email = ? AND purpose = ? AND used_at IS NULL AND expires_at >= ?
       ORDER BY id DESC
       LIMIT 1`,
    )
    .get(emailIdentifier(email), purpose, now());
  if (!row) return { ok: false, error: '验证码不存在或已过期，请重新发送。' };
  if (row.attempts >= 5) return { ok: false, error: '验证码尝试次数过多，请重新发送。' };

  const expected = Buffer.from(row.code_hash, 'base64');
  const actual = Buffer.from(
    verificationCodeHash(email, purpose, cleanCode, row.salt),
    'base64',
  );
  const matched =
    expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  if (!matched) {
    db.prepare('UPDATE verification_codes SET attempts = attempts + 1 WHERE id = ?').run(
      row.id,
    );
    return { ok: false, error: '验证码不正确。' };
  }
  db.prepare('UPDATE verification_codes SET used_at = ? WHERE id = ?').run(
    now(),
    row.id,
  );
  return { ok: true, bypassed: false };
}

function getUserById(id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id));
}

function getUserByEmail(email) {
  return db.prepare('SELECT * FROM users WHERE email = ?').get(emailIdentifier(email));
}

function authFailureKey(email) {
  return crypto
    .createHmac('sha256', JWT_SECRET)
    .update(`login-failure:${String(email || '').trim().toLowerCase()}`)
    .digest('hex');
}

function cleanupAuthFailures() {
  db.prepare('DELETE FROM auth_failures WHERE failed_at < ?').run(
    now() - Math.max(LOGIN_FAILURE_WINDOW_SECONDS, LOGIN_LOCK_SECONDS) * 3,
  );
}

function getLoginLock(email) {
  cleanupAuthFailures();
  const key = authFailureKey(email);
  const ts = now();
  const rows = db
    .prepare(
      `SELECT failed_at
       FROM auth_failures
       WHERE email_hash = ? AND failed_at >= ?
       ORDER BY failed_at DESC
       LIMIT ?`,
    )
    .all(key, ts - LOGIN_FAILURE_WINDOW_SECONDS, LOGIN_FAILURE_LIMIT);
  if (rows.length < LOGIN_FAILURE_LIMIT) return null;
  const unlockAt = rows[0].failed_at + LOGIN_LOCK_SECONDS;
  if (unlockAt <= ts) return null;
  return {
    unlockAt,
    remainingSeconds: unlockAt - ts,
  };
}

function recordLoginFailure(email) {
  db.prepare('INSERT INTO auth_failures(email_hash, failed_at) VALUES (?, ?)').run(
    authFailureKey(email),
    now(),
  );
}

function clearLoginFailures(email) {
  db.prepare('DELETE FROM auth_failures WHERE email_hash = ?').run(authFailureKey(email));
}

const headerVerificationAttempts = new Map();

function requestIp(req) {
  const remote = String(req.socket?.remoteAddress || 'unknown');
  const trustedProxy = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote);
  if (trustedProxy) {
    const forwarded = String(req.headers['x-forwarded-for'] || '')
      .split(',')[0]
      .trim();
    if (forwarded) return forwarded;
  }
  return remote;
}

function canVerifyEmailHeader(req) {
  const key = requestIp(req);
  const cutoff = now() - HEADER_VERIFICATION_WINDOW_SECONDS;
  const attempts = (headerVerificationAttempts.get(key) || []).filter(
    (timestamp) => timestamp >= cutoff,
  );
  if (attempts.length >= HEADER_VERIFICATION_ATTEMPT_LIMIT) {
    headerVerificationAttempts.set(key, attempts);
    return false;
  }
  attempts.push(now());
  headerVerificationAttempts.set(key, attempts);
  if (headerVerificationAttempts.size > 2000) {
    for (const [ip, timestamps] of headerVerificationAttempts) {
      if (!timestamps.some((timestamp) => timestamp >= cutoff)) {
        headerVerificationAttempts.delete(ip);
      }
    }
  }
  return true;
}

function publicUserLabel(userOrId) {
  const id = typeof userOrId === 'object' ? userOrId.id : userOrId;
  return `用户 #${Number(id).toString(36).toUpperCase().padStart(4, '0')}`;
}

function activeBanInfo(user) {
  if (!user || !user.banned_at) return null;
  if (user.banned_until && Number(user.banned_until) <= now()) return null;
  return {
    at: user.banned_at,
    until: user.banned_until || null,
    reason: user.banned_reason || '违反社区规范',
    permanent: !user.banned_until,
  };
}

function banStatusText(user) {
  const ban = activeBanInfo(user);
  if (!ban) return '';
  return ban.permanent
    ? `账号已被永久封禁：${ban.reason}`
    : `账号已被封禁至 ${formatTimestamp(ban.until)}：${ban.reason}`;
}

function redactEmailText(value) {
  return String(value || '').replace(
    /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
    '[邮箱已隐藏]',
  );
}

function getTokenFrom(req, url, body = {}) {
  const authHeader = req.headers.authorization || '';
  if (authHeader.toLowerCase().startsWith('bearer ')) return authHeader.slice(7).trim();
  return (
    url.searchParams.get('user_token') ||
    body.user_token ||
    body.token ||
    ''
  ).trim();
}

function getOptionalUser(req, url, body = {}) {
  const token = getTokenFrom(req, url, body);
  if (!token) return null;
  return verifyJwt(token);
}

function requireUser(req, url, body = {}) {
  return verifyJwt(getTokenFrom(req, url, body));
}

function requireWritableUser(req, url, body = {}) {
  const user = requireUser(req, url, body);
  const status = banStatusText(user);
  if (status) throw new Error(`${status}。封禁期间可以浏览树洞，但不能发帖、回复、关注、表态或举报。`);
  return user;
}

function requireAdmin(req, url, body = {}) {
  const user = requireUser(req, url, body);
  if (!user.admin) throw new Error('需要管理员权限');
  return user;
}

function addSystemMessage(userId, title, content, options = {}) {
  db.prepare(
    'INSERT INTO system_messages(user_id, title, content, post_id, created_at) VALUES (?, ?, ?, ?, ?)',
  ).run(userId, title, content, options.postId || null, now());
  db.prepare(
    `DELETE FROM system_messages
     WHERE id IN (
       SELECT id FROM system_messages
       WHERE user_id IS ?
       ORDER BY id DESC LIMIT -1 OFFSET ?
     )`,
  ).run(userId || null, SYSTEM_MESSAGE_LIMIT);
}

function addAdminEvent(type, actorUserId, targetUserId, title, details = '') {
  db.prepare(
    `INSERT INTO admin_events(type, actor_user_id, target_user_id, title, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(type, actorUserId || null, targetUserId || null, title, details, now());
}

function readBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('请求内容太大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const raw = await readBody(req);
  if (!raw.trim()) return {};
  return JSON.parse(raw);
}

async function readForm(req) {
  const raw = await readBody(req);
  const params = new URLSearchParams(raw);
  return Object.fromEntries(params.entries());
}

function getPost(id, includeDeleted = false) {
  const sql = includeDeleted
    ? 'SELECT * FROM posts WHERE id = ?'
    : 'SELECT * FROM posts WHERE id = ? AND deleted_at IS NULL';
  return db.prepare(sql).get(Number(id));
}

function postCounters(postId, userId) {
  const reply = db
    .prepare('SELECT COUNT(*) AS count FROM comments WHERE post_id = ? AND deleted_at IS NULL')
    .get(postId).count;
  const likenum = db
    .prepare('SELECT COUNT(*) AS count FROM attentions WHERE post_id = ?')
    .get(postId).count;
  const up = db
    .prepare('SELECT COUNT(*) AS count FROM reactions WHERE post_id = ? AND status = 1')
    .get(postId).count;
  const down = db
    .prepare('SELECT COUNT(*) AS count FROM reactions WHERE post_id = ? AND status = -1')
    .get(postId).count;
  const reaction = userId
    ? db
        .prepare('SELECT status FROM reactions WHERE post_id = ? AND user_id = ?')
        .get(postId, userId)
    : null;
  return {
    reply,
    likenum,
    up_votes: up,
    down_votes: down,
    reaction_status: reaction ? reaction.status : 0,
  };
}

function postPublic(post, user = null) {
  const counters = postCounters(post.id, user ? user.id : null);
  const payload = {
    pid: post.id,
    text: post.text,
    type: post.type,
    url: post.media_path || undefined,
    timestamp: post.created_at,
    likenum: counters.likenum,
    reply: counters.reply,
    tag: post.tag || null,
    room_id: post.room_id || 0,
    up_votes: counters.up_votes,
    down_votes: counters.down_votes,
    reaction_status: counters.reaction_status,
    can_delete: !!(user && (user.admin || user.id === post.author_user_id)),
  };
  if (user && user.admin) {
    payload.author_user_id = post.author_user_id;
    payload.author_label = publicUserLabel(post.author_user_id);
    payload.can_ban_author = user.id !== post.author_user_id;
  }
  return payload;
}

function getAttentionStatus(postId, user) {
  if (!user) return 0;
  const row = db
    .prepare('SELECT 1 AS yes FROM attentions WHERE post_id = ? AND user_id = ?')
    .get(postId, user.id);
  return row ? 1 : 0;
}

function commentPublic(comment, post, viewer = null, floor = null) {
  const payload = {
    cid: comment.id,
    pid: comment.post_id,
    floor: floor || comment.floor || null,
    text: comment.text,
    timestamp: comment.created_at,
    tag: comment.tag || null,
    type: comment.type,
  };
  if (viewer && viewer.admin) {
    payload.author_user_id = comment.author_user_id;
    payload.author_label = publicUserLabel(comment.author_user_id);
    payload.can_ban_author = viewer.id !== comment.author_user_id;
  }
  return payload;
}

function extractHoleReferences(text) {
  const refs = [];
  const seen = new Set();
  const re =
    /(^|[\s(（[【])(#(\d+)(?:(##|#)(\d+))?)(?=$|[\s).,，。;；:：!?！？)）\]】])/g;
  let match;
  while ((match = re.exec(String(text || '')))) {
    const raw = match[2];
    const pid = Number(match[3]);
    const separator = match[4] || '';
    const floor = match[5] ? Number(match[5]) : null;
    const type = separator === '#' ? 'malformed' : floor ? 'comment' : 'post';
    const key = `${type}:${pid}:${floor || ''}:${raw}`;
    if (!seen.has(key)) {
      refs.push({ raw, pid, floor, type });
      seen.add(key);
    }
  }
  return refs;
}

function extractReplyHoleReferences(text) {
  const refs = [];
  const seen = new Set();
  const re =
    /(^|[\s(（[【])RE\s*[:：]\s*(#(\d+)(?:(##|#)(\d+))?)(?=$|[\s).,，。;；:：!?！？)）\]】])/gi;
  let match;
  while ((match = re.exec(String(text || '')))) {
    const raw = match[2];
    const pid = Number(match[3]);
    const separator = match[4] || '';
    const floor = match[5] ? Number(match[5]) : null;
    const type = separator === '#' ? 'malformed' : floor ? 'comment' : 'post';
    const key = `${type}:${pid}:${floor || ''}:${raw}`;
    if (!seen.has(key)) {
      refs.push({ raw, pid, floor, type });
      seen.add(key);
    }
  }
  return refs;
}

function resolveHoleReference(ref) {
  if (ref.type === 'malformed') {
    return { ...ref, valid: false, reason: '回复楼层引用需要使用两个 #，例如 #10001##3' };
  }
  if (ref.floor !== null && ref.floor < 1) {
    return { ...ref, valid: false, reason: '回复楼层不存在' };
  }
  const post = getPost(ref.pid);
  if (!post) return { ...ref, valid: false, reason: '树洞不存在' };
  if (!ref.floor) {
    return {
      ...ref,
      valid: true,
      targetUserId: post.author_user_id,
      targetPostId: post.id,
    };
  }
  const comment = db
    .prepare(
      `SELECT *
       FROM comments
       WHERE post_id = ? AND deleted_at IS NULL
       ORDER BY id ASC
       LIMIT 1 OFFSET ?`,
    )
    .get(post.id, Math.max(0, ref.floor - 1));
  if (!comment) return { ...ref, valid: false, reason: '回复楼层不存在' };
  return {
    ...ref,
    valid: true,
    targetUserId: comment.author_user_id,
    targetPostId: post.id,
    targetCommentId: comment.id,
  };
}

function validateHoleReferences(text) {
  return extractHoleReferences(text).map(resolveHoleReference);
}

function validateReplyHoleReferences(text) {
  return extractReplyHoleReferences(text).map(resolveHoleReference);
}

function notifyCommentCreated(post, author, text) {
  const notified = new Set();
  const notify = (userId, title, content) => {
    if (!userId || userId === author.id || notified.has(userId)) return;
    notified.add(userId);
    addSystemMessage(userId, title, content, { postId: post.id });
  };

  validateReplyHoleReferences(text)
    .filter((ref) => ref.valid && ref.targetUserId)
    .forEach((ref) => {
      const title = ref.floor ? '有人回复了你的回复' : '有人回复了你的树洞';
      const content = ref.floor
        ? `你在 #${ref.pid} 的第 ${ref.floor} 条回复收到了新的回复。`
        : `你发布的 #${ref.pid} 收到了新的回复。`;
      notify(ref.targetUserId, title, content);
    });

  notify(
    post.author_user_id,
    '你的树洞有新回复',
    `你发布的 #${post.id} 收到了新的回复。`,
  );

  const watchers = db
    .prepare('SELECT user_id FROM attentions WHERE post_id = ?')
    .all(post.id);
  for (const watcher of watchers) {
    notify(
      watcher.user_id,
      '关注的树洞有新回复',
      `你关注的 #${post.id} 收到了新的回复。`,
    );
  }
}

function listPosts(user, { page = 1, room = null, tag = '', ids = null } = {}) {
  const offset = (page - 1) * PAGE_SIZE;
  const filters = ['deleted_at IS NULL'];
  const values = [];
  if (room !== null && room !== '' && room !== 'all') {
    filters.push('room_id = ?');
    values.push(Number(room));
  }
  if (tag) {
    filters.push('LOWER(tag) = LOWER(?)');
    values.push(tag);
  }
  if (ids && ids.length === 0) return [];
  if (ids && ids.length) {
    filters.push(`id IN (${ids.map(() => '?').join(',')})`);
    values.push(...ids);
  }
  const rows = db
    .prepare(
      `SELECT * FROM posts WHERE ${filters.join(' AND ')}
       ORDER BY id DESC LIMIT ? OFFSET ?`,
    )
    .all(...values, PAGE_SIZE, offset);
  return rows.map((row) => postPublic(row, user));
}

function searchPosts(user, { page = 1, keyword = '', room = null, tag = '' }) {
  const tokens = keyword
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => token.toLowerCase());
  if (!tokens.length) return listPosts(user, { page, room, tag });
  const roomFilter = room !== null && room !== '' && room !== 'all';
  const tagFilter = !!tag;
  const rows = db
    .prepare(
      `SELECT * FROM posts
       WHERE deleted_at IS NULL
       ${roomFilter ? 'AND room_id = ?' : ''}
       ${tagFilter ? 'AND LOWER(tag) = LOWER(?)' : ''}
       ORDER BY id DESC`,
    )
    .all(
      ...(roomFilter ? [Number(room)] : []),
      ...(tagFilter ? [tag] : []),
    );
  const matched = rows.filter((post) => {
    const comments = db
      .prepare('SELECT text FROM comments WHERE post_id = ? AND deleted_at IS NULL')
      .all(post.id)
      .map((row) => row.text)
      .join(' ');
    const hay = `${post.text} ${comments}`.toLowerCase();
    return tokens.every((token) => hay.includes(token));
  });
  const start = (page - 1) * PAGE_SIZE;
  return matched.slice(start, start + PAGE_SIZE).map((row) => postPublic(row, user));
}

function canPostNow(user) {
  if (user.admin) return { ok: true };
  const since = now() - POST_RATE_LIMIT_WINDOW_SECONDS;
  const recentCount = db
    .prepare('SELECT COUNT(*) AS count FROM posts WHERE author_user_id = ? AND created_at >= ?')
    .get(user.id, since).count;
  if (recentCount < POST_RATE_LIMIT_COUNT) return { ok: true };
  return {
    ok: false,
    msg: `发帖太频繁了，请稍后再试。每分钟最多发表 ${POST_RATE_LIMIT_COUNT} 条。`,
  };
}

function canInteract(res, user) {
  if (!user) {
    holeError(res, '请先登录');
    return false;
  }
  const status = banStatusText(user);
  if (status) {
    holeError(res, `${status}。封禁期间可以浏览树洞，但不能发帖、回复、关注、表态或举报。`);
    return false;
  }
  return true;
}

async function saveImage(base64) {
  const clean = String(base64 || '').replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
  const buffer = Buffer.from(clean, 'base64');
  if (!buffer.length) throw new Error('图片无效');
  if (buffer.length > MAX_IMAGE_INPUT_BYTES) throw new Error('图片原文件过大');
  const encode = (dimension, quality) => sharp(buffer, {
    failOn: 'error',
    limitInputPixels: 40000000,
  })
    .rotate()
    .resize({ width: dimension, height: dimension, fit: 'inside', withoutEnlargement: true })
    .webp({ quality, effort: 5, smartSubsample: true })
    .toBuffer();
  let output = await encode(1280, 52);
  if (output.length > MAX_IMAGE_OUTPUT_BYTES) output = await encode(1080, 42);
  if (output.length > MAX_IMAGE_OUTPUT_BYTES) output = await encode(900, 34);
  if (output.length > MAX_IMAGE_OUTPUT_BYTES) throw new Error('图片压缩后仍然过大');
  const filename = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}.webp`;
  await fs.promises.writeFile(path.join(IMAGE_DIR, filename), output, { flag: 'wx', mode: 0o600 });
  return filename;
}

async function handleAuth(req, res, url) {
  const endpoint = url.pathname.replace(/^\/api\/?/, '');
  const body = req.method === 'POST' ? await readJson(req) : {};

  if (endpoint.startsWith('admin/')) {
    await handleAdminApi(req, res, url, endpoint, body);
    return;
  }

  if (endpoint === 'health' || endpoint === '') {
    jsonResponse(res, { ok: true, service: 'plana-backend' });
    return;
  }

  if (endpoint === 'registration-methods') {
    jsonResponse(res, {
      methods: {
        emailCode: { enabled: EMAIL_CODE_REGISTRATION_ENABLED },
        emailHeader: { enabled: EMAIL_HEADER_REGISTRATION_ENABLED },
      },
      natureResetUrl:
        'https://mts-spd.nature.com/apps/spd.plex?form_type=forgot_password&j_id=18',
      emailHeaderMaxAgeHours: Math.round(EMAIL_HEADER_MAX_AGE_SECONDS / 3600),
    });
    return;
  }

  if (endpoint === 'send-verification-code') {
    if (!EMAIL_CODE_REGISTRATION_ENABLED) {
      return authError(res, '邮箱验证暂不可用，请选择邮箱信头验证。', 503);
    }
    const email = String(body.email || '').trim().toLowerCase();
    const purpose = normalizeVerificationPurpose(body.purpose);
    if (!validEmail(email)) return authError(res, emailPolicyError());
    const verification = createVerificationCode(email, purpose);
    let delivery;
    try {
      delivery = await deliverVerificationEmail(email, purpose, verification.code);
    } catch (error) {
      invalidateVerificationCode(verification.id);
      console.error(`verification email delivery failed: ${error.message}`);
      return authError(res, '验证码邮件暂时无法发送，请稍后重试。', 502);
    }
    const payload = {
      ok: true,
      purpose,
      expiresIn: VERIFICATION_CODE_TTL_SECONDS,
      emailVerificationOptional: EMAIL_VERIFICATION_OPTIONAL,
      message: EMAIL_VERIFICATION_OPTIONAL
        ? '验证码已生成；开发阶段也可以留空直接通过。'
        : delivery.delivered
          ? '验证码已发送。'
          : '验证码已生成。',
    };
    if (DEV_EMAIL_CODE_IN_RESPONSE) payload.devCode = verification.code;
    jsonResponse(res, payload);
    return;
  }

  if (endpoint === 'register') {
    const verificationMethod = String(body.verificationMethod || 'email-code').trim();
    let email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const verificationCode = String(body.verificationCode || body.code || '').trim();
    if (!validPassword(password)) {
      return authError(res, '密码至少 8 位，并包含大写、小写和数字。');
    }

    let verificationSource;
    let verificationFingerprint = null;
    if (verificationMethod === 'email-header') {
      if (!EMAIL_HEADER_REGISTRATION_ENABLED) {
        return authError(res, '邮箱信头验证暂不可用。', 503);
      }
      if (!canVerifyEmailHeader(req)) {
        return authError(res, '信头验证尝试过于频繁，请稍后再试。', 429);
      }
      try {
        const result = await verifyEducationEmailHeader(body.emailHeader, {
          validEmail,
          trustedSigningDomains: NATURE_DKIM_DOMAINS,
          maxAgeSeconds: EMAIL_HEADER_MAX_AGE_SECONDS,
        });
        email = result.email;
        verificationFingerprint = result.fingerprint;
        verificationSource = 'email-header';
      } catch (error) {
        return authError(res, error.message || '邮箱信头验证失败。');
      }
    } else if (verificationMethod === 'email-code') {
      if (!EMAIL_CODE_REGISTRATION_ENABLED) {
        return authError(res, '邮箱验证暂不可用，请选择邮箱信头验证。', 503);
      }
      if (!validEmail(email)) return authError(res, emailPolicyError());
      const codeResult = verifyEmailCode(email, 'register', verificationCode);
      if (!codeResult.ok) return authError(res, codeResult.error);
      verificationSource = codeResult.bypassed ? 'dev-email-bypass' : 'email-code';
    } else {
      return authError(res, '不支持的注册验证方式。');
    }

    if (!validEmail(email)) return authError(res, emailPolicyError());
    if (getUserByEmail(email)) return authError(res, '该邮箱已注册，请直接登录。', 409);
    if (
      verificationFingerprint &&
      db
        .prepare('SELECT 1 FROM registration_verifications WHERE fingerprint = ?')
        .get(verificationFingerprint)
    ) {
      return authError(res, '这份邮箱信头已经用于注册，请直接登录。', 409);
    }

    const passwordRecord = hashPassword(password);
    const ts = now();
    const emailHash = emailIdentifier(email);
    let result;
    db.exec('BEGIN IMMEDIATE;');
    try {
      result = db
        .prepare(
          `INSERT INTO users(
            email, password_hash, password_salt, password_iterations,
            admin, email_verified, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
        )
        .run(
          emailHash,
          passwordRecord.hash,
          passwordRecord.salt,
          PASSWORD_ITERATIONS,
          ADMIN_EMAILS.has(email) ? 1 : 0,
          ts,
          ts,
        );
      if (verificationFingerprint) {
        db.prepare(
          `INSERT INTO registration_verifications(
            fingerprint, email_hash, method, verified_at
          ) VALUES (?, ?, ?, ?)`,
        ).run(verificationFingerprint, emailHash, verificationSource, ts);
      }
      db.exec('COMMIT;');
    } catch (error) {
      db.exec('ROLLBACK;');
      if (String(error.message || '').includes('UNIQUE')) {
        return authError(res, '该邮箱或邮箱信头已经用于注册，请直接登录。', 409);
      }
      throw error;
    }
    const user = getUserById(result.lastInsertRowid);
    jsonResponse(
      res,
      {
        ...sessionPayload(user, verificationSource),
        verificationMethod: verificationSource,
      },
      201,
    );
    return;
  }

  if (endpoint === 'reset-password') {
    const verificationMethod = String(body.verificationMethod || '').trim();
    const newPassword = String(body.newPassword || '');
    if (!validPassword(newPassword)) {
      return authError(res, '新密码至少 8 位，并包含大写、小写和数字。');
    }

    if (verificationMethod === 'email-code') {
      if (!EMAIL_CODE_REGISTRATION_ENABLED) {
        return authError(res, '邮箱验证暂不可用，请选择邮箱信头验证。', 503);
      }
      const email = String(body.email || '').trim().toLowerCase();
      const verificationCode = String(
        body.verificationCode || body.code || '',
      ).trim();
      if (!validEmail(email)) return authError(res, emailPolicyError());
      const codeResult = verifyEmailCode(email, 'reset', verificationCode);
      if (!codeResult.ok) return authError(res, codeResult.error);
      const user = getUserByEmail(email);
      if (!user) return authError(res, '该邮箱尚未注册。', 404);
      const passwordRecord = hashPassword(newPassword);
      db.prepare(
        `UPDATE users
         SET password_hash = ?, password_salt = ?, password_iterations = ?,
             token_version = token_version + 1, updated_at = ?
         WHERE id = ?`,
      ).run(
        passwordRecord.hash,
        passwordRecord.salt,
        PASSWORD_ITERATIONS,
        now(),
        user.id,
      );
      const updated = getUserById(user.id);
      clearLoginFailures(email);
      jsonResponse(res, {
        ...sessionPayload(
          updated,
          codeResult.bypassed ? 'dev-email-bypass' : 'email-code-password-reset',
        ),
        passwordReset: true,
      });
      return;
    }

    if (verificationMethod !== 'email-header') {
      return authError(res, '不支持的密码重置验证方式。');
    }
    if (!EMAIL_HEADER_REGISTRATION_ENABLED) {
      return authError(res, '邮箱信头验证暂不可用。', 503);
    }
    if (!canVerifyEmailHeader(req)) {
      return authError(res, '信头验证尝试过于频繁，请稍后再试。', 429);
    }

    let verification;
    try {
      verification = await verifyEducationEmailHeader(body.emailHeader, {
        validEmail,
        trustedSigningDomains: NATURE_DKIM_DOMAINS,
        maxAgeSeconds: EMAIL_HEADER_MAX_AGE_SECONDS,
      });
    } catch (error) {
      return authError(res, error.message || '邮箱信头验证失败。');
    }
    const user = getUserByEmail(verification.email);
    if (!user) return authError(res, '该邮箱尚未注册。', 404);
    if (
      db
        .prepare('SELECT 1 FROM password_reset_verifications WHERE fingerprint = ?')
        .get(verification.fingerprint)
    ) {
      return authError(res, '这份邮箱信头已经用于重置密码，请重新获取邮件。', 409);
    }

    const passwordRecord = hashPassword(newPassword);
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare(
        `UPDATE users
         SET password_hash = ?, password_salt = ?, password_iterations = ?,
             token_version = token_version + 1, updated_at = ?
         WHERE id = ?`,
      ).run(
        passwordRecord.hash,
        passwordRecord.salt,
        PASSWORD_ITERATIONS,
        now(),
        user.id,
      );
      db.prepare(
        `INSERT INTO password_reset_verifications(fingerprint, email_hash, verified_at)
         VALUES (?, ?, ?)`,
      ).run(verification.fingerprint, emailIdentifier(verification.email), now());
      db.exec('COMMIT;');
    } catch (error) {
      db.exec('ROLLBACK;');
      if (String(error.message || '').includes('UNIQUE')) {
        return authError(res, '这份邮箱信头已经用于重置密码，请重新获取邮件。', 409);
      }
      throw error;
    }
    const updated = getUserById(user.id);
    clearLoginFailures(verification.email);
    jsonResponse(res, {
      ...sessionPayload(updated, 'email-header-password-reset'),
      passwordReset: true,
    });
    return;
  }

  if (endpoint === 'login-with-code') {
    const email = String(body.email || '').trim().toLowerCase();
    const verificationCode = String(body.verificationCode || body.code || '').trim();
    if (!validEmail(email)) return authError(res, emailPolicyError());
    const user = getUserByEmail(email);
    if (!user) return authError(res, '该邮箱尚未注册。', 404);
    const codeResult = verifyEmailCode(email, 'login', verificationCode);
    if (!codeResult.ok) return authError(res, codeResult.error);
    jsonResponse(res, {
      ...sessionPayload(user, codeResult.bypassed ? 'dev-email-bypass' : 'email-code'),
      emailVerificationBypassed: !!codeResult.bypassed,
    });
    return;
  }

  if (endpoint === 'login') {
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const lock = getLoginLock(email);
    if (lock) {
      return authError(
        res,
        `登录失败次数过多，请约 ${Math.ceil(lock.remainingSeconds / 60)} 分钟后再试。`,
        429,
      );
    }
    const user = getUserByEmail(email);
    let passwordOk = false;
    try {
      passwordOk = !!user && verifyPassword(password, user);
    } catch (error) {
      console.error('password verification failed', error);
      passwordOk = false;
    }
    if (!passwordOk) {
      recordLoginFailure(email);
      return authError(res, '邮箱或密码不正确。', 401);
    }
    clearLoginFailures(email);
    jsonResponse(res, sessionPayload(user));
    return;
  }

  if (endpoint === 'token') {
    try {
      const user = verifyJwt(String(body.token || '').trim());
      jsonResponse(res, { token: String(body.token).trim(), imported: true, user: userPublic(user) });
    } catch (error) {
      authError(res, error.message, 401);
    }
    return;
  }

  if (endpoint === 'change-password') {
    let user;
    try {
      user = verifyJwt(String(body.token || '').trim());
    } catch (error) {
      return authError(res, error.message, 401);
    }
    const currentPassword = String(body.currentPassword || '');
    const newPassword = String(body.newPassword || '');
    if (!verifyPassword(currentPassword, user)) return authError(res, '当前密码不正确。', 401);
    if (!validPassword(newPassword)) {
      return authError(res, '新密码至少 8 位，并包含大写、小写和数字。');
    }
    const passwordRecord = hashPassword(newPassword);
    db.prepare(
      `UPDATE users
       SET password_hash = ?, password_salt = ?, password_iterations = ?,
           token_version = token_version + 1, updated_at = ?
       WHERE id = ?`,
    ).run(passwordRecord.hash, passwordRecord.salt, PASSWORD_ITERATIONS, now(), user.id);
    const updated = getUserById(user.id);
    jsonResponse(res, { token: issueToken(updated), user: userPublic(updated) });
    return;
  }

  if (endpoint === 'me') {
    try {
      const user = requireUser(req, url, body);
      jsonResponse(res, { user: userPublic(user) });
    } catch (error) {
      authError(res, error.message, 401);
    }
    return;
  }

  authError(res, '未知接口', 404);
}

function adminOverview() {
  const stats = {
    openReports: db.prepare("SELECT COUNT(*) AS count FROM reports WHERE status = 'open'").get().count,
    totalReports: db.prepare('SELECT COUNT(*) AS count FROM reports').get().count,
    users: db.prepare('SELECT COUNT(*) AS count FROM users').get().count,
    bannedUsers: db
      .prepare('SELECT COUNT(*) AS count FROM users WHERE banned_at IS NOT NULL AND (banned_until IS NULL OR banned_until > ?)')
      .get(now()).count,
    posts: db.prepare('SELECT COUNT(*) AS count FROM posts WHERE deleted_at IS NULL').get().count,
  };
  const reports = db
    .prepare(
      `SELECT r.id, r.post_id, r.reason, r.status, r.created_at, r.handled_at, r.resolution_note,
              r.reporter_user_id,
              author.id AS author_user_id, author.banned_at AS author_banned_at,
              author.banned_until AS author_banned_until, author.banned_reason AS author_banned_reason,
              p.text AS post_text, p.tag AS post_tag, p.deleted_at AS post_deleted_at
       FROM reports r
       JOIN posts p ON p.id = r.post_id
       JOIN users author ON author.id = p.author_user_id
       ORDER BY CASE r.status WHEN 'open' THEN 0 ELSE 1 END, r.id DESC
       LIMIT 80`,
    )
    .all()
    .map((report) => ({
      ...report,
      reporter_label: publicUserLabel(report.reporter_user_id),
      author_label: publicUserLabel(report.author_user_id),
      author_banned_active: !!activeBanInfo({
        banned_at: report.author_banned_at,
        banned_until: report.author_banned_until,
        banned_reason: report.author_banned_reason,
      }),
    }));
  const users = db
    .prepare(
      `SELECT u.id, u.admin, u.banned_at, u.banned_until, u.banned_reason, u.created_at, u.updated_at,
              (SELECT COUNT(*) FROM posts p WHERE p.author_user_id = u.id AND p.deleted_at IS NULL) AS post_count,
              (SELECT COUNT(*) FROM reports r WHERE r.reporter_user_id = u.id) AS report_count
       FROM users u
       ORDER BY u.id DESC
       LIMIT 120`,
    )
    .all()
    .map((user) => ({
      ...user,
      label: publicUserLabel(user.id),
      banned_active: !!activeBanInfo(user),
    }));
  const events = db
    .prepare(
      `SELECT e.id, e.type, e.title, e.details, e.created_at,
              e.actor_user_id,
              e.target_user_id
       FROM admin_events e
       ORDER BY e.id DESC
       LIMIT 100`,
    )
    .all()
    .map((event) => ({
      ...event,
      title: redactEmailText(event.title),
      details: redactEmailText(event.details),
      actor_label: event.actor_user_id ? publicUserLabel(event.actor_user_id) : null,
      target_label: event.target_user_id ? publicUserLabel(event.target_user_id) : null,
    }));
  return { stats, reports, users, events };
}

function banUser(admin, targetUserId, reason, options = {}) {
  const target = getUserById(targetUserId);
  if (!target) throw new Error('用户不存在');
  if (target.admin) throw new Error('不能封禁管理员账号');
  const cleanReason = String(reason || '').trim() || '违反社区规范';
  const durationDays = Number(options.durationDays || 0);
  const ts = now();
  const bannedUntil = durationDays > 0 ? ts + Math.ceil(durationDays * 86400) : null;
  const durationText = bannedUntil
    ? `至 ${formatTimestamp(bannedUntil)}`
    : '永久';
  db.prepare(
    `UPDATE users
     SET banned_at = ?, banned_until = ?, banned_reason = ?, banned_by_user_id = ?,
         updated_at = ?
     WHERE id = ?`,
  ).run(ts, bannedUntil, cleanReason.slice(0, 1000), admin.id, ts, target.id);

  const openReports = db
    .prepare(
      `SELECT r.id, r.post_id, r.reporter_user_id
       FROM reports r
       JOIN posts p ON p.id = r.post_id
       WHERE p.author_user_id = ? AND r.status = 'open'`,
    )
    .all(target.id);

  if (openReports.length) {
    db.prepare(
      `UPDATE reports
       SET status = 'accepted', handled_by_user_id = ?, handled_at = ?,
           resolution_note = ?
       WHERE id IN (${openReports.map(() => '?').join(',')})`,
    ).run(
      admin.id,
      ts,
      `相关账号已被封禁（${durationText}），举报自动完成。`,
      ...openReports.map((report) => report.id),
    );
    for (const report of openReports) {
      addSystemMessage(
        report.reporter_user_id,
        '举报处理通知',
        `你提交的 #${report.post_id} 举报已完成处理：相关账号已被封禁（${durationText}）。`,
        { postId: report.post_id },
      );
    }
  }

  addSystemMessage(
    target.id,
    '账号已被封禁',
    `你的账号于 ${formatTimestamp(ts)} 被封禁（${durationText}）。\n原因：${cleanReason}\n封禁期间仍可浏览树洞与查看系统消息，但不能发帖、回复、关注、表态或举报。`,
    options.postId ? { postId: options.postId } : {},
  );
  addAdminEvent(
    'ban',
    admin.id,
    target.id,
    `${publicUserLabel(admin)} 封禁 ${publicUserLabel(target)}`,
    `时长：${durationText}；原因：${cleanReason}`,
  );
}

function unbanUser(admin, targetUserId) {
  const target = getUserById(targetUserId);
  if (!target) throw new Error('用户不存在');
  const ts = now();
  db.prepare(
    `UPDATE users
     SET banned_at = NULL, banned_until = NULL, banned_reason = NULL, banned_by_user_id = NULL,
         updated_at = ?
     WHERE id = ?`,
  ).run(ts, target.id);
  addSystemMessage(
    target.id,
    '账号封禁已解除',
    `你的账号于 ${formatTimestamp(ts)} 解除封禁。`,
  );
  addAdminEvent(
    'unban',
    admin.id,
    target.id,
    `${publicUserLabel(admin)} 解封 ${publicUserLabel(target)}`,
    '',
  );
}

function adminPostDetail(pid, admin) {
  const post = getPost(pid, true);
  if (!post) throw new Error('帖子不存在');
  const comments = db
    .prepare('SELECT * FROM comments WHERE post_id = ? AND deleted_at IS NULL ORDER BY id ASC')
    .all(post.id)
    .map((comment, index) => commentPublic(comment, post, admin, index + 1));
  return {
    post: postPublic(post, admin),
    comments,
  };
}

async function handleAdminApi(req, res, url, endpoint, body) {
  let admin;
  try {
    admin = requireAdmin(req, url, body);
  } catch (error) {
    return authError(res, error.message, 403);
  }

  if (endpoint === 'admin/overview') {
    jsonResponse(res, {
      admin: { id: admin.id, label: publicUserLabel(admin), admin: true },
      ...adminOverview(),
    });
    return;
  }

  if (endpoint === 'admin/report-action') {
    const reportId = Number(body.reportId || 0);
    const action = body.action === 'reject' ? 'rejected' : 'accepted';
    const report = db
      .prepare(
        `SELECT r.*, p.author_user_id, p.id AS post_id
         FROM reports r
         JOIN posts p ON p.id = r.post_id
         WHERE r.id = ?`,
      )
      .get(reportId);
    if (!report) return authError(res, '举报不存在', 404);
    if (report.status !== 'open') return authError(res, '举报已处理', 409);
    const note = String(body.note || '').trim();
    const ts = now();
    db.prepare(
      `UPDATE reports
       SET status = ?, handled_by_user_id = ?, handled_at = ?, resolution_note = ?
       WHERE id = ?`,
    ).run(action, admin.id, ts, note.slice(0, 1000), reportId);
    if (action === 'accepted' && body.deletePost) {
      db.prepare('UPDATE posts SET deleted_at = ?, updated_at = ? WHERE id = ?').run(
        ts,
        ts,
        report.post_id,
      );
    }
    if (action === 'accepted' && body.banAuthor) {
      banUser(admin, report.author_user_id, body.banReason || note || report.reason, {
        durationDays: Number(body.durationDays || 0),
        postId: report.post_id,
      });
    } else if (action === 'accepted') {
      addSystemMessage(
        report.author_user_id,
        '举报处理通知',
        `你发布的 #${report.post_id} 收到举报并已被管理员处理。${note ? '\n备注：' + note : ''}`,
        { postId: report.post_id },
      );
    }
    addSystemMessage(
      report.reporter_user_id,
      '举报处理通知',
      action === 'accepted'
        ? `你提交的 #${report.post_id} 举报已完成处理。${body.banAuthor ? '相关账号已被封禁。' : ''}${note ? '\n备注：' + note : ''}`
        : `你提交的 #${report.post_id} 举报已被驳回。${note ? '\n备注：' + note : ''}`,
      { postId: report.post_id },
    );
    addAdminEvent(
      'report_action',
      admin.id,
      report.author_user_id,
      `${publicUserLabel(admin)} ${action === 'accepted' ? '接受' : '驳回'}举报 #${reportId}`,
      `帖子：#${report.post_id}${note ? '；备注：' + note : ''}`,
    );
    jsonResponse(res, { ok: true });
    return;
  }

  if (endpoint === 'admin/post-detail') {
    try {
      jsonResponse(res, adminPostDetail(Number(body.pid || 0), admin));
    } catch (error) {
      authError(res, error.message, 404);
    }
    return;
  }

  if (endpoint === 'admin/ban-user') {
    banUser(admin, Number(body.userId || 0), body.reason, {
      durationDays: Number(body.durationDays || 0),
      postId: Number(body.postId || 0) || null,
    });
    jsonResponse(res, { ok: true });
    return;
  }

  if (endpoint === 'admin/unban-user') {
    unbanUser(admin, Number(body.userId || 0));
    jsonResponse(res, { ok: true });
    return;
  }

  authError(res, '未知管理员接口', 404);
}

function userPublic(user) {
  const ban = activeBanInfo(user);
  return {
    id: user.id,
    admin: !!user.admin,
    emailVerified: !!user.email_verified,
    bannedAt: ban ? ban.at : null,
    bannedUntil: ban ? ban.until : null,
    bannedReason: ban ? ban.reason : null,
    banPermanent: ban ? ban.permanent : false,
  };
}

function sessionPayload(user, source = 'password') {
  const ts = now();
  addSystemMessage(
    user.id,
    '登录提醒',
    `你的账号于 ${formatTimestamp(ts)} 登录墨大树洞。`,
  );
  addAdminEvent(
    'login',
    user.id,
    user.id,
    `${publicUserLabel(user)} 登录`,
    `登录时间：${formatTimestamp(ts)}；方式：${source}`,
  );
  return { token: issueToken(user, source), user: userPublic(user) };
}

async function handleHoleApi(req, res, url) {
  const body = req.method === 'POST' ? await readForm(req) : {};
  const action = url.searchParams.get('action') || '';

  let user = null;
  try {
    user = getOptionalUser(req, url, body);
  } catch (error) {
    if (
      [
        'getlist',
        'getcomment',
        'getone',
        'search',
        'getannouncement',
      ].includes(action)
    ) {
      user = null;
    } else {
      return holeError(res, error.message);
    }
  }

  if (action === 'getlist') {
    const page = Number(url.searchParams.get('p') || 1);
    const room = url.searchParams.get('room_id');
    holeOk(res, { data: listPosts(user, { page, room }), timestamp: now() });
    return;
  }

  if (action === 'search') {
    const page = Number(url.searchParams.get('page') || 1);
    const keyword = url.searchParams.get('keywords') || '';
    const room = url.searchParams.get('room_id');
    const tag = (url.searchParams.get('tag') || '').trim().replace(/^#+/, '').slice(0, 16);
    holeOk(res, { data: searchPosts(user, { page, keyword, room, tag }), timestamp: now() });
    return;
  }

  if (action === 'getone') {
    const post = getPost(url.searchParams.get('pid'));
    if (!post) return holeError(res, '没有这条树洞');
    holeOk(res, { data: postPublic(post, user) });
    return;
  }

  if (action === 'getcomment') {
    const post = getPost(url.searchParams.get('pid'));
    if (!post) return holeOk(res, { data: [], attention: 0 });
    const comments = db
      .prepare('SELECT * FROM comments WHERE post_id = ? AND deleted_at IS NULL ORDER BY id ASC')
      .all(post.id)
      .map((comment, index) => commentPublic(comment, post, user, index + 1));
    holeOk(res, { data: comments, attention: getAttentionStatus(post.id, user) });
    return;
  }

  if (action === 'validaterefs') {
    if (!user) return holeError(res, '请先登录');
    const refs = validateHoleReferences(String(body.text || url.searchParams.get('text') || ''));
    holeOk(res, {
      data: refs,
      invalid: refs.filter((ref) => !ref.valid),
    });
    return;
  }

  if (action === 'getattention') {
    if (!user) return holeError(res, '请先登录');
    const rows = db
      .prepare(
        `SELECT p.*
         FROM attentions a
         JOIN posts p ON p.id = a.post_id
         WHERE a.user_id = ? AND p.deleted_at IS NULL
         ORDER BY a.created_at DESC`,
      )
      .all(user.id);
    holeOk(res, { data: rows.map((row) => postPublic(row, user)) });
    return;
  }

  if (action === 'dopost') {
    if (!canInteract(res, user)) return;
    const rateLimit = canPostNow(user);
    if (!rateLimit.ok) return holeError(res, rateLimit.msg);
    const text = String(body.text || '').trim();
    if (!text) return holeError(res, '内容不能为空');
    const type = body.type === 'image' && body.data ? 'image' : 'text';
    let mediaPath = null;
    try {
      if (type === 'image') mediaPath = await saveImage(body.data);
    } catch (error) {
      return holeError(res, error.message);
    }
    const ts = now();
    const tag = String(body.tag || '').trim().replace(/^#+/, '').slice(0, 16) || null;
    const room = Number(body.room_id || 0);
    const result = db
      .prepare(
        `INSERT INTO posts(author_user_id, text, type, media_path, room_id, tag, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(user.id, text.slice(0, 10000), type, mediaPath, room, tag, ts, ts);
    const notified = new Set([user.id]);
    validateReplyHoleReferences(text)
      .filter((ref) => ref.valid && ref.targetUserId && !notified.has(ref.targetUserId))
      .forEach((ref) => {
        notified.add(ref.targetUserId);
        addSystemMessage(
          ref.targetUserId,
          ref.floor ? '有人回复了你的回复' : '有人回复了你的树洞',
          ref.floor
            ? `你在 #${ref.pid} 的第 ${ref.floor} 条回复收到了新的回复。`
            : `你发布的 #${ref.pid} 收到了新的回复。`,
          { postId: result.lastInsertRowid },
        );
      });
    holeOk(res, { data: result.lastInsertRowid, pid: result.lastInsertRowid });
    return;
  }

  if (action === 'docomment') {
    if (!canInteract(res, user)) return;
    const post = getPost(body.pid || url.searchParams.get('pid'));
    const text = String(body.text || '').trim();
    if (!post) return holeError(res, '树洞不存在');
    if (!text) return holeError(res, '回复不能为空');
    const ts = now();
    db.prepare(
      `INSERT INTO comments(post_id, author_user_id, text, type, tag, created_at)
       VALUES (?, ?, ?, 'text', NULL, ?)`,
    ).run(post.id, user.id, text.slice(0, 10000), ts);
    notifyCommentCreated(post, user, text);
    holeOk(res, { msg: 'ok' });
    return;
  }

  if (action === 'attention') {
    if (!canInteract(res, user)) return;
    const post = getPost(body.pid || url.searchParams.get('pid'));
    if (!post) return holeError(res, '树洞不存在');
    const enabled = String(body.switch || url.searchParams.get('switch') || '') === '1';
    if (enabled) {
      db.prepare(
        'INSERT OR IGNORE INTO attentions(user_id, post_id, created_at) VALUES (?, ?, ?)',
      ).run(user.id, post.id, now());
    } else {
      db.prepare('DELETE FROM attentions WHERE user_id = ? AND post_id = ?').run(
        user.id,
        post.id,
      );
    }
    holeOk(res, { msg: 'ok' });
    return;
  }

  if (action === 'reaction') {
    if (!canInteract(res, user)) return;
    const post = getPost(body.pid || url.searchParams.get('pid'));
    if (!post) return holeError(res, '树洞不存在');
    const status = Number(body.status || 0);
    if (status === 0) {
      db.prepare('DELETE FROM reactions WHERE user_id = ? AND post_id = ?').run(
        user.id,
        post.id,
      );
    } else if (status === 1 || status === -1) {
      const ts = now();
      db.prepare(
        `INSERT INTO reactions(user_id, post_id, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id, post_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`,
      ).run(user.id, post.id, status, ts, ts);
    } else {
      return holeError(res, '无效的表态');
    }
    const counters = postCounters(post.id, user.id);
    holeOk(res, {
      data: {
        up_votes: counters.up_votes,
        down_votes: counters.down_votes,
        reaction_status: counters.reaction_status,
      },
    });
    return;
  }

  if (action === 'dodelete') {
    if (!canInteract(res, user)) return;
    const post = getPost(body.pid || url.searchParams.get('pid'));
    if (!post) return holeError(res, '树洞不存在');
    if (!user.admin && post.author_user_id !== user.id) {
      return holeError(res, '只能删除自己发布的树洞');
    }
    db.prepare('UPDATE posts SET deleted_at = ?, updated_at = ? WHERE id = ?').run(
      now(),
      now(),
      post.id,
    );
    holeOk(res, { msg: 'ok' });
    return;
  }

  if (action === 'report') {
    if (!canInteract(res, user)) return;
    const post = getPost(body.pid || url.searchParams.get('pid'));
    const reason = String(body.reason || '').trim() || '未填写原因';
    if (!post) return holeError(res, '树洞不存在');
    db.prepare(
      'INSERT INTO reports(reporter_user_id, post_id, reason, created_at) VALUES (?, ?, ?, ?)',
    ).run(user.id, post.id, reason.slice(0, 1000), now());
    addAdminEvent(
      'report',
      user.id,
      post.author_user_id,
      `${publicUserLabel(user)} 举报 #${post.id}`,
      `理由：${reason.slice(0, 1000)}`,
    );
    holeOk(res, { msg: 'ok' });
    return;
  }

  if (action === 'getannouncement') {
    const rows = db
      .prepare('SELECT id, text, created_at AS timestamp FROM announcements WHERE deleted_at IS NULL ORDER BY id DESC')
      .all();
    holeOk(res, { data: rows });
    return;
  }

  if (action === 'doannounce') {
    if (!user || !user.admin) return holeError(res, '仅管理员可发布公告');
    const text = String(body.text || '').trim();
    if (!text) return holeError(res, '公告内容不能为空');
    const ts = now();
    const result = db
      .prepare('INSERT INTO announcements(text, author_user_id, created_at) VALUES (?, ?, ?)')
      .run(text.slice(0, 1000), user.id, ts);
    addAdminEvent(
      'announcement',
      user.id,
      null,
      `${publicUserLabel(user)} 发布公告`,
      text.slice(0, 1000),
    );
    holeOk(res, {
      data: {
        id: result.lastInsertRowid,
        text: text.slice(0, 1000),
        timestamp: ts,
      },
    });
    return;
  }

  if (action === 'editannounce') {
    if (!user || !user.admin) return holeError(res, '仅管理员可编辑公告');
    const id = Number(body.id || 0);
    const text = String(body.text || '').trim();
    if (!id) return holeError(res, '公告不存在');
    if (!text) return holeError(res, '公告内容不能为空');
    const result = db
      .prepare('UPDATE announcements SET text = ? WHERE id = ? AND deleted_at IS NULL')
      .run(text.slice(0, 1000), id);
    if (!result.changes) return holeError(res, '公告不存在或已删除');
    addAdminEvent(
      'announcement',
      user.id,
      null,
      `${publicUserLabel(user)} 编辑公告 #${id}`,
      text.slice(0, 1000),
    );
    holeOk(res, { msg: 'ok' });
    return;
  }

  if (action === 'delannounce') {
    if (!user || !user.admin) return holeError(res, '仅管理员可删除公告');
    const id = Number(body.id || 0);
    db.prepare('UPDATE announcements SET deleted_at = ? WHERE id = ?').run(now(), id);
    addAdminEvent(
      'announcement',
      user.id,
      null,
      `${publicUserLabel(user)} 删除公告 #${id}`,
      '',
    );
    holeOk(res, { msg: 'ok' });
    return;
  }

  holeError(res, `unknown action: ${action}`);
}

async function handleSystemMessage(req, res, url) {
  let user;
  try {
    user = requireUser(req, url);
  } catch (error) {
    return jsonResponse(res, { error: error.message }, 401);
  }
  const rows = db
    .prepare(
      `SELECT id, title, content, post_id AS postId, created_at AS timestamp
       FROM system_messages
       WHERE user_id IS NULL OR user_id = ?
       ORDER BY id DESC
       LIMIT 50`,
    )
    .all(user.id);
  jsonResponse(res, { result: rows });
}

async function handleResetUserToken(req, res, url) {
  let body = {};
  try {
    body = await readJson(req);
    const user = verifyJwt(String(body.user_token || '').trim());
    const email = String(body.uid || '').trim().toLowerCase();
    if (emailIdentifier(email) !== user.email) {
      return jsonResponse(res, { error: '邮箱不匹配' }, 400);
    }
    db.prepare('UPDATE users SET token_version = token_version + 1, updated_at = ? WHERE id = ?').run(
      now(),
      user.id,
    );
    jsonResponse(res, { result: 'ok' });
  } catch (error) {
    jsonResponse(res, { error: error.message }, 401);
  }
}

function adminPageHtml() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Admin · 墨大树洞</title>
  <style>
    :root {
      --bg: #f5f6f8;
      --panel: #ffffff;
      --text: #14171f;
      --muted: #687386;
      --line: #d9dee8;
      --brand: #000e46;
      --brand-soft: #eef1f8;
      --danger: #b22f3f;
      --success: #237451;
      --warning: #9a6200;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
      line-height: 1.45;
    }
    button, input, textarea {
      font: inherit;
    }
    button {
      border: 0;
      border-radius: 7px;
      padding: 8px 12px;
      background: var(--brand);
      color: #fff;
      font-weight: 700;
      cursor: pointer;
    }
    button.secondary {
      background: var(--brand-soft);
      color: var(--brand);
    }
    button.danger {
      background: var(--danger);
    }
    button:disabled {
      opacity: .55;
      cursor: default;
    }
    input, textarea {
      width: 100%;
      border: 1px solid var(--line);
      border-radius: 7px;
      padding: 9px 10px;
      background: #fff;
      color: var(--text);
      outline: none;
    }
    input:focus, textarea:focus {
      border-color: var(--brand);
    }
    textarea {
      min-height: 72px;
      resize: vertical;
    }
    [hidden] {
      display: none !important;
    }
    .shell {
      max-width: 1180px;
      margin: 0 auto;
      padding: 28px 22px 48px;
    }
    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      margin-bottom: 22px;
    }
    .brand h1 {
      margin: 0;
      font-size: 28px;
      letter-spacing: 0;
    }
    .brand p {
      margin: 4px 0 0;
      color: var(--muted);
      font-size: 14px;
    }
    .panel {
      background: var(--panel);
      border: 1px solid var(--line);
      border-radius: 8px;
      padding: 18px;
      box-shadow: 0 8px 24px rgba(0, 0, 0, .05);
    }
    .login-panel {
      max-width: 440px;
      margin: 70px auto;
    }
    .login-panel h2,
    .section h2 {
      margin: 0 0 12px;
      font-size: 20px;
    }
    .login-panel label,
    .field label {
      display: block;
      margin: 12px 0 6px;
      font-weight: 700;
      font-size: 13px;
    }
    .login-actions {
      display: flex;
      gap: 8px;
      align-items: center;
      margin-top: 16px;
    }
    .admin-nav {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin: 0 0 16px;
    }
    .admin-nav button {
      border-radius: 7px;
      padding: 7px 11px;
      background: var(--panel);
      border: 1px solid var(--line);
      color: var(--brand);
      font-weight: 800;
      font-size: 13px;
      box-shadow: none;
    }
    .admin-nav button.active {
      background: var(--brand);
      border-color: var(--brand);
      color: #fff;
    }
    .admin-tab-panel {
      display: none;
    }
    .admin-tab-panel.active {
      display: block;
    }
    .status {
      color: var(--muted);
      min-height: 20px;
      font-size: 13px;
      margin-top: 12px;
    }
    .status.error {
      color: var(--danger);
    }
    .status.success {
      color: var(--success);
    }
    .stats {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 12px;
      margin-bottom: 18px;
    }
    .stat {
      background: var(--panel);
      border: 1px solid var(--line);
      border-radius: 8px;
      padding: 14px;
    }
    .stat b {
      display: block;
      font-size: 24px;
    }
    .stat span {
      color: var(--muted);
      font-size: 13px;
    }
    .layout {
      display: grid;
      grid-template-columns: minmax(0, 1.5fr) minmax(320px, .9fr);
      gap: 16px;
    }
    .overview-grid {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(280px, .6fr);
      gap: 16px;
    }
    .section {
      margin-bottom: 16px;
    }
    .toolbar {
      display: flex;
      gap: 8px;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 12px;
    }
    .toolbar input {
      max-width: 300px;
    }
    .report-card {
      border: 1px solid var(--line);
      border-radius: 8px;
      padding: 14px;
      margin-bottom: 12px;
      background: #fff;
    }
    .report-head {
      display: flex;
      gap: 10px;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 8px;
    }
    .report-title {
      display: flex;
      gap: 8px;
      align-items: center;
      flex-wrap: wrap;
      font-weight: 800;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      border-radius: 999px;
      padding: 2px 8px;
      font-size: 12px;
      font-weight: 800;
      background: var(--brand-soft);
      color: var(--brand);
    }
    .badge.open {
      background: #fff3d6;
      color: var(--warning);
    }
    .badge.accepted {
      background: #e6f4ec;
      color: var(--success);
    }
    .badge.rejected {
      background: #f0f2f5;
      color: var(--muted);
    }
    .meta {
      color: var(--muted);
      font-size: 13px;
    }
    .post-preview {
      white-space: pre-wrap;
      background: #f7f8fb;
      border-radius: 7px;
      padding: 10px;
      margin: 10px 0;
      max-height: 150px;
      overflow: auto;
    }
    .report-controls {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(210px, .6fr);
      gap: 10px;
      align-items: start;
    }
    .checks {
      display: grid;
      gap: 7px;
      font-size: 13px;
    }
    .checks label {
      display: flex;
      gap: 7px;
      align-items: center;
    }
    .checks input[type="checkbox"] {
      width: auto;
    }
    .button-row {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 10px;
    }
    .post-search-row {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto auto;
      gap: 8px;
      align-items: center;
    }
    .post-detail {
      margin-top: 12px;
    }
    .post-detail pre {
      white-space: pre-wrap;
      margin: 8px 0 0;
      background: #f7f8fb;
      border-radius: 7px;
      padding: 10px;
      max-height: 180px;
      overflow: auto;
    }
    .comment-mini {
      border-top: 1px solid var(--line);
      padding: 9px 0;
    }
    .user-row,
    .event-row {
      border-top: 1px solid var(--line);
      padding: 11px 0;
    }
    #users {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
      gap: 12px;
    }
    #users .user-row {
      border: 1px solid var(--line);
      border-radius: 8px;
      padding: 14px;
      background: #fff;
    }
    #users .user-row:first-child {
      border-top: 1px solid var(--line);
      padding-top: 14px;
    }
    .user-row:first-child,
    .event-row:first-child {
      border-top: 0;
      padding-top: 0;
    }
    .user-main {
      display: flex;
      gap: 8px;
      justify-content: space-between;
      align-items: center;
    }
    .user-email {
      font-weight: 800;
      word-break: break-all;
    }
    .empty {
      color: var(--muted);
      padding: 18px 0;
      text-align: center;
    }
    @keyframes lui-ripple {
      to { transform: scale(4); opacity: 0; }
    }
    .lui-ripple-layer {
      position: absolute;
      inset: 0;
      overflow: hidden;
      border-radius: inherit;
      pointer-events: none;
    }
    .lui-ripple {
      position: absolute;
      border-radius: 50%;
      transform: scale(0);
      pointer-events: none;
      background-color: currentColor;
      opacity: .22;
      animation: lui-ripple 600ms linear;
    }
    @media (max-width: 860px) {
      .stats {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
      .layout,
      .overview-grid,
      .report-controls,
      .post-search-row {
        grid-template-columns: 1fr;
      }
      .topbar {
        align-items: flex-start;
        flex-direction: column;
      }
    }
  </style>
</head>
<body>
  <main class="shell">
    <header class="topbar">
      <div class="brand">
        <h1>墨大树洞 Admin</h1>
        <p>处理举报、封禁账号、查看登录与后台事件。</p>
      </div>
      <div>
        <button class="secondary" id="refreshBtn" hidden>刷新</button>
        <button class="secondary" id="logoutBtn" hidden>退出管理</button>
      </div>
    </header>

    <nav class="admin-nav" id="adminNav" hidden>
      <button type="button" class="active" data-admin-tab="overview">概览</button>
      <button type="button" data-admin-tab="reports">举报</button>
      <button type="button" data-admin-tab="postLookup">PID 查询</button>
      <button type="button" data-admin-tab="users">用户</button>
      <button type="button" data-admin-tab="events">事件</button>
    </nav>

    <section class="panel login-panel" id="authPanel">
      <h2>管理员登录</h2>
      <form id="loginForm">
        <label>管理员邮箱</label>
        <input id="email" type="email" autocomplete="username" placeholder="name@student.unimelb.edu.au">
        <label>密码</label>
        <input id="password" type="password" autocomplete="current-password" placeholder="输入密码">
        <label>或粘贴已有管理员 Token</label>
        <textarea id="adminToken" rows="3" placeholder="已有管理员登录状态可直接导入"></textarea>
        <div class="login-actions">
          <button type="submit">进入后台</button>
          <button class="secondary" type="button" id="useSavedBtn">使用已保存登录</button>
        </div>
        <div class="status" id="loginStatus"></div>
      </form>
    </section>

    <section id="dashboard" hidden>
      <section class="admin-tab-panel active" id="tab-overview">
        <div class="stats" id="stats"></div>
        <div class="overview-grid">
          <section class="panel section">
            <div class="toolbar">
              <h2>待处理举报</h2>
              <button type="button" class="secondary" data-jump-tab="reports">查看举报</button>
            </div>
            <div id="overviewReports"></div>
          </section>
          <section class="panel section">
            <div class="toolbar">
              <h2>最近事件</h2>
              <button type="button" class="secondary" data-jump-tab="events">查看全部</button>
            </div>
            <div id="overviewEvents"></div>
          </section>
        </div>
      </section>
      <section class="panel section admin-tab-panel" id="tab-reports">
        <div class="toolbar">
          <h2>举报处理</h2>
          <span class="meta" id="reportCount"></span>
        </div>
        <div id="reports"></div>
      </section>
      <section class="panel section admin-tab-panel" id="tab-postLookup">
        <div class="toolbar">
          <h2>PID 查询</h2>
          <span class="meta">按 PID 查看帖子、跳转前台、封禁匿名用户</span>
        </div>
        <div class="post-search-row">
          <input id="postPidInput" type="search" placeholder="输入 PID，例如 10004">
          <button type="button" id="loadPostBtn">查询</button>
          <button type="button" class="secondary" id="openPostBtn">前台打开</button>
        </div>
        <div id="postDetail" class="post-detail"></div>
      </section>
      <section class="panel section admin-tab-panel" id="tab-users">
        <div class="toolbar">
          <h2>用户</h2>
          <input id="userFilter" type="search" placeholder="搜索匿名编号或 ID">
        </div>
        <div id="users"></div>
      </section>
      <section class="panel section admin-tab-panel" id="tab-events">
        <div class="toolbar">
          <h2>后台事件</h2>
        </div>
        <div id="events"></div>
      </section>
    </section>
  </main>

  <script>
    (function () {
      var state = {
        token: localStorage.getItem('PLANA_ADMIN_TOKEN') || localStorage.getItem('TOKEN') || '',
        data: null
      };
      var frontendUrl = ${JSON.stringify(FRONTEND_URL)};
      var $ = function (id) { return document.getElementById(id); };
      var esc = function (value) {
        return String(value == null ? '' : value)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');
      };
      var time = function (ts) {
        if (!ts) return '-';
        return new Date(ts * 1000).toLocaleString('zh-CN', { hour12: false });
      };
      var setStatus = function (text, type) {
        $('loginStatus').textContent = text || '';
        $('loginStatus').className = 'status' + (type ? ' ' + type : '');
      };
      var api = async function (endpoint, body) {
        var payload = Object.assign({}, body || {}, { token: state.token });
        var response = await fetch('/api/admin/' + endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        var data = await response.json();
        if (!response.ok || data.error) {
          throw new Error(data.error || '请求失败');
        }
        return data;
      };
      var renderStats = function (stats) {
        var items = [
          ['待处理举报', stats.openReports],
          ['累计举报', stats.totalReports],
          ['用户数', stats.users],
          ['封禁账号', stats.bannedUsers],
          ['可见帖子', stats.posts]
        ];
        $('stats').innerHTML = items.map(function (item) {
          return '<div class="stat"><b>' + esc(item[1]) + '</b><span>' + esc(item[0]) + '</span></div>';
        }).join('');
      };
      var renderReports = function (reports) {
        $('reportCount').textContent = reports.length + ' 条';
        if (!reports.length) {
          $('reports').innerHTML = '<div class="empty">暂无举报</div>';
          return;
        }
        $('reports').innerHTML = reports.map(function (report) {
          var statusClass = report.status || 'open';
          var statusText = report.status === 'accepted' ? '已接受' : report.status === 'rejected' ? '已驳回' : '待处理';
          var disabled = report.status !== 'open' ? ' disabled' : '';
          var deleted = report.post_deleted_at ? '<span class="badge rejected">帖子已删除</span>' : '';
          var banned = report.author_banned_active ? '<span class="badge rejected">作者已封禁</span>' : '';
          var postLink = frontendUrl + '/?pid=' + encodeURIComponent(report.post_id);
          return '<article class="report-card" data-report-id="' + esc(report.id) + '">' +
            '<div class="report-head"><div class="report-title">' +
            '<span class="badge ' + esc(statusClass) + '">' + statusText + '</span>' +
            '<span>#' + esc(report.post_id) + '</span>' + deleted + banned +
            '</div><span class="meta">' + time(report.created_at) + '</span></div>' +
            '<div class="meta">举报人：' + esc(report.reporter_label) + ' · 作者：' + esc(report.author_label) + ' · 标签：' + esc(report.post_tag || '无') + ' · <a href="' + esc(postLink) + '" target="_blank" rel="noopener">打开帖子</a></div>' +
            '<p><b>举报理由：</b>' + esc(report.reason) + '</p>' +
            '<div class="post-preview">' + esc(report.post_text) + '</div>' +
            '<div class="report-controls">' +
              '<div><textarea data-note placeholder="处理备注，会记录在后台事件里">' + esc(report.resolution_note || '') + '</textarea></div>' +
              '<div class="checks">' +
                '<label><input data-delete type="checkbox" checked> 接受后删除这条帖子</label>' +
                '<div class="meta">接受举报会封禁作者的发帖与互动权限</div>' +
                '<input data-ban-days type="number" min="0" step="1" placeholder="封禁天数，留空/0 为永久">' +
                '<input data-ban-reason placeholder="封禁原因，默认使用举报理由">' +
              '</div>' +
            '</div>' +
            '<div class="button-row">' +
              '<button data-report-action="accept"' + disabled + '>接受举报</button>' +
              '<button class="secondary" data-report-action="reject"' + disabled + '>驳回举报</button>' +
            '</div>' +
          '</article>';
        }).join('');
      };
      var renderUsers = function () {
        var query = $('userFilter').value.trim().toLowerCase();
        var users = (state.data && state.data.users ? state.data.users : []).filter(function (user) {
          return !query || String(user.id).indexOf(query) !== -1 || String(user.label).toLowerCase().indexOf(query) !== -1;
        });
        if (!users.length) {
          $('users').innerHTML = '<div class="empty">没有匹配用户</div>';
          return;
        }
        $('users').innerHTML = users.map(function (user) {
          var status = user.admin ? '<span class="badge">Admin</span>' :
            user.banned_active ? '<span class="badge rejected">已封禁</span>' : '<span class="badge accepted">正常</span>';
          var action = user.admin ? '' : user.banned_active ?
            '<button class="secondary" data-unban-user="' + esc(user.id) + '">解封</button>' :
            '<button class="danger" data-ban-user="' + esc(user.id) + '">封禁</button>';
          var banUntil = user.banned_active
            ? (user.banned_until ? ' · 至 ' + time(user.banned_until) : ' · 永久封禁')
            : '';
          return '<div class="user-row">' +
            '<div class="user-main"><div><div class="user-email">' + esc(user.label) + '</div><div class="meta">ID ' + esc(user.id) + ' · 发帖 ' + esc(user.post_count) + ' · 举报 ' + esc(user.report_count) + ' · 注册 ' + time(user.created_at) + banUntil + '</div></div>' +
            '<div>' + status + '</div></div>' +
            (user.banned_reason ? '<div class="meta">原因：' + esc(user.banned_reason) + '</div>' : '') +
            '<div class="button-row">' + action + '</div>' +
          '</div>';
        }).join('');
      };
      var renderEvents = function (events) {
        if (!events.length) {
          $('events').innerHTML = '<div class="empty">暂无后台事件</div>';
          return;
        }
        $('events').innerHTML = events.map(function (event) {
          return '<div class="event-row">' +
            '<div><b>' + esc(event.title) + '</b></div>' +
            '<div class="meta">' + time(event.created_at) + ' · ' + esc(event.type) + '</div>' +
            (event.details ? '<div class="meta">' + esc(event.details) + '</div>' : '') +
          '</div>';
        }).join('');
      };
      var renderOverview = function (data) {
        var openReports = (data.reports || []).filter(function (report) {
          return report.status === 'open';
        }).slice(0, 4);
        $('overviewReports').innerHTML = openReports.length
          ? openReports.map(function (report) {
            return '<div class="event-row">' +
              '<div><b>#' + esc(report.post_id) + '</b> <span class="badge open">待处理</span></div>' +
              '<div class="meta">' + esc(report.reason) + '</div>' +
              '<div class="button-row"><button type="button" class="secondary" data-jump-tab="reports">处理举报</button></div>' +
            '</div>';
          }).join('')
          : '<div class="empty">暂无待处理举报</div>';
        $('overviewEvents').innerHTML = (data.events || []).slice(0, 6).length
          ? (data.events || []).slice(0, 6).map(function (event) {
            return '<div class="event-row">' +
              '<div><b>' + esc(event.title) + '</b></div>' +
              '<div class="meta">' + time(event.created_at) + ' · ' + esc(event.type) + '</div>' +
            '</div>';
          }).join('')
          : '<div class="empty">暂无后台事件</div>';
      };
      var switchTab = function (name) {
        var next = name || 'overview';
        document.querySelectorAll('[data-admin-tab]').forEach(function (button) {
          button.classList.toggle('active', button.dataset.adminTab === next);
        });
        document.querySelectorAll('.admin-tab-panel').forEach(function (panel) {
          panel.classList.toggle('active', panel.id === 'tab-' + next);
        });
        if (location.hash !== '#' + next) {
          history.replaceState(null, document.title, '#'+ next);
        }
      };
      var tabFromHash = function () {
        var raw = (location.hash || '').replace(/^#/, '');
        return ['overview', 'reports', 'postLookup', 'users', 'events'].includes(raw)
          ? raw
          : 'overview';
      };
      var renderPostDetail = function (data) {
        if (!data || !data.post) {
          $('postDetail').innerHTML = '<div class="empty">没有找到帖子</div>';
          return;
        }
        var post = data.post;
        var postLink = frontendUrl + '/?pid=' + encodeURIComponent(post.pid);
        var comments = data.comments || [];
        $('postDetail').innerHTML =
          '<div class="report-card">' +
            '<div class="report-head"><div class="report-title"><span>#' + esc(post.pid) + '</span><span class="badge">' + esc(post.author_label || '作者') + '</span></div><span class="meta">' + time(post.timestamp) + '</span></div>' +
            '<div class="meta">标签：' + esc(post.tag || '无') + ' · 回复 ' + esc(post.reply || 0) + ' · <a href="' + esc(postLink) + '" target="_blank" rel="noopener">前台打开</a></div>' +
            '<pre>' + esc(post.text) + '</pre>' +
            '<div class="button-row">' + (post.can_ban_author ? '<button class="danger" data-ban-user="' + esc(post.author_user_id) + '" data-ban-post="' + esc(post.pid) + '">封禁作者</button>' : '') + '</div>' +
          '</div>' +
          '<h3>回复</h3>' +
          (comments.length ? comments.map(function (comment) {
            return '<div class="comment-mini">' +
              '<div class="meta">#' + esc(comment.cid) + ' · ' + esc(comment.author_label || '回复者') + ' · ' + time(comment.timestamp) + '</div>' +
              '<div>' + esc(comment.text) + '</div>' +
              '<div class="button-row">' + (comment.can_ban_author ? '<button class="danger" data-ban-user="' + esc(comment.author_user_id) + '" data-ban-post="' + esc(post.pid) + '">封禁该回复者</button>' : '') + '</div>' +
            '</div>';
          }).join('') : '<div class="empty">暂无回复</div>');
      };
      var loadPostDetail = async function () {
        var pid = Number($('postPidInput').value || 0);
        if (!pid) {
          $('postDetail').innerHTML = '<div class="empty">请输入 PID</div>';
          return;
        }
        $('postDetail').innerHTML = '<div class="empty">正在加载...</div>';
        try {
          var data = await api('post-detail', { pid: pid });
          renderPostDetail(data);
        } catch (error) {
          $('postDetail').innerHTML = '<div class="empty">' + esc(error.message) + '</div>';
        }
      };
      var openPostInFrontend = function () {
        var pid = Number($('postPidInput').value || 0);
        if (pid) window.open(frontendUrl + '/?pid=' + encodeURIComponent(pid), '_blank', 'noopener');
      };
      var render = function (data) {
        state.data = data;
        $('authPanel').hidden = true;
        $('dashboard').hidden = false;
        $('adminNav').hidden = false;
        $('refreshBtn').hidden = false;
        $('logoutBtn').hidden = false;
        renderStats(data.stats);
        renderReports(data.reports || []);
        renderUsers();
        renderEvents(data.events || []);
        renderOverview(data);
        switchTab(tabFromHash());
      };
      var load = async function () {
        if (!state.token) {
          setStatus('请先登录管理员账号或粘贴管理员 Token。');
          return;
        }
        setStatus('正在加载后台...', '');
        try {
          var data = await api('overview');
          localStorage.setItem('PLANA_ADMIN_TOKEN', state.token);
          setStatus('', '');
          render(data);
        } catch (error) {
          $('authPanel').hidden = false;
          $('dashboard').hidden = true;
          $('adminNav').hidden = true;
          $('refreshBtn').hidden = true;
          $('logoutBtn').hidden = true;
          setStatus(error.message, 'error');
        }
      };
      var login = async function (event) {
        event.preventDefault();
        var email = $('email').value.trim();
        var password = $('password').value;
        var pastedToken = $('adminToken').value.trim();
        try {
          if (email && password) {
            setStatus('正在验证管理员账号...', '');
            var response = await fetch('/api/login', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ email: email, password: password })
            });
            var data = await response.json();
            if (!response.ok || data.error) throw new Error(data.error || '登录失败');
            state.token = data.token;
          } else {
            state.token = pastedToken || state.token;
          }
          await load();
        } catch (error) {
          setStatus(error.message, 'error');
        }
      };
      var handleReportAction = async function (button) {
        var card = button.closest('[data-report-id]');
        var accepted = button.dataset.reportAction === 'accept';
        var body = {
          reportId: Number(card.dataset.reportId),
          action: accepted ? 'accept' : 'reject',
          note: card.querySelector('[data-note]').value,
          deletePost: card.querySelector('[data-delete]').checked,
          banAuthor: accepted,
          banReason: card.querySelector('[data-ban-reason]').value,
          durationDays: Number(card.querySelector('[data-ban-days]').value || 0)
        };
        button.disabled = true;
        try {
          await api('report-action', body);
          await load();
        } catch (error) {
          alert(error.message);
          button.disabled = false;
        }
      };
      var banUser = async function (userId, postId) {
        var reason = window.prompt('请输入封禁原因：', '违反社区规范');
        if (reason === null) return;
        var daysRaw = window.prompt('封禁天数：留空或 0 为永久封禁，输入正整数为临时封禁。', '');
        if (daysRaw === null) return;
        var days = Number(daysRaw || 0);
        await api('ban-user', {
          userId: Number(userId),
          reason: reason,
          durationDays: days,
          postId: Number(postId || 0) || null
        });
        await load();
        if ($('postPidInput').value) await loadPostDetail();
      };
      var unbanUser = async function (userId) {
        if (!window.confirm('确认解除这个账号的封禁吗？')) return;
        await api('unban-user', { userId: Number(userId) });
        await load();
      };

      $('adminToken').value = state.token;
      $('loginForm').addEventListener('submit', login);
      $('useSavedBtn').addEventListener('click', load);
      $('refreshBtn').addEventListener('click', load);
      $('loadPostBtn').addEventListener('click', loadPostDetail);
      $('openPostBtn').addEventListener('click', openPostInFrontend);
      $('postPidInput').addEventListener('keydown', function (event) {
        if (event.key === 'Enter') loadPostDetail();
      });
      document.querySelectorAll('[data-admin-tab]').forEach(function (button) {
        button.addEventListener('click', function () {
          switchTab(button.dataset.adminTab);
        });
      });
      window.addEventListener('hashchange', function () {
        switchTab(tabFromHash());
      });
      $('logoutBtn').addEventListener('click', function () {
        localStorage.removeItem('PLANA_ADMIN_TOKEN');
        state.token = '';
        $('adminToken').value = '';
        $('authPanel').hidden = false;
        $('dashboard').hidden = true;
        $('adminNav').hidden = true;
        $('refreshBtn').hidden = true;
        $('logoutBtn').hidden = true;
      });
      $('userFilter').addEventListener('input', renderUsers);
      document.addEventListener('click', function (event) {
        var jumpButton = event.target.closest('[data-jump-tab]');
        if (jumpButton) return switchTab(jumpButton.dataset.jumpTab);
        var reportButton = event.target.closest('[data-report-action]');
        if (reportButton) return handleReportAction(reportButton);
        var banButton = event.target.closest('[data-ban-user]');
        if (banButton) return banUser(banButton.dataset.banUser, banButton.dataset.banPost);
        var unbanButton = event.target.closest('[data-unban-user]');
        if (unbanButton) return unbanUser(unbanButton.dataset.unbanUser);
      });
      document.addEventListener('pointerdown', function (event) {
        if (event.button != null && event.button !== 0) return;
        var host = event.target.closest('button, a');
        if (!host || host.disabled) return;
        var rect = host.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        var layer = host.querySelector(':scope > .lui-ripple-layer');
        if (!layer) {
          layer = document.createElement('span');
          layer.className = 'lui-ripple-layer';
          layer._savedPosition = host.style.position;
          if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
          host.appendChild(layer);
        }
        layer.textContent = '';
        var diameter = Math.max(rect.width, rect.height);
        var circle = document.createElement('span');
        circle.className = 'lui-ripple';
        circle.style.width = circle.style.height = diameter + 'px';
        circle.style.left = (event.clientX - rect.left - diameter / 2) + 'px';
        circle.style.top = (event.clientY - rect.top - diameter / 2) + 'px';
        circle.addEventListener('animationend', function () {
          layer.remove();
          host.style.position = layer._savedPosition;
        });
        layer.appendChild(circle);
      }, true);
      if (state.token) load();
    })();
  </script>
</body>
</html>`;
}

function serveImage(req, res, url) {
  const filename = path.basename(decodeURIComponent(url.pathname.split('/').pop() || ''));
  if (!filename) {
    res.writeHead(404, corsHeaders());
    res.end();
    return;
  }
  const filePath = path.join(IMAGE_DIR, filename);
  if (!filePath.startsWith(IMAGE_DIR) || !fs.existsSync(filePath)) {
    res.writeHead(404, corsHeaders());
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath);
  res.writeHead(200, {
    'Content-Type': filename.endsWith('.webp') ? 'image/webp' : 'image/jpeg',
    'Cache-Control': 'public, max-age=31536000, immutable',
    ...corsHeaders(),
  });
  stream.pipe(res);
}

async function router(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders());
    res.end();
    return;
  }

  try {
    if (url.pathname === '/admin' || url.pathname === '/admin/') {
      const configuredFrontend = (
        process.env.PLANA_FRONTEND_URL ||
        process.env.FRONTEND_URL ||
        ''
      ).replace(/\/+$/, '');
      const host = String(req.headers.host || '').toLowerCase();
      const localBackend = /^(localhost|127\.0\.0\.1|\[::1\]):8000$/.test(host);
      const location = configuredFrontend
        ? `${configuredFrontend}/admin-modern`
        : localBackend
          ? 'http://127.0.0.1:3001/admin-modern'
          : '/admin-modern';
      res.writeHead(302, { ...corsHeaders(), Location: location });
      res.end();
      return;
    }

    if (url.pathname.startsWith('/api/')) {
      await handleAuth(req, res, url);
      return;
    }

    if (url.pathname === '/services/hole/api.php') {
      await handleHoleApi(req, res, url);
      return;
    }

    if (url.pathname.startsWith('/services/hole/images/')) {
      serveImage(req, res, url);
      return;
    }

    if (url.pathname === '/api_xmcp/hole/system_msg') {
      await handleSystemMessage(req, res, url);
      return;
    }

    if (url.pathname === '/api_xmcp/hole/reset_usertoken') {
      await handleResetUserToken(req, res, url);
      return;
    }

    jsonResponse(res, {
      ok: true,
      service: 'plana-backend',
      endpoints: ['/api/*', '/services/hole/api.php'],
    });
  } catch (error) {
    console.error(error);
    jsonResponse(res, { error: error.message || '服务器错误' }, 500);
  }
}

const server = http.createServer((req, res) => {
  router(req, res).catch((error) => {
    console.error(error);
    if (!res.headersSent) jsonResponse(res, { error: '服务器错误' }, 500);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Plan A backend running at http://localhost:${PORT}`);
  console.log(`SQLite database: ${DB_PATH}`);
  if (!CONFIGURED_JWT_SECRET) {
    console.warn('PLANA_JWT_SECRET 未设置：本次使用临时随机密钥，重启后现有登录会失效。');
  }
  if (!CONFIGURED_EMAIL_LOOKUP_SECRET) {
    console.warn(
      'PLANA_EMAIL_LOOKUP_SECRET 未设置：开发环境暂时复用 JWT 密钥；生产环境必须单独配置。',
    );
  }
  if (ADMIN_EMAILS.size === 0) {
    console.warn('PLANA_ADMIN_EMAILS 未设置：当前不会自动授予任何新账号管理员权限。');
  }
  console.log(
    EMAIL_DOMAIN_ALLOWLIST.size
      ? `Additional registration domains: ${[...EMAIL_DOMAIN_ALLOWLIST].join(', ')}`
      : 'No additional registration domains configured.',
  );
  console.log(
    EMAIL_HEADER_REGISTRATION_ENABLED
      ? `Email header registration enabled (${Math.round(EMAIL_HEADER_MAX_AGE_SECONDS / 3600)}h maximum age).`
      : 'Email header registration disabled.',
  );
  console.log(
    EMAIL_CODE_REGISTRATION_ENABLED
      ? `Email code registration enabled; mail service: ${MAIL_SERVICE_URL || 'not configured'}.`
      : 'Email code registration disabled.',
  );
});
