import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { pool } from '../db/pool.ts';

const sql = await fs.readFile(fileURLToPath(new URL('../db/schema.sql', import.meta.url)), 'utf8');
try {
  await pool.query(sql);
  console.log('PostgreSQL schema applied.');
} finally {
  await pool.end();
}
