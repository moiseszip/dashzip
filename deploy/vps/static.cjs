/**
 * Frontend e roteamento na VPS, com as regras do vercel.json: rewrites e
 * headers ficam num lugar só e valem nos dois ambientes.
 */
const { createHash } = require('node:crypto');
const { readdirSync, readFileSync } = require('node:fs');
const path = require('node:path');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/vnd.microsoft.icon', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.map': 'application/json; charset=utf-8',
};

/** Lê o build inteiro para a memória: são poucos MB e nenhum caminho vindo da URL toca o disco. */
function loadFiles(root) {
  const files = new Map();
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const full = path.join(entry.parentPath, entry.name);
    const body = readFileSync(full);
    files.set(`/${path.relative(root, full).split(path.sep).join('/')}`, {
      body,
      type: MIME[path.extname(entry.name).toLowerCase()] ?? 'application/octet-stream',
      etag: `"${createHash('sha1').update(body).digest('hex')}"`,
    });
  }
  return files;
}

function createRouter(config, files) {
  const match = (rule) => ({ ...rule, re: new RegExp(`^${rule.source}$`) });
  const rewrites = (config.rewrites ?? []).map(match);
  const headerRules = (config.headers ?? []).map(match);

  /** 'api', um arquivo do build ou null (404). Arquivo existente vem antes dos rewrites, como na Vercel. */
  function resolve(pathname) {
    if (files.has(pathname)) return files.get(pathname);
    const rule = rewrites.find((r) => r.re.test(pathname));
    if (!rule) return null;
    return rule.destination === '/api' ? 'api' : files.get(rule.destination) ?? null;
  }

  function headersFor(pathname) {
    const out = {};
    for (const rule of headerRules) if (rule.re.test(pathname)) for (const h of rule.headers) out[h.key] = h.value;
    return out;
  }

  return { resolve, headersFor };
}

function sendFile(req, res, file) {
  if (!res.hasHeader('Cache-Control')) res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
  // O Traefik comprime a resposta e pode marcar o ETag como fraco (W/).
  res.setHeader('ETag', file.etag);
  const known = String(req.headers['if-none-match'] ?? '').split(',').map((t) => t.trim().replace(/^W\//, ''));
  if (known.includes(file.etag)) {
    res.statusCode = 304;
    return res.end();
  }
  res.setHeader('Content-Type', file.type);
  res.setHeader('Content-Length', file.body.length);
  return res.end(req.method === 'HEAD' ? undefined : file.body);
}

module.exports = { createRouter, loadFiles, sendFile };
