import { createHmac } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { WebhooksController } from '../webhooks.controller';
import { WebhookQueueService } from '../webhook-queue.service';
import { DebugService } from '../../debug/debug.service';
import { N8nProfilesProcessor } from '../processors/n8n-profiles.processor';
import { CHECKOUT_SPECS } from '../processors/generic/checkout-specs';
import { parseCheckout } from '../processors/generic/checkout-parser';

const checkout = {
  id: 'bill_test',
  externalId: 'meu-app-monthly-bb6ffd89-8827-4d0a-8450-a1b0c768ee7b',
  status: 'PAID',
  paidAmount: 4700,
  metadata: { sck: 'stl_ffffffff-0000-4111-8222-333333333333', utm_campaign: 'qa' },
};
const body = {
  event: 'subscription.completed',
  apiVersion: 2,
  devMode: false,
  data: {
    checkout,
    payment: { id: 'card_test', status: 'APPROVED', paidAmount: 4700 },
    subscription: { currency: 'BRL', method: 'CARD' },
  },
};
// HMAC-SHA256 em base64 da serialização acima com a chave pública v2 (a mesma do processor).
const ABACATEPAY_V2_PUBLIC_KEY = 't9dXRhHHo3yDEj5pVDYz0frf7q6bMKyMRmxxCPIPp3RCplBfXRxqlC6ZpiWmOqj4L63qEaeUOtrCI8P0VMUgo6iIga2ri9ogaHFs0WIIywSMg0q7RmBfybe1E5XJcfC4IW3alNqym0tXoAKkzvfEjZxV6bE0oG2zJrNNYmUCKZyV0KZ3JS8Votf9EAWWYdiDkMkpbMdPggfh1EqHlVkMiTady6jOR3hyzGEHrIz2Ret0xHKMbiqkr9HS1JhNHDX9';
const signature = createHmac('sha256', ABACATEPAY_V2_PUBLIC_KEY).update(Buffer.from(JSON.stringify(body))).digest('base64');

async function deliver(raw: Buffer | undefined, secret?: string) {
  const processDirect = jest.fn().mockResolvedValue({ status: 200, body: { success: true } });
  const saveServerTrace = jest.fn().mockResolvedValue(undefined);
  const controller = new WebhooksController(
    { processDirect } as unknown as WebhookQueueService,
    {} as N8nProfilesProcessor,
    { saveServerTrace } as unknown as DebugService,
  );
  const send = jest.fn();
  const status = jest.fn().mockReturnValue({ send });
  await controller.handleWebhook(
    { platform: 'abacatepay' },
    body,
    {
      headers: { 'x-webhook-signature': signature },
      query: { ...(secret ? { webhookSecret: secret } : {}), token: 'nao-aceito' },
      rawBody: raw,
    } as unknown as FastifyRequest,
    { status } as unknown as FastifyReply,
  );
  return { status, processDirect, saveServerTrace };
}

describe('AbacatePay v2', () => {
  it('usa somente o segredo da AbacatePay e encaminha compra assinada com seu indexador', async () => {
    const response = await deliver(Buffer.from(JSON.stringify(body)), 'segredo-fixture');
    expect(response.status).toHaveBeenCalledWith(200);
    expect(response.processDirect).toHaveBeenCalledWith(expect.objectContaining({
      platform: 'abacatepay',
      authToken: 'segredo-fixture',
      queryParams: {},
    }));
    const parsed = parseCheckout(CHECKOUT_SPECS.abacatepay, response.processDirect.mock.calls[0][0].body);
    expect(parsed).toMatchObject({
      decision: 'approved',
      productName: 'Meu App · Mensal',
      grossAmount: 47,
      externalId: 'card_test',
      indexer: checkout.metadata.sck,
      utmCampaign: 'qa',
    });
  });

  it('recusa assinatura com bytes alterados, corpo cru ausente e token genérico', async () => {
    for (const [raw, secret] of [
      [Buffer.from(JSON.stringify(body) + ' '), 'segredo-fixture'],
      [undefined, 'segredo-fixture'],
      [Buffer.from(JSON.stringify(body)), undefined],
    ] as const) {
      const response = await deliver(raw, secret);
      expect(response.status).toHaveBeenCalledWith(401);
      expect(response.processDirect).not.toHaveBeenCalled();
    }
  });
});

describe('AbacatePay v2 · checkout transparente', () => {
  const pix = (event: string, over: Record<string, unknown> = {}) => ({
    event,
    apiVersion: 2,
    devMode: false,
    data: {
      transparent: {
        id: 'pix_char_test', amount: 2990, paidAmount: null, platformFee: 80,
        status: event === 'transparent.refunded' ? 'REFUNDED' : 'PAID',
        updatedAt: '2026-01-10T12:00:00.000Z',
        metadata: {
          oferta: 'minha-oferta', email: 'qa@example.com', sck: 'stl_ffffffff-0000-4111-8222-333333333333', utm_campaign: 'qa',
        },
        ...over,
      },
      customer: null,
      payerInformation: { method: 'PIX' },
    },
  });

  async function send(payload: unknown, query: Record<string, string> = { oferta: 'minha-oferta' }) {
    const raw = Buffer.from(JSON.stringify(payload));
    const processDirect = jest.fn().mockResolvedValue({ status: 200, body: { success: true } });
    const controller = new WebhooksController(
      { processDirect } as unknown as WebhookQueueService,
      {} as N8nProfilesProcessor,
      { saveServerTrace: jest.fn().mockResolvedValue(undefined) } as unknown as DebugService,
    );
    const reply = jest.fn();
    const status = jest.fn().mockReturnValue({ send: reply });
    await controller.handleWebhook(
      { platform: 'abacatepay' },
      payload,
      {
        headers: {
          'x-webhook-secret': 'segredo-fixture',
          'x-webhook-signature': createHmac('sha256', ABACATEPAY_V2_PUBLIC_KEY).update(raw).digest('base64'),
        },
        query,
        rawBody: raw,
      } as unknown as FastifyRequest,
      { status } as unknown as FastifyReply,
    );
    return { processDirect, status, reply };
  }

  it('aprova o Pix pago, com valor, taxa, contato e indexador do metadata', async () => {
    const { processDirect } = await send(pix('transparent.completed'));
    const parsed = parseCheckout(CHECKOUT_SPECS.abacatepay, processDirect.mock.calls[0][0].body);
    expect(parsed).toMatchObject({
      decision: 'approved', externalId: 'pix_char_test', grossAmount: 29.9, fee: 0.8,
      customerEmail: 'qa@example.com', productName: 'Minha Oferta', paymentMethod: 'PIX',
      indexer: 'stl_ffffffff-0000-4111-8222-333333333333', utmCampaign: 'qa',
    });
  });

  it('encaminha o reembolso com o mesmo id da venda', async () => {
    const { processDirect } = await send(pix('transparent.refunded'));
    const parsed = parseCheckout(CHECKOUT_SPECS.abacatepay, processDirect.mock.calls[0][0].body);
    expect(parsed).toMatchObject({ decision: 'refunded', externalId: 'pix_char_test' });
  });

  it('descarta cobrança de outra oferta da mesma loja', async () => {
    const { processDirect, status } = await send(pix('transparent.completed', { metadata: { origem: 'outro-app' } }));
    expect(status).toHaveBeenCalledWith(200);
    expect(processDirect).not.toHaveBeenCalled();
  });

  it('aceita o filtro mesmo se o segredo vier colado na query', async () => {
    const { processDirect } = await send(pix('transparent.completed'), { oferta: 'minha-oferta?webhookSecret=x' });
    expect(processDirect).toHaveBeenCalled();
  });

  it('grava Pix gerado pelo app como venda pendente, com o mesmo id da cobrança', async () => {
    const { processDirect } = await send(pix('transparent.pending', { status: 'PENDING' }));
    const parsed = parseCheckout(CHECKOUT_SPECS.abacatepay, processDirect.mock.calls[0][0].body);
    expect(parsed).toMatchObject({ decision: 'pending', externalId: 'pix_char_test', grossAmount: 29.9, customerEmail: 'qa@example.com' });
  });

  it('grava Pix vencido avisado pelo app como recusado', async () => {
    const { processDirect } = await send(pix('transparent.failed', { status: 'EXPIRED' }));
    const parsed = parseCheckout(CHECKOUT_SPECS.abacatepay, processDirect.mock.calls[0][0].body);
    expect(parsed).toMatchObject({ decision: 'refused', externalId: 'pix_char_test' });
  });

  it('recusa aviso do app com status que não combina com o evento', async () => {
    const { processDirect, status } = await send(pix('transparent.pending', { status: 'PAID' }));
    expect(status).toHaveBeenCalledWith(400);
    expect(processDirect).not.toHaveBeenCalled();
  });

  it('recusa evento de pagamento sem status pago', async () => {
    const { processDirect, status } = await send(pix('transparent.completed', { status: 'PENDING' }));
    expect(status).toHaveBeenCalledWith(400);
    expect(processDirect).not.toHaveBeenCalled();
  });
});
