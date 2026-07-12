#!/usr/bin/env node
'use strict';

const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { Client } = require('pg');

const DEFAULT_ENV_FILE = '/etc/melboard/backend.env';
const DEFAULT_MAIL_ENV_FILE = '/etc/melboard/mail.env';
const DEFAULT_BACKUP_DIR = '/var/backups/melboard';

function parseEnvFile(filePath, required = true) {
  if (!fs.existsSync(filePath)) {
    if (!required) return {};
    throw new Error(`找不到配置文件：${filePath}`);
  }
  const result = {};
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const separator = trimmed.indexOf('=');
    if (separator < 1) continue;
    const key = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

function option(args, name, fallback = '') {
  const index = args.indexOf(name);
  return index >= 0 && index + 1 < args.length ? args[index + 1] : fallback;
}

function emailHash(email, secret) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+$/.test(normalized)) throw new Error('邮箱格式无效。');
  if (!secret || secret.length < 32) throw new Error('邮箱索引密钥缺失或过短。');
  return crypto.createHmac('sha256', secret).update(normalized).digest('hex');
}

function backendPaths(env) {
  const dataDir = env.PLANA_DATA_DIR || path.join(__dirname, 'data');
  return {
    dataDir,
    databasePath: env.PLANA_DB_PATH || path.join(dataDir, 'plana.sqlite'),
    uploadsPath: env.PLANA_IMAGE_DIR
      ? path.dirname(env.PLANA_IMAGE_DIR)
      : path.join(dataDir, 'uploads'),
  };
}

function openBackend(env) {
  const { databasePath } = backendPaths(env);
  if (!fs.existsSync(databasePath)) throw new Error(`找不到数据库：${databasePath}`);
  const db = new DatabaseSync(databasePath);
  db.exec('PRAGMA foreign_keys = ON;');
  return db;
}

function findUser(db, email, env) {
  const identifier = emailHash(email, env.PLANA_EMAIL_LOOKUP_SECRET);
  return db
    .prepare(
      `SELECT id, admin, token_version, banned_at, banned_until, banned_reason
       FROM users WHERE email = ?`,
    )
    .get(identifier);
}

function userSummary(user) {
  return {
    id: Number(user.id),
    admin: Boolean(user.admin),
    banned: Boolean(user.banned_at),
    bannedUntil: user.banned_until ? new Date(Number(user.banned_until) * 1000).toISOString() : null,
    permanentBan: Boolean(user.banned_at && !user.banned_until),
    reason: user.banned_reason || null,
  };
}

function requireUser(db, email, env) {
  const user = findUser(db, email, env);
  if (!user) throw new Error('没有找到该账号。');
  return user;
}

function changeAdmin(db, email, env, enabled) {
  const user = requireUser(db, email, env);
  if (Boolean(user.admin) !== enabled) {
    db.prepare(
      `UPDATE users
       SET admin = ?, token_version = token_version + 1, updated_at = ?
       WHERE id = ?`,
    ).run(enabled ? 1 : 0, Math.floor(Date.now() / 1000), user.id);
  }
  return userSummary(requireUser(db, email, env));
}

function banUser(db, email, env, args) {
  const user = requireUser(db, email, env);
  if (user.admin) throw new Error('不能通过命令封禁管理员，请先撤销管理员权限。');
  const daysText = option(args, '--days', '0');
  const days = Number(daysText);
  if (!Number.isFinite(days) || days < 0 || days > 36500) {
    throw new Error('--days 必须是 0 到 36500 之间的数字，0 表示永久。');
  }
  const reason = option(args, '--reason', '').trim();
  if (!reason) throw new Error('封禁时必须提供 --reason。');
  const now = Math.floor(Date.now() / 1000);
  const bannedUntil = days === 0 ? null : now + Math.round(days * 86400);
  db.prepare(
    `UPDATE users
     SET banned_at = ?, banned_until = ?, banned_reason = ?,
         banned_by_user_id = NULL, updated_at = ?
     WHERE id = ?`,
  ).run(now, bannedUntil, reason.slice(0, 1000), now, user.id);
  return userSummary(requireUser(db, email, env));
}

function unbanUser(db, email, env) {
  const user = requireUser(db, email, env);
  db.prepare(
    `UPDATE users
     SET banned_at = NULL, banned_until = NULL, banned_reason = NULL,
         banned_by_user_id = NULL, updated_at = ?
     WHERE id = ?`,
  ).run(Math.floor(Date.now() / 1000), user.id);
  return userSummary(requireUser(db, email, env));
}

async function findUserPg(client, email, env) {
  const result = await client.query(
    `SELECT id, admin, token_version, banned_at, banned_until, banned_reason
     FROM users WHERE email = $1`,
    [emailHash(email, env.PLANA_EMAIL_LOOKUP_SECRET)],
  );
  return result.rows[0];
}

async function requireUserPg(client, email, env) {
  const user = await findUserPg(client, email, env);
  if (!user) throw new Error('没有找到该账号。');
  return user;
}

async function changeAdminPg(client, email, env, enabled) {
  const user = await requireUserPg(client, email, env);
  if (Boolean(user.admin) !== enabled) {
    await client.query(
      `UPDATE users SET admin=$1, token_version=token_version+1, updated_at=$2 WHERE id=$3`,
      [enabled, Math.floor(Date.now() / 1000), user.id],
    );
  }
  return userSummary(await requireUserPg(client, email, env));
}

async function banUserPg(client, email, env, args) {
  const user = await requireUserPg(client, email, env);
  if (user.admin) throw new Error('不能通过命令封禁管理员，请先撤销管理员权限。');
  const days = Number(option(args, '--days', '0'));
  if (!Number.isFinite(days) || days < 0 || days > 36500) {
    throw new Error('--days 必须是 0 到 36500 之间的数字，0 表示永久。');
  }
  const reason = option(args, '--reason', '').trim();
  if (!reason) throw new Error('封禁时必须提供 --reason。');
  const timestamp = Math.floor(Date.now() / 1000);
  const until = days === 0 ? null : timestamp + Math.round(days * 86400);
  await client.query(
    `UPDATE users SET banned_at=$1,banned_until=$2,banned_reason=$3,
      banned_by_user_id=NULL,updated_at=$1 WHERE id=$4`,
    [timestamp, until, reason.slice(0, 1000), user.id],
  );
  return userSummary(await requireUserPg(client, email, env));
}

async function unbanUserPg(client, email, env) {
  const user = await requireUserPg(client, email, env);
  await client.query(
    `UPDATE users SET banned_at=NULL,banned_until=NULL,banned_reason=NULL,
      banned_by_user_id=NULL,updated_at=$1 WHERE id=$2`,
    [Math.floor(Date.now() / 1000), user.id],
  );
  return userSummary(await requireUserPg(client, email, env));
}

function sqliteSnapshot(sourcePath, destinationPath) {
  const db = new DatabaseSync(sourcePath);
  try {
    const escaped = destinationPath.replace(/'/g, "''");
    db.exec(`VACUUM INTO '${escaped}'`);
  } finally {
    db.close();
  }
  fs.chmodSync(destinationPath, 0o600);
}

function copyFile(source, destination) {
  if (!fs.existsSync(source)) return false;
  fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
  fs.copyFileSync(source, destination);
  fs.chmodSync(destination, 0o600);
  return true;
}

function createBackup(args, backendEnvPath, backendEnv) {
  const outputDir = path.resolve(option(args, '--output', DEFAULT_BACKUP_DIR));
  const outputDirExisted = fs.existsSync(outputDir);
  fs.mkdirSync(outputDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(outputDir, 0o700);
  const sudoUid = Number(process.env.SUDO_UID);
  const sudoGid = Number(process.env.SUDO_GID);
  if (
    !outputDirExisted &&
    process.getuid?.() === 0 &&
    Number.isInteger(sudoUid) &&
    Number.isInteger(sudoGid)
  ) {
    fs.chownSync(outputDir, sudoUid, sudoGid);
  }
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'melboard-backup-'));
  fs.chmodSync(stage, 0o700);
  const included = [];
  try {
    const backend = backendPaths(backendEnv);
    fs.mkdirSync(path.join(stage, 'backend'), { recursive: true, mode: 0o700 });
    if (backendEnv.DATABASE_URL) {
      const dumpPath = path.join(stage, 'backend', 'melboard-postgresql.dump');
      execFileSync(
        'pg_dump',
        ['--format=custom', '--no-owner', '--no-acl', '--file', dumpPath, backendEnv.DATABASE_URL],
        { stdio: 'pipe' },
      );
      fs.chmodSync(dumpPath, 0o600);
      included.push('backend/melboard-postgresql.dump');
    } else {
      sqliteSnapshot(backend.databasePath, path.join(stage, 'backend', 'plana.sqlite'));
      included.push('backend/plana.sqlite');
    }
    if (fs.existsSync(backend.uploadsPath)) {
      fs.cpSync(backend.uploadsPath, path.join(stage, 'backend', 'uploads'), {
        recursive: true,
        preserveTimestamps: true,
      });
      included.push('backend/uploads');
    }
    if (copyFile(backendEnvPath, path.join(stage, 'config', 'backend.env'))) {
      included.push('config/backend.env');
    }

    const mailEnvPath = option(args, '--mail-env', DEFAULT_MAIL_ENV_FILE);
    const mailEnv = parseEnvFile(mailEnvPath, false);
    const mailDataDir = mailEnv.PLANA_MAIL_DATA_DIR || '/var/lib/melboard/mail';
    const mailDatabasePath = mailEnv.PLANA_MAIL_DB_PATH || path.join(mailDataDir, 'mail.sqlite');
    if (fs.existsSync(mailDatabasePath)) {
      fs.mkdirSync(path.join(stage, 'mail'), { recursive: true, mode: 0o700 });
      sqliteSnapshot(mailDatabasePath, path.join(stage, 'mail', 'mail.sqlite'));
      included.push('mail/mail.sqlite');
    }
    if (copyFile(mailEnvPath, path.join(stage, 'config', 'mail.env'))) {
      included.push('config/mail.env');
    }
    const dkimKey = '/etc/opendkim/keys/melboard.org/mail.private';
    if (copyFile(dkimKey, path.join(stage, 'config', 'opendkim', 'mail.private'))) {
      included.push('config/opendkim/mail.private');
    }

    const createdAt = new Date();
    fs.writeFileSync(
      path.join(stage, 'manifest.json'),
      `${JSON.stringify(
        {
          format: 'melboard-backup-v1',
          createdAt: createdAt.toISOString(),
          included,
          warning: 'This archive contains production secrets and must remain private.',
        },
        null,
        2,
      )}\n`,
      { mode: 0o600 },
    );
    const stamp = createdAt.toISOString().replace(/[:.]/g, '-');
    const archivePath = path.join(outputDir, `melboard-backup-${stamp}.tar.gz`);
    const partialPath = `${archivePath}.partial`;
    execFileSync('tar', ['-czf', partialPath, '-C', stage, '.'], { stdio: 'pipe' });
    fs.chmodSync(partialPath, 0o600);
    fs.renameSync(partialPath, archivePath);
    if (process.getuid?.() === 0 && Number.isInteger(sudoUid) && Number.isInteger(sudoGid)) {
      fs.chownSync(archivePath, sudoUid, sudoGid);
    }
    return { archive: archivePath, bytes: fs.statSync(archivePath).size, included };
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

function usage() {
  console.log(`用法：
  admin-cli.js grant-admin <邮箱>
  admin-cli.js revoke-admin <邮箱>
  admin-cli.js status <邮箱>
  admin-cli.js ban <邮箱> --days <天数，0 为永久> --reason <原因>
  admin-cli.js unban <邮箱>
  admin-cli.js backup [--output /var/backups/melboard]

通用选项：--env /etc/melboard/backend.env`);
}

async function main(argv = process.argv.slice(2)) {
  const command = argv[0];
  if (!command || ['help', '--help', '-h'].includes(command)) {
    usage();
    return 0;
  }
  const envPath = path.resolve(option(argv, '--env', DEFAULT_ENV_FILE));
  const env = parseEnvFile(envPath);
  if (command === 'backup') {
    console.log(JSON.stringify(createBackup(argv, envPath, env), null, 2));
    return 0;
  }

  const email = argv[1];
  if (!email) throw new Error('缺少邮箱参数。');
  if (env.DATABASE_URL) {
    const client = new Client({ connectionString: env.DATABASE_URL });
    await client.connect();
    try {
      let result;
      if (command === 'grant-admin') result = await changeAdminPg(client, email, env, true);
      else if (command === 'revoke-admin') result = await changeAdminPg(client, email, env, false);
      else if (command === 'status') result = userSummary(await requireUserPg(client, email, env));
      else if (command === 'ban') result = await banUserPg(client, email, env, argv);
      else if (command === 'unban') result = await unbanUserPg(client, email, env);
      else throw new Error(`未知命令：${command}`);
      console.log(JSON.stringify(result, null, 2));
      return 0;
    } finally {
      await client.end();
    }
  }
  const db = openBackend(env);
  try {
    let result;
    if (command === 'grant-admin') result = changeAdmin(db, email, env, true);
    else if (command === 'revoke-admin') result = changeAdmin(db, email, env, false);
    else if (command === 'status') result = userSummary(requireUser(db, email, env));
    else if (command === 'ban') result = banUser(db, email, env, argv);
    else if (command === 'unban') result = unbanUser(db, email, env);
    else throw new Error(`未知命令：${command}`);
    console.log(JSON.stringify(result, null, 2));
    return 0;
  } finally {
    db.close();
  }
}

if (require.main === module) {
  main().then((code) => {
    process.exitCode = code;
  }).catch((error) => {
    console.error(`错误：${error.message || error}`);
    process.exitCode = 1;
  });
}

module.exports = {
  createBackup,
  emailHash,
  main,
  parseEnvFile,
};
