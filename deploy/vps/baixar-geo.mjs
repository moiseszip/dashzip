// Baixa o DB-IP City Lite do mês (CC BY 4.0, https://db-ip.com); no começo do mês, cai para o anterior.
import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';

const out = process.argv[2];
const now = new Date();
for (const back of [0, 1, 2]) {
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7);
  const res = await fetch(`https://download.db-ip.com/free/dbip-city-lite-${month}.mmdb.gz`);
  if (!res.ok) { console.log(`${month}: HTTP ${res.status}`); continue; }
  await pipeline(Readable.fromWeb(res.body), createGunzip(), createWriteStream(out));
  console.log(`Banco de localização: ${month}`);
  process.exit(0);
}
throw new Error('Não consegui baixar o banco de localização por IP.');
