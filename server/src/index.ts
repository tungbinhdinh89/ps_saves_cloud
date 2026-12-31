import fs from 'node:fs';
import path from 'node:path';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { initDb } from './db.js';
import { registerApiRoutes } from './routes/api.js';
import { restartAutoSyncWatcher } from './storage/autoSyncWatcher.js';

const PORT = Number(process.env.PORT ?? 3001);
const HOST = process.env.HOST ?? '0.0.0.0';

async function main() {
  initDb();

  const app = Fastify({ logger: true, bodyLimit: 100 * 1024 * 1024 });
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_req, body, done) => {
    done(null, body);
  });
  await app.register(cors, { origin: true });
  await registerApiRoutes(app);

  // Serve built frontend in production if web/dist exists
  const webDist = path.resolve(process.cwd(), '..', 'web', 'dist');
  if (fs.existsSync(webDist)) {
    await app.register(fastifyStatic, { root: webDist, prefix: '/' });
    app.setNotFoundHandler((_req, reply) => {
      reply.sendFile('index.html');
    });
  }

  await app.listen({ port: PORT, host: HOST });
  restartAutoSyncWatcher();
  console.log(`PS5SaveCloud server listening on http://${HOST}:${PORT}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
