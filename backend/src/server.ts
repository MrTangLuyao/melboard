import { buildApp } from './app.ts';
import { config } from './config.ts';
import { pool } from './db/pool.ts';

const app = await buildApp();

const close = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  await app.close();
  await pool.end();
  process.exit(0);
};

process.once('SIGINT', () => void close('SIGINT'));
process.once('SIGTERM', () => void close('SIGTERM'));

await app.listen({ host: config.host, port: config.port });
