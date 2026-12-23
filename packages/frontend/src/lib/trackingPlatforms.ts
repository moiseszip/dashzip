/**
 * Em que parâmetro da URL cada checkout aceita o indexador — e o devolve no
 * webhook. Tirado dos containers do sGTM (pasta Containers/), um por
 * plataforma; Monetizze, que não tem container, pelo payload de
 * docs/webhook-payloads. A Hubla devolve o sck em
 * invoice.paymentSession.params.sck (Containers/Hubla.json).
 *
 * `sales`: o painel já tem processor para o webhook dessa plataforma. Sem
 * ele, PageView e InitiateCheckout funcionam, mas a venda não é gravada e o
 * Purchase não sai. Hoje todas têm: as nove que só existiam nos containers
 * usam o processor genérico do backend (webhooks/processors/generic).
 */
export type TrackingParam = 'sck' | 'src' | 'xcod' | 'trk' | 'utm_term';

export interface TrackingPlatform {
  id: string;
  name: string;
  param: TrackingParam;
  sales: boolean;
}

export const TRACKING_PLATFORMS: TrackingPlatform[] = [
  { id: 'hotmart', name: 'Hotmart', param: 'sck', sales: true },
  { id: 'kiwify', name: 'Kiwify', param: 'sck', sales: true },
  { id: 'cakto', name: 'Cakto', param: 'sck', sales: true },
  { id: 'ggcheckout', name: 'GGCheckout', param: 'sck', sales: true },
  { id: 'ticto', name: 'Ticto', param: 'sck', sales: true },
  { id: 'mundpay', name: 'Mundpay', param: 'sck', sales: true },
  { id: 'perfectpay', name: 'PerfectPay', param: 'sck', sales: true },
  { id: 'lastlink', name: 'Lastlink', param: 'sck', sales: true },
  { id: 'cartpanda', name: 'CartPanda', param: 'sck', sales: true },
  { id: 'guru', name: 'Guru', param: 'sck', sales: true },
  { id: 'kirvano', name: 'Kirvano', param: 'src', sales: true },
  { id: 'payt', name: 'Payt', param: 'src', sales: true },
  { id: 'monetizze', name: 'Monetizze', param: 'src', sales: true },
  { id: 'greenn', name: 'Greenn', param: 'xcod', sales: true },
  { id: 'eduzz', name: 'Eduzz', param: 'trk', sales: true },
  { id: 'hubla', name: 'Hubla', param: 'sck', sales: true },
  { id: 'wiven', name: 'Wiven', param: 'sck', sales: true },
  { id: 'frendz', name: 'Frendz', param: 'src', sales: true },
  { id: 'herospark', name: 'Herospark', param: 'src', sales: true },
  { id: 'kavoo', name: 'Kavoo', param: 'src', sales: true },
  { id: 'pagtrust', name: 'PagTrust', param: 'xcod', sales: true },
  { id: 'assiny', name: 'Assiny', param: 'xcod', sales: true },
  { id: 'yampi', name: 'Yampi', param: 'utm_term', sales: true },
  { id: 'abacatepay', name: 'AbacatePay', param: 'sck', sales: true },
  // O link de pagamento do Asaas não devolve o sck: o código da visita vai em externalReference.
  { id: 'asaas', name: 'Asaas', param: 'sck', sales: true },
  { id: 'wiapy', name: 'Wiapy', param: 'utm_term', sales: true },
  { id: 'doppus', name: 'Doppus', param: 'utm_term', sales: true },
];

export function findTrackingPlatform(id: string | null | undefined): TrackingPlatform | null {
  return TRACKING_PLATFORMS.find((p) => p.id === id) ?? null;
}

/**
 * Os checkouts do painel. Um painel pode vender por vários (uma oferta na
 * Wiapy, outra na Kiwify): o código da página reconhece cada um pelo domínio
 * do link. Painel salvo antes da lista só tem `tracking_platform`.
 */
export function panelPlatforms(
  settings: { tracking_platforms?: string[] | null; tracking_platform?: string | null } | null | undefined,
): TrackingPlatform[] {
  const ids = settings?.tracking_platforms?.length
    ? settings.tracking_platforms
    : settings?.tracking_platform ? [settings.tracking_platform] : [];
  const out: TrackingPlatform[] = [];
  for (const id of ids) {
    const platform = findTrackingPlatform(id);
    if (platform && !out.includes(platform)) out.push(platform);
  }
  return out;
}

/** Os parâmetros que levam o indexador, sem repetir, na ordem dos checkouts. */
export function indexerParams(platforms: TrackingPlatform[]): TrackingParam[] {
  const out: TrackingParam[] = [];
  for (const platform of platforms) if (!out.includes(platform.param)) out.push(platform.param);
  return out;
}
