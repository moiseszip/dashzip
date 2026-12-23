import { idFromUtm } from '../campaigns/campaign-attribution';

export interface OriginSignals {
  utm_source?: string | null;
  utm_medium?: string | null;
  utm_campaign?: string | null;
  utm_content?: string | null;
  utm_term?: string | null;
  ad_id?: string | null;
  gclid?: string | null;
  referrer?: string | null;
}

const META_WITHOUT_PLACEMENT = 'Meta (sem plataforma)';
const ACCESS_WITHOUT_UTM = 'Acesso sem UTM';

const CHANNEL = new Map([
  ['fb', 'Facebook'], ['facebook', 'Facebook'],
  ['ig', 'Instagram'], ['insta', 'Instagram'], ['instagram', 'Instagram'],
  ['google', 'Google'], ['googlesearch', 'Google'], ['googleads', 'Google'], ['adwords', 'Google'],
  ['app', 'App'], ['appinterno', 'App'], ['meta', META_WITHOUT_PLACEMENT],
  ['whatsapp', 'WhatsApp'], ['messenger', 'Messenger'], ['msg', 'Messenger'],
  ['tiktok', 'TikTok'], ['youtube', 'YouTube'], ['bing', 'Bing'], ['email', 'E-mail'],
]);

const MEDIUM = new Map([
  ['linknabio', 'Link na bio'], ['linkinbio', 'Link na bio'], ['bio', 'Link na bio'],
  ['cpc', 'CPC / Ads'], ['ppc', 'CPC / Ads'], ['ads', 'CPC / Ads'], ['cpcads', 'CPC / Ads'],
  ['paid', 'CPC / Ads'], ['paidsocial', 'CPC / Ads'], ['paidsearch', 'CPC / Ads'],
  ['dm', 'DM'], ['directmessage', 'DM'], ['mensagemdireta', 'DM'],
  ['googlesearch', 'Busca do Google'], ['appinterno', 'App interno'], ['inapp', 'App interno'],
  ['app', 'App interno'], ['organico', 'Orgânico'], ['organic', 'Orgânico'],
]);

/** Meio dos pedidos que casam com um anúncio das contas do painel. */
export const AD_MEDIUM = 'CPC / Ads';
/** Comentou no anúncio, recebeu a automação de DM e comprou: conta como venda de anúncio. */
export const AD_DM_MEDIUM = 'DM de anúncio';
/** Sinal de anúncio (ID, gclid, posicionamento) sem campanha conhecida nas contas do painel. */
export const UNATTRIBUTED_AD_MEDIUM = 'Anúncio não atribuído';

const AD_CHANNELS = new Set([META_WITHOUT_PLACEMENT, 'Facebook', 'Instagram', 'Google']);
const MEDIUM_CHANNEL = new Map([['googlesearch', 'Google'], ['appinterno', 'App'], ['inapp', 'App'], ['app', 'App']]);

function alias(value: string) {
  return value.toLowerCase().replace(/[\s_/-]+/g, '');
}

/** utm_medium da automação de DM disparada por anúncio: dm-anuncio, dm_ads, dm-ad-reels… */
const AD_DM = /^dm(anuncio|ads?)/;

function mediumFor(value: string, channel: string | undefined) {
  const key = alias(value);
  if (AD_DM.test(key)) return AD_DM_MEDIUM;
  // dm, dm-story, dm-bio…: qualquer variação de mensagem direta.
  if (key.startsWith('dm')) return 'DM';
  if (channel === 'Google' && ['organic', 'organico', 'orgânico', 'search'].includes(key)) return 'Busca do Google';
  if (channel === 'App' && key === 'internal') return 'App interno';
  return MEDIUM.get(key);
}

function fromReferrer(referrer: string | null | undefined) {
  if (!referrer) return {};
  try {
    const url = new URL(referrer);
    const host = url.hostname.toLowerCase();
    if (/(^|\.)instagram\.com$/.test(host)) return { channel: 'Instagram' };
    if (/(^|\.)facebook\.com$/.test(host)) return { channel: 'Facebook' };
    if (/^(www\.)?google\.(com|[a-z]{2}|(?:com|co)\.[a-z]{2})$/.test(host)) {
      return { channel: 'Google', search: url.pathname === '/search' || url.pathname === '/' };
    }
  } catch {
    // Referência ausente ou inválida.
  }
  return {};
}

function classify(signals: OriginSignals) {
  const source = signals.utm_source?.split('jLj')[0].trim() ?? '';
  const term = signals.utm_term?.split('::')[0].trim() ?? '';
  const utmMedium = signals.utm_medium ?? '';
  const sourceKey = alias(source);
  if (sourceKey === 'wiapy' && alias(utmMedium) === 'whatsapp'
      && alias(signals.utm_campaign ?? '') === 'abandonedcart') {
    return { channel: 'WhatsApp', medium: 'Recuperação de carrinho' };
  }
  const referrer = fromReferrer(signals.referrer);
  const sourceChannel = CHANNEL.get(sourceKey);
  const placement = /^(facebook|instagram)[ _-](?:(?:mobile|desktop)[ _-])?(feed|reels?|stor(?:y|ies)|explore(?:[ _-]home)?|marketplace|search|right[ _-]column)$/i.exec(term);
  const genericMeta = source === 'FB' || sourceKey === 'meta';
  const metaPlacement = placement && (!source || genericMeta);
  const channelFromPlacement = metaPlacement ? CHANNEL.get(placement[1].toLowerCase()) : undefined;
  const googleClick = Boolean(signals.gclid?.trim());
  const adIds = Boolean(idFromUtm(signals.ad_id) || idFromUtm(signals.utm_content) || idFromUtm(utmMedium));
  const socialReferrer = referrer.channel === 'Facebook' || referrer.channel === 'Instagram';
  const channel = channelFromPlacement
    ?? (genericMeta && socialReferrer ? referrer.channel : undefined)
    ?? (source === 'FB' && adIds ? META_WITHOUT_PLACEMENT : sourceChannel)
    ?? (googleClick ? 'Google' : MEDIUM_CHANNEL.get(alias(utmMedium)))
    ?? referrer.channel;

  const explicitMedium = mediumFor(utmMedium, channel) ?? mediumFor(source, channel);
  const ads = googleClick || metaPlacement || ['googleads', 'adwords'].includes(sourceKey)
    || (adIds && channel !== undefined && AD_CHANNELS.has(channel));
  const medium = explicitMedium ?? (ads ? AD_MEDIUM : mediumFor(term, channel));
  const searchReferrer = channel === 'Google' && referrer.search;
  return {
    channel,
    medium: medium ?? (searchReferrer ? 'Busca do Google' : undefined),
  };
}

/** O pedido veio da automação de DM de um anúncio (alguma fonte com utm_medium dm-anuncio). */
export function isAdDm(sources: OriginSignals[]) {
  return sources.some((signals) => AD_DM.test(alias(signals.utm_medium ?? '')));
}

/**
 * As dimensões usam a primeira evidência conhecida, priorizando a sessão.
 * `attributed` diz se o pedido casou com um objeto das contas de anúncio do
 * painel (true/false) ou se isso não se sabe (null, ex.: a Meta não respondeu).
 * Com ela conhecida, "CPC / Ads" é exatamente o pedido atribuído e o sinal de
 * anúncio que não casou vira "Anúncio não atribuído".
 */
export function salesOrigin(sources: OriginSignals[], attributed: boolean | null = null) {
  let channel: string | undefined;
  let medium: string | undefined;
  let untaggedAccess = false;
  for (const signals of sources) {
    const origin = classify(signals);
    channel ??= origin.channel;
    medium ??= origin.medium;
    // sem-utm é a marca da página que não achou a origem (com direto ou com o
    // utm_source do link, ex.: FB). Só vale se nenhum outro sinal diz o meio.
    if (alias(signals.utm_medium ?? '') === 'semutm') untaggedAccess = true;
    if (channel && medium) break;
  }
  if (attributed === true && medium !== AD_DM_MEDIUM) {
    return { channel: channel ?? META_WITHOUT_PLACEMENT, medium: AD_MEDIUM };
  }
  if (attributed === false && medium === AD_MEDIUM) medium = UNATTRIBUTED_AD_MEDIUM;
  return {
    channel: channel ?? (untaggedAccess ? 'Sem referência' : 'Canal não identificado'),
    medium: medium ?? (untaggedAccess ? ACCESS_WITHOUT_UTM : 'Meio não identificado'),
  };
}
