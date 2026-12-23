/**
 * Localização por IP fora da Vercel.
 *
 * A borda da Vercel manda país, estado e cidade nos headers x-vercel-ip-*, e o
 * /collect lê dali. Aqui os mesmos headers saem de um banco local (DB-IP City
 * Lite, CC BY 4.0, https://db-ip.com), para o backend não precisar mudar.
 */
const maxmind = require('maxmind');

const semAcento = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// O banco gratuito traz o nome do estado, sem a sigla. O Meta e o painel usam a UF.
const UF = {
  acre: 'AC', alagoas: 'AL', amapa: 'AP', amazonas: 'AM', bahia: 'BA', ceara: 'CE',
  'distrito federal': 'DF', 'federal district': 'DF', 'espirito santo': 'ES', goias: 'GO',
  maranhao: 'MA', 'mato grosso': 'MT', 'mato grosso do sul': 'MS', 'minas gerais': 'MG',
  para: 'PA', paraiba: 'PB', parana: 'PR', pernambuco: 'PE', piaui: 'PI',
  'rio de janeiro': 'RJ', 'rio grande do norte': 'RN', 'rio grande do sul': 'RS',
  rondonia: 'RO', roraima: 'RR', 'santa catarina': 'SC', 'sao paulo': 'SP',
  sergipe: 'SE', tocantins: 'TO',
};

/** Converte um registro do banco no formato que a Vercel usaria. Estado só para o Brasil. */
function toGeo(record) {
  const country = record?.country?.iso_code ?? null;
  if (!country) return { country: null, region: null, city: null };
  const state = record.subdivisions?.[0];
  const region = country === 'BR'
    ? (state?.iso_code ?? UF[semAcento(state?.names?.en ?? '')] ?? null)
    : (state?.iso_code ?? null);
  // "São Paulo (Vila Mariana)" vira "São Paulo".
  const city = (record.city?.names?.en ?? '').replace(/\s*\(.*\)\s*$/, '') || null;
  return { country, region, city };
}

const HEADERS = { country: 'x-vercel-ip-country', region: 'x-vercel-ip-country-region', city: 'x-vercel-ip-city' };

/**
 * Troca os headers x-vercel-* da requisição pelos calculados aqui. Os que
 * vierem do cliente são descartados: fora da Vercel qualquer um poderia forjá-los.
 */
function applyGeo(headers, lookup) {
  for (const name of Object.keys(headers)) if (name.startsWith('x-vercel-')) delete headers[name];
  const ip = String(headers['x-forwarded-for'] ?? '').split(',')[0].trim();
  if (!ip || !maxmind.validate(ip)) return;
  const geo = toGeo(lookup(ip));
  for (const key of Object.keys(HEADERS)) if (geo[key]) headers[HEADERS[key]] = encodeURIComponent(geo[key]);
}

async function openGeo(file) {
  const reader = await maxmind.open(file);
  return (ip) => reader.get(ip);
}

module.exports = { applyGeo, openGeo, toGeo };
