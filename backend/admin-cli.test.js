'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { DatabaseSync } = require('node:sqlite');
const { emailHash } = require('./admin-cli');

const cli = path.join(__dirname, 'admin-cli.js');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'melboard-admin-cli-test-'));
  const data = path.join(root, 'data');
  const backup = path.join(root, 'backups');
  const envPath = path.join(root, 'backend.env');
  const secret = 'test-email-lookup-secret-that-is-long-enough';
  fs.mkdirSync(path.join(data, 'uploads', 'images'), { recursive: true });
  fs.writeFileSync(path.join(data, 'uploads', 'images', 'sample.txt'), 'sample');
  fs.writeFileSync(
    envPath,
    `PLANA_DATA_DIR=${data}\nPLANA_EMAIL_LOOKUP_SECRET=${secret}\n`,
    { mode: 0o600 },
  );
  const db = new DatabaseSync(path.join(data, 'plana.sqlite'));
  db.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      admin INTEGER NOT NULL DEFAULT 0,
      token_version INTEGER NOT NULL DEFAULT 1,
      banned_at INTEGER,
      banned_until INTEGER,
      banned_reason TEXT,
      banned_by_user_id INTEGER,
      updated_at INTEGER NOT NULL DEFAULT 0
    );
  `);
  db.prepare('INSERT INTO users(id, email) VALUES(1, ?)').run(
    emailHash('student@student.unimelb.edu.au', secret),
  );
  db.close();
  return { backup, envPath, root };
}

function run(args) {
  return JSON.parse(execFileSync(process.execPath, [cli, ...args], { encoding: 'utf8' }));
}

test('manages administrator and ban state without storing a plaintext lookup', () => {
  const files = fixture();
  try {
    const email = 'student@student.unimelb.edu.au';
    assert.equal(run(['grant-admin', email, '--env', files.envPath]).admin, true);
    assert.equal(run(['status', email, '--env', files.envPath]).admin, true);
    assert.equal(run(['revoke-admin', email, '--env', files.envPath]).admin, false);
    const banned = run([
      'ban',
      email,
      '--days',
      '7',
      '--reason',
      'test reason',
      '--env',
      files.envPath,
    ]);
    assert.equal(banned.banned, true);
    assert.equal(banned.permanentBan, false);
    assert.equal(run(['unban', email, '--env', files.envPath]).banned, false);
  } finally {
    fs.rmSync(files.root, { recursive: true, force: true });
  }
});

test('creates a private archive with a consistent database and uploads', () => {
  const files = fixture();
  try {
    const result = run(['backup', '--output', files.backup, '--env', files.envPath]);
    assert.equal(fs.existsSync(result.archive), true);
    assert.equal(fs.statSync(result.archive).mode & 0o777, 0o600);
    const listing = execFileSync('tar', ['-tzf', result.archive], { encoding: 'utf8' });
    assert.match(listing, /backend\/plana\.sqlite/);
    assert.match(listing, /backend\/uploads\/images\/sample\.txt/);
    assert.match(listing, /config\/backend\.env/);
    assert.match(listing, /manifest\.json/);
  } finally {
    fs.rmSync(files.root, { recursive: true, force: true });
  }
});
