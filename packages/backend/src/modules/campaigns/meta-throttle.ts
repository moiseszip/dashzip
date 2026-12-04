/**
 * Freio por conta de anúncios para a Graph API.
 *
 * A Meta devolve, em cada resposta, o uso da cota da conta no cabeçalho
 * `x-business-use-case-usage` (porcentagens da última hora e, quando bloqueia,
 * os minutos até liberar). Continuar chamando durante o bloqueio só o prolonga.
 * Por isso, quando a Meta bloqueia, ou quando o uso passa de NEAR_LIMIT, o painel
 * para de chamar aquela conta até liberar e responde na hora com RATE_LIMITED.
 *
 * O estado fica na memória da instância, como o cache: cada instância aprende
 * sozinha na primeira resposta da Meta.
 */

const blockedUntil = new Map<string, number>();

type AdsUseCase = 'ads_insights' | 'ads_management';

export function adsUseCase(path: string): AdsUseCase {
  return path.endsWith('/insights') ? 'ads_insights' : 'ads_management';
}

/** Sem previsão da Meta, espera 5 minutos. */
export const DEFAULT_BLOCK_MS = 5 * 60_000;
/** Acima desta porcentagem de qualquer cota, segura as leituras por um tempo. */
export const NEAR_LIMIT = 95;
export const NEAR_LIMIT_HOLD_MS = 2 * 60_000;

interface UsageEntry {
  type?: string;
  call_count?: number;
  total_cputime?: number;
  total_time?: number;
  estimated_time_to_regain_access?: number;
}

/** Conta (só dígitos) de um caminho da Graph API: `act_123/insights` → `123`. */
export function accountOfPath(path: string): string | null {
  const match = /^\/?act_(\d+)/.exec(path);
  return match ? match[1] : null;
}

function block(account: string, untilMs: number) {
  if ((blockedUntil.get(account) ?? 0) < untilMs) blockedUntil.set(account, untilMs);
}

/** Lê o cabeçalho de uso e bloqueia as contas no limite. */
export function noteUsage(header: string | null, now = Date.now()) {
  if (!header) return;
  let parsed: Record<string, UsageEntry[]>;
  try {
    parsed = JSON.parse(header);
  } catch {
    return;
  }
  if (!parsed || typeof parsed !== 'object') return;
  for (const [account, entries] of Object.entries(parsed)) {
    if (!/^\d+$/.test(account) || !Array.isArray(entries)) continue;
    for (const entry of entries) {
      const type = entry?.type;
      if (type !== 'ads_insights' && type !== 'ads_management') continue;
      const key = `${account}:${type}`;
      const regainMin = Number(entry?.estimated_time_to_regain_access) || 0;
      if (regainMin > 0) {
        block(key, now + regainMin * 60_000);
        continue;
      }
      const peak = Math.max(Number(entry?.call_count) || 0, Number(entry?.total_cputime) || 0, Number(entry?.total_time) || 0);
      if (peak >= NEAR_LIMIT) block(key, now + NEAR_LIMIT_HOLD_MS);
    }
  }
}

/** A Meta respondeu com erro de limite: bloqueia a conta pelo tempo padrão. */
export function noteRateLimited(account: string | null, now = Date.now(), type: AdsUseCase = 'ads_management') {
  if (account) block(`${account}:${type}`, now + DEFAULT_BLOCK_MS);
}

/** Milissegundos até a conta liberar; 0 se está liberada. */
export function throttleRemainingMs(account: string | null, now = Date.now(), type: AdsUseCase = 'ads_management') {
  if (!account) return 0;
  const key = `${account}:${type}`;
  const until = blockedUntil.get(key);
  if (!until) return 0;
  if (until <= now) {
    blockedUntil.delete(key);
    return 0;
  }
  return until - now;
}

export function rateLimitMessage(remainingMs?: number) {
  const minutes = remainingMs ? Math.max(1, Math.ceil(remainingMs / 60_000)) : 0;
  return minutes
    ? `A Meta limitou as chamadas desta conta. Libera em cerca de ${minutes} min.`
    : 'A Meta limitou as chamadas desta conta. Tente de novo em alguns minutos.';
}

/** Só para testes. */
export function resetThrottle() {
  blockedUntil.clear();
}
