/**
 * Dash.zip num processo só, para rodar em container (VPS/Coolify): a API
 * NestJS, o frontend compilado e a localização por IP. Faz o papel que na
 * Vercel é da borda, do vercel.json e da função em api/index.ts.
 */
const { createServer } = require('node:http');
const path = require('node:path');
const { applyGeo, openGeo } = require('./geo.cjs');
const { createRouter, loadFiles, sendFile } = require('./static.cjs');

const ROOT = path.resolve(__dirname, '../..');

async function main() {
  const router = createRouter(require(path.join(ROOT, 'vercel.json')), loadFiles(path.join(ROOT, 'packages/frontend/dist')));
  const lookup = await openGeo(process.env.GEO_DB || path.join(__dirname, 'geo.mmdb'));

  const { createApp } = require(path.join(ROOT, 'packages/backend/dist/bootstrap'));
  const app = await createApp();
  await app.init();
  const fastify = app.getHttpAdapter().getInstance();
  await fastify.ready();

  const server = createServer((req, res) => {
    const pathname = (req.url || '/').split('?')[0];
    const target = router.resolve(pathname);
    for (const [key, value] of Object.entries(router.headersFor(pathname))) res.setHeader(key, value);

    if (target === 'api') {
      applyGeo(req.headers, lookup);
      return fastify.server.emit('request', req, res);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.statusCode = 405;
      return res.end();
    }
    if (!target) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      return res.end('Não encontrado');
    }
    return sendFile(req, res, target);
  });
  // Maior que o tempo ocioso do proxy, para ele nunca reusar uma conexão já fechada aqui.
  server.keepAliveTimeout = 95_000;
  server.headersTimeout = 100_000;

  const port = Number(process.env.PORT) || 3000;
  server.listen(port, '0.0.0.0', () => console.log(`Dash.zip no ar na porta ${port}`));

  // Deploy novo: termina o que está em andamento (venda chegando, envio ao Meta) antes de sair.
  let closing = false;
  const stop = () => {
    if (closing) return;
    closing = true;
    setTimeout(() => process.exit(0), 25_000).unref();
    server.close(() => app.close().finally(() => process.exit(0)));
    server.closeIdleConnections();
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main().catch((error) => {
  console.error('Falha ao iniciar:', error);
  process.exit(1);
});
