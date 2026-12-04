import { MetaGraphClient, MetaGraphError } from '../meta-graph.client';
import {
  DEFAULT_BLOCK_MS, NEAR_LIMIT_HOLD_MS, accountOfPath, noteRateLimited, noteUsage, rateLimitMessage, resetThrottle, throttleRemainingMs,
} from '../meta-throttle';

const usage = (account: string, entry: Record<string, number | string>) =>
  JSON.stringify({ [account]: [{ type: 'ads_management', call_count: 1, total_cputime: 1, total_time: 1, estimated_time_to_regain_access: 0, ...entry }] });

describe('freio da Graph API por conta', () => {
  beforeEach(() => resetThrottle());

  it('lê a conta do caminho', () => {
    expect(accountOfPath('act_123/insights')).toBe('123');
    expect(accountOfPath('/act_456')).toBe('456');
    expect(accountOfPath('120200000000')).toBeNull();
  });

  it('bloqueia pelo tempo que a Meta informa', () => {
    noteUsage(usage('123', { estimated_time_to_regain_access: 7 }), 0);
    expect(throttleRemainingMs('123', 0)).toBe(7 * 60_000);
    expect(throttleRemainingMs('123', 7 * 60_000)).toBe(0);
  });

  it('segura as leituras perto do limite e libera abaixo dele', () => {
    noteUsage(usage('123', { total_time: 96 }), 0);
    expect(throttleRemainingMs('123', 0)).toBe(NEAR_LIMIT_HOLD_MS);
    noteUsage(usage('999', { total_time: 60, call_count: 40 }), 0);
    expect(throttleRemainingMs('999', 0)).toBe(0);
  });

  it('ignora cabeçalho inválido e não encurta um bloqueio maior', () => {
    noteUsage('nada', 0);
    noteUsage(null, 0);
    noteUsage(usage('123', { estimated_time_to_regain_access: 30 }), 0);
    noteRateLimited('123', 0);
    expect(throttleRemainingMs('123', 0)).toBe(30 * 60_000);
    noteRateLimited('456', 0);
    expect(throttleRemainingMs('456', 0)).toBe(DEFAULT_BLOCK_MS);
  });

  it('diz em quantos minutos libera', () => {
    expect(rateLimitMessage(90_000)).toContain('cerca de 2 min');
    expect(rateLimitMessage()).toContain('alguns minutos');
  });

  describe('no cliente', () => {
    const realFetch = global.fetch;
    afterEach(() => { global.fetch = realFetch; });

    it('depois de um erro de limite, não chama a Meta de novo até liberar', async () => {
      const fetchMock = jest.fn().mockResolvedValue({
        ok: false, status: 400,
        headers: { get: () => usage('123', { type: 'ads_insights', estimated_time_to_regain_access: 4, total_time: 100 }) },
        json: async () => ({ error: { code: 80004, message: 'too many calls' } }),
      });
      global.fetch = fetchMock as unknown as typeof fetch;
      const client = new MetaGraphClient();
      await expect(client.get('act_123/insights', 't')).rejects.toMatchObject({ code: 'RATE_LIMITED' });
      const second = await client.get('act_123/insights', 't').catch((error: unknown) => error);
      expect(second).toBeInstanceOf(MetaGraphError);
      expect((second as MetaGraphError).code).toBe('RATE_LIMITED');
      expect((second as MetaGraphError).message).toContain('4 min');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('separa a cota de Insights das escritas e segura novas escritas após HTTP 429', async () => {
      noteUsage(usage('123', { type: 'ads_insights', total_time: 100 }));
      const fetchMock = jest.fn().mockResolvedValue(new Response(null, { status: 429 }));
      global.fetch = fetchMock as unknown as typeof fetch;
      const client = new MetaGraphClient();
      await expect(client.get('act_123/insights', 't')).rejects.toMatchObject({ code: 'RATE_LIMITED' });
      await expect(client.post('12345', 't', { status: 'PAUSED' }, '123')).rejects.toMatchObject({ code: 'RATE_LIMITED' });
      await expect(client.post('12346', 't', { status: 'PAUSED' }, '123')).rejects.toMatchObject({ code: 'RATE_LIMITED' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('com uso normal, segue chamando', async () => {
      const fetchMock = jest.fn().mockResolvedValue({
        ok: true, status: 200, headers: { get: () => usage('123', { total_time: 23 }) }, json: async () => ({ id: 'act_123' }),
      });
      global.fetch = fetchMock as unknown as typeof fetch;
      const client = new MetaGraphClient();
      await client.get('act_123', 't');
      await client.get('act_123', 't');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });
});
