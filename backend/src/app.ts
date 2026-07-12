import cors from '@fastify/cors';
import formbody from '@fastify/formbody';
import rateLimit from '@fastify/rate-limit';
import Fastify from 'fastify';
import { config } from './config.ts';
import { healthRoutes } from './modules/health/routes.ts';
import { imageRoutes } from './modules/images/routes.ts';
import { messageRoutes } from './modules/messages/routes.ts';
import { authRoutes } from './modules/auth/routes.ts';
import { holeRoutes } from './modules/hole/routes.ts';
import { adminRoutes } from './modules/admin/routes.ts';

export async function buildApp() {
  const app = Fastify({
    logger: true,
    bodyLimit: config.imageInputMaxBytes + 1024 * 1024,
    requestTimeout: 20_000,
    keepAliveTimeout: 72_000,
    maxRequestsPerSocket: 1000,
  });
  await app.register(cors, {
    origin: config.frontendUrl,
    methods: ['GET', 'POST', 'OPTIONS'],
  });
  await app.register(formbody);
  await app.register(rateLimit, {
    global: true,
    max: 180,
    timeWindow: '1 minute',
  });
  await app.register(healthRoutes);
  await app.register(authRoutes);
  await app.register(holeRoutes);
  await app.register(adminRoutes);
  await app.register(messageRoutes);
  await app.register(imageRoutes);
  return app;
}
