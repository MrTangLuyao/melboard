#!/usr/bin/env node
'use strict';

const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { URL } = require('node:url');
const { SESv2Client, SendEmailCommand } = require('@aws-sdk/client-sesv2');
const nodemailer = require('nodemailer');

const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 8010);
const DATA_DIR = process.env.PLANA_MAIL_DATA_DIR || path.join(__dirname, 'data');
const DB_PATH = process.env.PLANA_MAIL_DB_PATH || path.join(DATA_DIR, 'mail.sqlite');
const PROVIDER = String(process.env.PLANA_MAIL_PROVIDER || (IS_PRODUCTION ? 'ses' : 'console'))
  .trim()
  .toLowerCase();
const AWS_REGION = process.env.AWS_REGION || 'ap-southeast-2';
const SENDMAIL_PATH = process.env.PLANA_MAIL_SENDMAIL_PATH || '/usr/sbin/sendmail';
const SMTP_HOST = String(process.env.PLANA_MAIL_SMTP_HOST || '').trim();
const SMTP_PORT = Number(process.env.PLANA_MAIL_SMTP_PORT || 587);
const SMTP_SECURE = String(process.env.PLANA_MAIL_SMTP_SECURE || '0') === '1';
const SMTP_USER = String(process.env.PLANA_MAIL_SMTP_USER || '').trim();
const SMTP_PASSWORD = String(process.env.PLANA_MAIL_SMTP_PASSWORD || '');
const INTERNAL_SECRET = String(process.env.PLANA_MAIL_INTERNAL_SECRET || '').trim();
const ADMIN_PASSWORD = String(process.env.PLANA_MAIL_ADMIN_PASSWORD || '').trim();
const SESSION_SECRET = String(process.env.PLANA_MAIL_SESSION_SECRET || '').trim();
const RECIPIENT_HASH_SECRET = String(
  process.env.PLANA_MAIL_RECIPIENT_HASH_SECRET || '',
).trim();
const RECIPIENT_DOMAINS = String(
  process.env.PLANA_MAIL_RECIPIENT_DOMAINS || 'unimelb.edu.au,melboard.com,melboard.org',
)
  .split(',')
  .map((item) => item.trim().toLowerCase().replace(/^@/, ''))
  .filter(Boolean);
const SESSION_TTL_SECONDS = 8 * 60 * 60;
const SEND_WINDOW_SECONDS = 10 * 60;
const SEND_LIMIT_PER_RECIPIENT = 3;
const MAX_BODY_BYTES = 64 * 1024;

function requireProductionSecret(name, value, minimum = 32) {
  if (IS_PRODUCTION && value.length < minimum) {
    throw new Error(`生产环境必须设置 ${name}，且长度不少于 ${minimum} 个字符。`);
  }
}

requireProductionSecret('PLANA_MAIL_INTERNAL_SECRET', INTERNAL_SECRET);
requireProductionSecret('PLANA_MAIL_ADMIN_PASSWORD', ADMIN_PASSWORD, 12);
requireProductionSecret('PLANA_MAIL_SESSION_SECRET', SESSION_SECRET);
requireProductionSecret('PLANA_MAIL_RECIPIENT_HASH_SECRET', RECIPIENT_HASH_SECRET);
if (IS_PRODUCTION && !['ses', 'sendmail', 'smtp'].includes(PROVIDER)) {
  throw new Error('生产环境只允许使用 PLANA_MAIL_PROVIDER=ses、sendmail 或 smtp。');
}
if (PROVIDER === 'smtp' && (!SMTP_HOST || !SMTP_USER || !SMTP_PASSWORD)) {
  throw new Error('SMTP 邮件提供方必须设置主机、用户名和密码。');
}

const runtimeInternalSecret = INTERNAL_SECRET || crypto.randomBytes(32).toString('hex');
const runtimeAdminPassword = ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
const runtimeSessionSecret = SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const runtimeRecipientHashSecret =
  RECIPIENT_HASH_SECRET || crypto.randomBytes(32).toString('hex');
const smtp = PROVIDER === 'smtp'
  ? nodemailer.createTransport({
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: SMTP_SECURE,
      requireTLS: !SMTP_SECURE,
      auth: { user: SMTP_USER, pass: SMTP_PASSWORD },
      tls: { minVersion: 'TLSv1.2', servername: SMTP_HOST },
    })
  : null;

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec(`
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS delivery_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipient_hash TEXT NOT NULL,
  purpose TEXT NOT NULL,
  status TEXT NOT NULL,
  provider_message_id TEXT,
  error_code TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_delivery_events_created_at
ON delivery_events(created_at DESC);
`);

function now() {
  return Math.floor(Date.now() / 1000);
}

function setting(key, fallback = '') {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

function saveSetting(key, value) {
  db.prepare(
    `INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(key, value, now());
}

if (!setting('from_address')) {
  saveSetting('from_address', process.env.PLANA_MAIL_FROM_ADDRESS || 'noreply@melboard.org');
}
if (!setting('from_name')) {
  saveSetting('from_name', process.env.PLANA_MAIL_FROM_NAME || '墨大树洞');
}

function json(res, payload, status = 200, headers = {}) {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(body);
}

function text(res, body, contentType = 'text/plain; charset=utf-8') {
  const output = Buffer.from(body);
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': output.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
  });
  res.end(output);
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new Error('请求内容过大');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    throw new Error('JSON 格式不正确');
  }
}

function safeEqual(value, expected) {
  const left = Buffer.from(String(value || ''));
  const right = Buffer.from(String(expected || ''));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function recipientHash(email) {
  return crypto
    .createHmac('sha256', runtimeRecipientHashSecret)
    .update(String(email || '').trim().toLowerCase())
    .digest('hex');
}

function emailDomain(email) {
  const match = String(email || '')
    .trim()
    .toLowerCase()
    .match(/^[^\s@]+@([^\s@]+)$/);
  return match ? match[1] : '';
}

function validRecipient(email) {
  const domain = emailDomain(email);
  return !!domain && RECIPIENT_DOMAINS.some(
    (allowed) => domain === allowed || domain.endsWith(`.${allowed}`),
  );
}

function validSender(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

function senderIdentity() {
  const address = setting('from_address').trim().toLowerCase();
  const name = setting('from_name', '墨大树洞').trim().replace(/[\r\n<>]/g, '');
  if (!validSender(address)) throw new Error('发件地址尚未正确配置');
  return { address, name, formatted: name ? `${name} <${address}>` : address };
}

function template(purpose, code) {
  const title = purpose === 'login'
    ? '登录验证码'
    : purpose === 'reset'
      ? '重置密码验证码'
      : purpose === 'test'
        ? '邮件服务测试'
        : '注册验证码';
  const subject = `墨大树洞${title}`;
  const intro = purpose === 'test'
    ? '这是一封邮件服务测试邮件。'
    : purpose === 'reset'
      ? '你正在重置墨大树洞账户密码。'
      : `你正在${purpose === 'login' ? '登录' : '注册'}墨大树洞。`;
  const textBody = `${intro}\n\n验证码：${code}\n\n验证码 10 分钟内有效。请勿转发或告知他人。\n如果不是你本人操作，请忽略本邮件。`;
  const htmlBody = `<!doctype html><html lang="zh-CN"><body style="margin:0;padding:32px;background:#f3f5f4;color:#172022;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif"><main style="max-width:520px;margin:0 auto;background:#fff;border-radius:24px;padding:32px"><h1 style="margin:0 0 12px;font-size:24px">${title}</h1><p style="margin:0 0 24px;color:#5f6b70">${intro}</p><div style="font-size:36px;font-weight:800;letter-spacing:8px;color:#145f63">${code}</div><p style="margin:24px 0 0;color:#5f6b70;line-height:1.7">验证码 10 分钟内有效。请勿转发或告知他人。<br>如果不是你本人操作，请忽略本邮件。</p></main></body></html>`;
  return { subject, textBody, htmlBody };
}

const ses = PROVIDER === 'ses' ? new SESv2Client({ region: AWS_REGION }) : null;

function encodeHeader(value) {
  const clean = String(value || '').replace(/[\r\n]+/g, ' ').trim();
  if (/^[\x20-\x7e]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`;
}

function base64Lines(value) {
  return Buffer.from(String(value || ''), 'utf8')
    .toString('base64')
    .match(/.{1,76}/g)
    .join('\r\n');
}

function mimeMessage(sender, recipient, content) {
  const boundary = `plana-${crypto.randomBytes(18).toString('hex')}`;
  const messageDomain = sender.address.split('@')[1];
  const from = sender.name
    ? `${encodeHeader(sender.name)} <${sender.address}>`
    : sender.address;
  return [
    `From: ${from}`,
    `To: ${recipient}`,
    `Subject: ${encodeHeader(content.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@${messageDomain}>`,
    'MIME-Version: 1.0',
    'Auto-Submitted: auto-generated',
    'X-Auto-Response-Suppress: All',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64Lines(content.textBody),
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64Lines(content.htmlBody),
    `--${boundary}--`,
    '',
  ].join('\r\n');
}

function sendWithSendmail(sender, recipient, content) {
  return new Promise((resolve, reject) => {
    const child = spawn(SENDMAIL_PATH, ['-i', '-f', sender.address, '-t'], {
      stdio: ['pipe', 'ignore', 'pipe'],
    });
    let stderr = '';
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve({ messageId: `sendmail-${crypto.randomUUID()}` });
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      const error = new Error('sendmail timed out');
      error.name = 'SendmailTimeoutError';
      finish(error);
    }, 15_000);
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 8_192) stderr += chunk.toString('utf8');
    });
    child.on('error', (error) => finish(error));
    child.on('close', (code) => {
      if (code === 0) return finish();
      const error = new Error(stderr.trim() || `sendmail exited with status ${code}`);
      error.name = 'SendmailError';
      finish(error);
    });
    child.stdin.on('error', (error) => finish(error));
    child.stdin.end(mimeMessage(sender, recipient, content));
  });
}

async function sendVerification({ email, purpose, code }) {
  const sender = senderIdentity();
  const content = template(purpose, code);
  if (PROVIDER === 'console') {
    if (IS_PRODUCTION) throw new Error('生产环境不允许 console 邮件提供方');
    return { messageId: `console-${crypto.randomUUID()}` };
  }
  if (PROVIDER === 'sendmail') {
    return sendWithSendmail(sender, email, content);
  }
  if (PROVIDER === 'smtp') {
    const result = await smtp.sendMail({
      from: sender.formatted,
      to: email,
      subject: content.subject,
      text: content.textBody,
      html: content.htmlBody,
    });
    return { messageId: result.messageId || null };
  }
  if (PROVIDER !== 'ses') throw new Error(`不支持的邮件提供方：${PROVIDER}`);
  const result = await ses.send(
    new SendEmailCommand({
      FromEmailAddress: sender.formatted,
      Destination: { ToAddresses: [email] },
      Content: {
        Simple: {
          Subject: { Data: content.subject, Charset: 'UTF-8' },
          Body: {
            Text: { Data: content.textBody, Charset: 'UTF-8' },
            Html: { Data: content.htmlBody, Charset: 'UTF-8' },
          },
        },
      },
    }),
  );
  return { messageId: result.MessageId || null };
}

function recordDelivery(hash, purpose, status, messageId = null, errorCode = null) {
  db.prepare(
    `INSERT INTO delivery_events(
      recipient_hash, purpose, status, provider_message_id, error_code, created_at
    ) VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(hash, purpose, status, messageId, errorCode, now());
}

function rateLimited(hash) {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS count FROM delivery_events
       WHERE recipient_hash = ? AND created_at >= ?`,
    )
    .get(hash, now() - SEND_WINDOW_SECONDS);
  return Number(row.count) >= SEND_LIMIT_PER_RECIPIENT;
}

function bearer(req) {
  const header = String(req.headers.authorization || '');
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

const sessions = new Map();
const loginFailures = new Map();

function parseCookies(req) {
  return Object.fromEntries(
    String(req.headers.cookie || '')
      .split(';')
      .map((part) => part.trim().split('='))
      .filter(([key, value]) => key && value)
      .map(([key, value]) => [key, decodeURIComponent(value)]),
  );
}

function sessionToken(req) {
  return parseCookies(req).plana_mail_session || '';
}

function requireAdmin(req, res) {
  const token = sessionToken(req);
  const session = sessions.get(token);
  if (!session || session.expiresAt <= now()) {
    sessions.delete(token);
    json(res, { error: '请先登录邮件服务' }, 401);
    return false;
  }
  session.expiresAt = now() + SESSION_TTL_SECONDS;
  return true;
}

function newSession() {
  const raw = crypto.randomBytes(32).toString('base64url');
  const signature = crypto
    .createHmac('sha256', runtimeSessionSecret)
    .update(raw)
    .digest('base64url');
  const token = `${raw}.${signature}`;
  sessions.set(token, { expiresAt: now() + SESSION_TTL_SECONDS });
  return token;
}

function clientKey(req) {
  const remoteAddress = String(req.socket.remoteAddress || 'unknown');
  const fromLoopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remoteAddress);
  if (fromLoopback) {
    const forwarded = String(
      req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || '',
    )
      .split(',')[0]
      .trim();
    if (/^[0-9a-f:.]{3,64}$/i.test(forwarded)) return forwarded;
  }
  return remoteAddress.slice(0, 64);
}

function loginBlocked(req) {
  const key = clientKey(req);
  const cutoff = now() - 10 * 60;
  const failures = (loginFailures.get(key) || []).filter((time) => time >= cutoff);
  loginFailures.set(key, failures);
  return failures.length >= 5;
}

function recordLoginFailure(req) {
  const key = clientKey(req);
  loginFailures.set(key, [...(loginFailures.get(key) || []), now()]);
}

function recentEvents() {
  return db
    .prepare(
      `SELECT purpose, status, substr(recipient_hash, 1, 12) AS recipient,
              provider_message_id AS messageId, error_code AS errorCode,
              created_at AS createdAt
       FROM delivery_events ORDER BY id DESC LIMIT 30`,
    )
    .all();
}

async function internalSend(req, res) {
  if (!safeEqual(bearer(req), runtimeInternalSecret)) {
    return json(res, { error: '未授权' }, 401);
  }
  const body = await readJson(req);
  const email = String(body.email || '').trim().toLowerCase();
  const purpose = ['register', 'login', 'reset'].includes(body.purpose)
    ? body.purpose
    : 'register';
  const code = String(body.code || '').trim();
  if (!validRecipient(email)) return json(res, { error: '收件地址不在允许范围内' }, 400);
  if (!/^\d{6}$/.test(code)) return json(res, { error: '验证码格式不正确' }, 400);
  const hash = recipientHash(email);
  if (rateLimited(hash)) return json(res, { error: '发送过于频繁，请稍后再试' }, 429);
  try {
    const result = await sendVerification({ email, purpose, code });
    recordDelivery(hash, purpose, 'accepted', result.messageId);
    return json(res, { ok: true, messageId: result.messageId });
  } catch (error) {
    const errorCode = String(error.name || error.Code || 'SEND_FAILED').slice(0, 80);
    recordDelivery(hash, purpose, 'failed', null, errorCode);
    console.error(`mail delivery failed: ${errorCode}`);
    return json(res, { error: '邮件暂时无法发送，请稍后重试' }, 502);
  }
}

async function adminApi(req, res, pathname) {
  if (pathname === '/admin/api/login') {
    if (loginBlocked(req)) return json(res, { error: '尝试次数过多，请稍后再试' }, 429);
    const body = await readJson(req);
    if (!safeEqual(body.password, runtimeAdminPassword)) {
      recordLoginFailure(req);
      return json(res, { error: '密码不正确' }, 401);
    }
    loginFailures.delete(clientKey(req));
    const token = newSession();
    const cookie = [
      `plana_mail_session=${encodeURIComponent(token)}`,
      'Path=/admin',
      'HttpOnly',
      'SameSite=Strict',
      `Max-Age=${SESSION_TTL_SECONDS}`,
      IS_PRODUCTION ? 'Secure' : '',
    ]
      .filter(Boolean)
      .join('; ');
    return json(res, { ok: true }, 200, { 'Set-Cookie': cookie });
  }

  if (!requireAdmin(req, res)) return;
  if (pathname === '/admin/api/status' && req.method === 'GET') {
    return json(res, {
      ok: true,
      provider: PROVIDER,
      channel: PROVIDER === 'ses' ? AWS_REGION : SENDMAIL_PATH,
      fromAddress: setting('from_address'),
      fromName: setting('from_name'),
      recipientDomains: RECIPIENT_DOMAINS,
      events: recentEvents(),
    });
  }
  if (pathname === '/admin/api/settings' && req.method === 'POST') {
    const body = await readJson(req);
    const address = String(body.fromAddress || '').trim().toLowerCase();
    const name = String(body.fromName || '').trim().slice(0, 60);
    if (!validSender(address)) return json(res, { error: '发件地址格式不正确' }, 400);
    if (!name) return json(res, { error: '请输入发件人名称' }, 400);
    saveSetting('from_address', address);
    saveSetting('from_name', name);
    return json(res, { ok: true });
  }
  if (pathname === '/admin/api/test-send' && req.method === 'POST') {
    const body = await readJson(req);
    const email = String(body.email || '').trim().toLowerCase();
    if (!validRecipient(email)) return json(res, { error: '测试邮箱不在允许范围内' }, 400);
    const hash = recipientHash(email);
    if (rateLimited(hash)) return json(res, { error: '发送过于频繁，请稍后再试' }, 429);
    try {
      const result = await sendVerification({ email, purpose: 'test', code: '123456' });
      recordDelivery(hash, 'test', 'accepted', result.messageId);
      return json(res, { ok: true });
    } catch (error) {
      const errorCode = String(error.name || error.Code || 'SEND_FAILED').slice(0, 80);
      recordDelivery(hash, 'test', 'failed', null, errorCode);
      return json(res, { error: '测试邮件发送失败' }, 502);
    }
  }
  if (pathname === '/admin/api/logout' && req.method === 'POST') {
    sessions.delete(sessionToken(req));
    return json(res, { ok: true }, 200, {
      'Set-Cookie': 'plana_mail_session=; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=0',
    });
  }
  return json(res, { error: '接口不存在' }, 404);
}

function staticFile(res, filename, contentType) {
  const file = path.join(__dirname, 'public', filename);
  text(res, fs.readFileSync(file), contentType);
}

async function router(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.pathname === '/health') {
    return json(res, { ok: true, service: 'melbourne-treehole-mail', provider: PROVIDER });
  }
  if (url.pathname === '/v1/send-verification' && req.method === 'POST') {
    return internalSend(req, res);
  }
  if (url.pathname.startsWith('/admin/api/')) {
    return adminApi(req, res, url.pathname);
  }
  if (url.pathname === '/' || url.pathname === '/admin' || url.pathname === '/admin/') {
    return staticFile(res, 'index.html', 'text/html; charset=utf-8');
  }
  if (url.pathname === '/admin/app.css') {
    return staticFile(res, 'app.css', 'text/css; charset=utf-8');
  }
  if (url.pathname === '/admin/app.js') {
    return staticFile(res, 'app.js', 'application/javascript; charset=utf-8');
  }
  return json(res, { error: 'Not found' }, 404);
}

const server = http.createServer((req, res) => {
  router(req, res).catch((error) => {
    console.error(error);
    if (!res.headersSent) json(res, { error: '邮件服务错误' }, 500);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Mail service running at http://${HOST}:${PORT}`);
  console.log(`Provider: ${PROVIDER}; sender: ${senderIdentity().formatted}`);
  console.log(`Recipient domains: ${RECIPIENT_DOMAINS.join(', ')}`);
  if (!IS_PRODUCTION) {
    if (!INTERNAL_SECRET) console.log(`Development internal secret: ${runtimeInternalSecret}`);
    if (!ADMIN_PASSWORD) console.log(`Development admin password: ${runtimeAdminPassword}`);
  }
});
