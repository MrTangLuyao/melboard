import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { PoolClient } from 'pg';
import { config } from '../config.ts';
import { pool } from '../db/pool.ts';
import { compressImageFile } from '../modules/images/image-service.ts';

const tables = ['users', 'verification_codes', 'registration_verifications',
  'password_reset_verifications', 'posts', 'comments', 'thread_names', 'attentions',
  'reactions', 'reports', 'announcements', 'system_messages', 'admin_events',
  'auth_failures'] as const;
const identities = new Set(['users', 'verification_codes', 'posts', 'comments', 'reports',
  'announcements', 'system_messages', 'admin_events', 'auth_failures']);
const booleans = new Set(['users.admin', 'users.email_verified']);
const args = new Set(process.argv.slice(2));
const sqlitePath = process.env.PLANA_SQLITE_PATH || path.join(process.cwd(), 'data', 'plana.sqlite');

const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;

async function targetColumns(client: PoolClient, table: string) {
  const result = await client.query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1`, [table]);
  return new Set(result.rows.map((row) => row.column_name));
}

async function copyTable(db: DatabaseSync, client: PoolClient, table: string) {
  const target = await targetColumns(client, table);
  const columns = (db.prepare(`PRAGMA table_info(${quote(table)})`).all() as { name: string }[])
    .map((item) => item.name).filter((name) => target.has(name));
  const rows = db.prepare(`SELECT * FROM ${quote(table)}`).all() as Record<string, unknown>[];
  for (let start = 0; start < rows.length; start += 250) {
    const values: unknown[] = [];
    const groups = rows.slice(start, start + 250).map((row) => `(${columns.map((column) => {
      const value = row[column];
      values.push(booleans.has(`${table}.${column}`) ? Boolean(value) : value);
      return `$${values.length}`;
    }).join(', ')})`);
    await client.query(`INSERT INTO ${quote(table)} (${columns.map(quote).join(', ')}) VALUES ${groups.join(', ')}`, values);
  }
  return rows.length;
}

async function migrateImages(db: DatabaseSync, client: PoolClient) {
  const sourceDir = path.join(path.dirname(sqlitePath), 'uploads', 'images');
  const rows = db.prepare('SELECT id, media_path FROM posts WHERE media_path IS NOT NULL').all() as
    unknown as { id: number; media_path: string }[];
  let migrated = 0;
  for (const row of rows) {
    const source = path.join(sourceDir, path.basename(row.media_path));
    if (!fs.existsSync(source)) continue;
    const image = await compressImageFile(source);
    await client.query(`UPDATE posts SET media_path=$1, media_bytes=$2,
      media_width=$3, media_height=$4 WHERE id=$5`,
    [image.filename, image.bytes, image.width, image.height, row.id]);
    migrated += 1;
  }
  console.log(`images: ${migrated} compressed into ${config.imageDir}`);
}

if (!fs.existsSync(sqlitePath)) throw new Error(`SQLite database not found: ${sqlitePath}`);
const sqlite = new DatabaseSync(sqlitePath, { readOnly: true });
const client = await pool.connect();
sqlite.exec('BEGIN');
try {
  await client.query('BEGIN');
  await client.query('SET CONSTRAINTS ALL DEFERRED');
  const existing = await client.query<{ count: number }>('SELECT count(*)::integer AS count FROM users');
  if (existing.rows[0]!.count && !args.has('--replace')) {
    throw new Error('PostgreSQL is not empty; use --replace only after a verified backup.');
  }
  if (args.has('--replace')) {
    await client.query(
      `TRUNCATE ${tables.map((table) => quote(table)).join(', ')} RESTART IDENTITY CASCADE`,
    );
  }
  for (const table of tables) console.log(`${table}: ${await copyTable(sqlite, client, table)}`);
  for (const table of tables) if (identities.has(table)) await client.query(
    `SELECT setval(pg_get_serial_sequence('${table}','id'),
     COALESCE((SELECT max(id) FROM ${quote(table)}),1), EXISTS(SELECT 1 FROM ${quote(table)}))`);
  if (args.has('--images')) await migrateImages(sqlite, client);
  await client.query('COMMIT');
  sqlite.exec('COMMIT');
  console.log('SQLite to PostgreSQL migration completed.');
} catch (error) {
  await client.query('ROLLBACK');
  sqlite.exec('ROLLBACK');
  throw error;
} finally {
  client.release();
  sqlite.close();
  await pool.end();
}
