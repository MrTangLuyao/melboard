import type { FastifyPluginAsync } from 'fastify';
import { authenticate } from '../auth/token-service.ts';
import { listSystemMessages } from './repository.ts';

export const messageRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api_xmcp/hole/system_msg', async (request, reply) => {
    try {
      const user = await authenticate(request);
      return { result: await listSystemMessages(user.id) };
    } catch (error) {
      return reply.code(401).send({
        error: error instanceof Error ? error.message : '请先登录',
      });
    }
  });
};
