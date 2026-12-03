import { resolve } from 'node:path';
import { Kernel, loadEnv } from '@hct/kernel';
import { createApp } from './app.ts';
import { modules } from './modules.ts';

const env = loadEnv();
const kernel = new Kernel({ env, modules });
await kernel.start();

const app = createApp(kernel, { webDist: resolve(import.meta.dir, '../../web/dist') });
const server = Bun.serve({ port: env.PORT, fetch: app.fetch, idleTimeout: 30 });
console.log(`House Church Tools listening on :${server.port}`);

const shutdown = async () => {
  server.stop();
  await kernel.stop();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
