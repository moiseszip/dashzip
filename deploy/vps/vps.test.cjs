// node --test deploy/vps/vps.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const { applyGeo, toGeo } = require('./geo.cjs');
const { createRouter } = require('./static.cjs');

const files = new Map(['/index.html', '/privacy.html', '/assets/a.js', '/sales-push-sw.js', '/favicon.svg'].map((p) => [p, { name: p }]));
const router = createRouter(require('../../vercel.json'), files);

test('API, health e webhooks vão para o backend', () => {
  for (const p of ['/api/t/collect', '/api/t/tracker.js', '/api/webhooks/wiapy', '/health']) assert.equal(router.resolve(p), 'api');
});

test('rotas do painel abrem o index e arquivos ausentes dão 404', () => {
  for (const p of ['/', '/finance', '/sales/123']) assert.equal(router.resolve(p).name, '/index.html');
  assert.equal(router.resolve('/privacy').name, '/privacy.html');
  assert.equal(router.resolve('/assets/a.js').name, '/assets/a.js');
  assert.equal(router.resolve('/assets/sumiu.js'), null);
});

test('headers do vercel.json valem por caminho', () => {
  assert.match(router.headersFor('/assets/a.js')['Cache-Control'], /immutable/);
  assert.equal(router.headersFor('/finance')['X-Frame-Options'], 'DENY');
  assert.ok(router.headersFor('/finance')['Content-Security-Policy']);
  assert.equal(router.headersFor('/api/x')['Content-Security-Policy'], undefined);
});

const campinas = { country: { iso_code: 'BR' }, subdivisions: [{ names: { en: 'São Paulo' } }], city: { names: { en: 'Campinas (Centro)' } } };

test('estado brasileiro vira sigla; fora do Brasil fica vazio quando o banco não traz código', () => {
  assert.deepEqual(toGeo(campinas), { country: 'BR', region: 'SP', city: 'Campinas' });
  assert.equal(toGeo({ country: { iso_code: 'US' }, subdivisions: [{ names: { en: 'Texas' } }] }).region, null);
  assert.deepEqual(toGeo(null), { country: null, region: null, city: null });
});

test('headers de localização do cliente são descartados', () => {
  const headers = { 'x-forwarded-for': '200.1.2.3, 10.0.0.1', 'x-vercel-ip-country': 'US', 'x-vercel-id': 'x' };
  applyGeo(headers, (ip) => (ip === '200.1.2.3' ? campinas : null));
  assert.equal(headers['x-vercel-ip-country'], 'BR');
  assert.equal(headers['x-vercel-ip-city'], 'Campinas');
  assert.equal(headers['x-vercel-id'], undefined);
  const semIp = { 'x-vercel-ip-country': 'US' };
  applyGeo(semIp, () => campinas);
  assert.deepEqual(semIp, {});
});
