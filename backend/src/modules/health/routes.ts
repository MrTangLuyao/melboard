import type { FastifyPluginAsync } from 'fastify';
import { pool } from '../../db/pool.ts';

export const healthRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/health', async () => {
    const started = performance.now();
    await pool.query('SELECT 1');
    return {
      ok: true,
      service: 'plana-backend-pg',
      database: 'postgresql',
      latencyMs: Math.round((performance.now() - started) * 10) / 10,
    };
  });
};
