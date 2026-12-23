/**
 * Em que parâmetro da URL cada checkout aceita o indexador stl_<sessão> e o
 * devolve no webhook. Espelha `packages/frontend/src/lib/trackingPlatforms.ts`
 * (a tela usa a lista dela; o tracker.js usa esta).
 *
 * Um painel pode vender por vários checkouts ao mesmo tempo (uma oferta na
 * Wiapy, outra na Kiwify). Por isso o painel guarda uma lista de plataformas,
 * e o tracker.js escolhe o parâmetro pelo domínio do link:
 *   - domínio conhecido (pay.kiwify.com.br, pay.hotmart.com…): o parâmetro
 *     daquela plataforma, mesmo que ela não esteja marcada no painel;
 *   - domínio próprio (seguro.loja.com.br) ou link marcado com
 *     data-dashzip-checkout: o indexador vai em todos os parâmetros das
 *     plataformas marcadas, porque não dá para saber qual delas atende ali.
 */

export const TRACKING_PARAMS = ['sck', 'src', 'xcod', 'trk', 'utm_term'] as const;
export type TrackingParam = (typeof TRACKING_PARAMS)[number];

export const PLATFORM_PARAM: Record<string, TrackingParam> = {
  hotmart: 'sck',
  kiwify: 'sck',
  cakto: 'sck',
  ggcheckout: 'sck',
  ticto: 'sck',
  mundpay: 'sck',
  perfectpay: 'sck',
  lastlink: 'sck',
  cartpanda: 'sck',
  guru: 'sck',
  hubla: 'sck',
  wiven: 'sck',
  abacatepay: 'sck',
  asaas: 'sck',
  kirvano: 'src',
  payt: 'src',
  monetizze: 'src',
  frendz: 'src',
  herospark: 'src',
  kavoo: 'src',
  greenn: 'xcod',
  pagtrust: 'xcod',
  assiny: 'xcod',
  eduzz: 'trk',
  yampi: 'utm_term',
  wiapy: 'utm_term',
  doppus: 'utm_term',
};

/** Teto da lista de checkouts de um painel. */
export const MAX_TRACKING_PLATFORMS = 10;

/**
 * Domínios dos checkouts, agrupados pelo parâmetro. No tracker.js, o nome
 * precisa ser um pedaço inteiro do host para escolher o parâmetro
 * (pay.kiwify.com.br, pay.hub.la), e qualquer trecho do host serve para
 * reconhecer o link como checkout. `[.]` em vez de `\.`: o texto vai dentro
 * de uma string do script, e assim não precisa escapar a barra.
 */
export const CHECKOUT_HOSTS: Record<TrackingParam, string> = {
  sck: 'hotmart|kiwify|cakto|ggcheckout|ticto|mundpay|perfectpay|lastlink|cartpanda|mycartpanda|clkdmg|digitalmanager|hubla|hub[.]la|wiven|abacatepay|asaas',
  src: 'kirvano|payt|monetizze|frendz|herospark|kavoo',
  xcod: 'greenn|pagtrust|assiny',
  trk: 'eduzz',
  utm_term: 'yampi|wiapy|doppus',
};

export function isTrackingParam(value: unknown): value is TrackingParam {
  return (TRACKING_PARAMS as readonly unknown[]).includes(value);
}

/** Lista limpa: só plataformas conhecidas, sem repetição, na ordem dada. */
export function normalizePlatforms(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  for (const item of list) {
    const id = typeof item === 'string' ? item.trim().toLowerCase() : '';
    if (PLATFORM_PARAM[id] && !out.includes(id)) out.push(id);
  }
  return out.slice(0, MAX_TRACKING_PLATFORMS);
}

export interface TrackerRouting {
  /** Parâmetros para checkout de domínio desconhecido e para a URL da página. */
  params: TrackingParam[];
  /** Em domínio desconhecido, copiar as UTMs no xcod (painel com Hotmart). */
  xcodUtm: boolean;
}

/**
 * O que o tracker.js usa quando o domínio do checkout não diz a plataforma.
 * Sem lista (painel antigo), vale o parâmetro único que já estava salvo.
 */
export function trackerRouting(platforms: string[], fallbackParam: string | null | undefined): TrackerRouting {
  const params: TrackingParam[] = [];
  for (const id of platforms) {
    const param = PLATFORM_PARAM[id];
    if (param && !params.includes(param)) params.push(param);
  }
  if (params.length === 0) params.push(isTrackingParam(fallbackParam) ? fallbackParam : 'sck');
  // Com Greenn/PagTrust/Assiny no painel, o xcod leva o indexador: as UTMs da
  // Hotmart não podem ocupá-lo num domínio que não se sabe de quem é.
  const xcodUtm = platforms.includes('hotmart') && !params.includes('xcod');
  return { params, xcodUtm };
}
