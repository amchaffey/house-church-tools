import { resolve } from 'node:path';
import { Kernel, loadEnv } from '@hct/kernel';
import { serveStatic } from 'hono/bun';
import { createApp } from './app.ts';
import { modules } from './modules.ts';

const env = loadEnv();
const kernel = new Kernel({ env, modules });

const app = createApp(kernel, { webDist: resolve(import.meta.dir, '../../web/dist'), serveStatic });
const server = Bun.serve({ port: env.PORT, fetch: app.fetch, idleTimeout: 30 });
console.log(`House Church Tools listening on :${server.port}`);
// Listen first; first-run setup, the job queue and the startup sweep happen after (the sweep runs in the background).
kernel.start().catch((e) => {
  console.error('[start] failed', e);
  process.exit(1);
});

const shutdown = async () => {
  server.stop();
  await kernel.stop();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
