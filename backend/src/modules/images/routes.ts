import fs from 'node:fs';
import path from 'node:path';
import type { FastifyPluginAsync } from 'fastify';
import { config } from '../../config.ts';

const SAFE_IMAGE_NAME = /^[0-9]+-[a-f0-9]+\.webp$/;

export const imageRoutes: FastifyPluginAsync = async (app) => {
  app.get<{ Params: { filename: string } }>(
    '/services/hole/images/:filename',
    async (request, reply) => {
      const filename = request.params.filename;
      if (!SAFE_IMAGE_NAME.test(filename)) return reply.code(404).send({ error: '图片不存在' });
      const file = path.join(config.imageDir, filename);
      if (!fs.existsSync(file)) return reply.code(404).send({ error: '图片不存在' });
      reply.header('Cache-Control', 'public, max-age=31536000, immutable');
      return reply.type('image/webp').send(fs.createReadStream(file));
    },
  );
};
