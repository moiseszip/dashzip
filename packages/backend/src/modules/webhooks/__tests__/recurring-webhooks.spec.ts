import { SalesService } from '../../sales/sales.service';
import { recurrenceMetrics } from '../../summary/recurrence';
import { subscriptionsFromSales } from '../../summary/webhook-subscriptions';
import { isRenewalEvent, readRecurringCharge } from '../recurring-readers';
import { WebhookQueueService } from '../webhook-queue.service';
import { WebhooksService } from '../webhooks.service';
import { CaktoProcessor } from '../processors/cakto.processor';
import { CartPandaProcessor } from '../processors/cartpanda.processor';
import { EduzzProcessor } from '../processors/eduzz.processor';
import { GenericCheckoutProcessor } from '../processors/generic/generic-checkout.processor';
import { GGCheckoutProcessor } from '../processors/ggcheckout.processor';
import { GreennProcessor } from '../processors/greenn.processor';
import { GuruProcessor } from '../processors/guru.processor';
import { HotmartProcessor } from '../processors/hotmart.processor';
import { HublaProcessor } from '../processors/hubla.processor';
import { KirvanoProcessor } from '../processors/kirvano.processor';
import { KiwifyProcessor } from '../processors/kiwify.processor';
import { LastLinkProcessor } from '../processors/lastlink.processor';
import { MonetizzeProcessor } from '../processors/monetizze.processor';
import { MundpayProcessor } from '../processors/mundpay.processor';
import { PaytProcessor } from '../processors/payt.processor';
import { PerfectPayProcessor } from '../processors/perfectpay.processor';
import { TictoProcessor } from '../processors/ticto.processor';

/**
 * O caminho inteiro, com os corpos no formato da documentação de cada
 * checkout: webhook → processor → venda → assinatura. O banco é um fake em
 * memória com só o que os processors usam.
 */
type Row = Record<string, any>;

function fakeDb() {
  const tables: Record<string, Row[]> = {
    checkout_integrations: [{ id: 'int', user_id: 'u', workspace_id: 'ws', is_active: true, use_commission_value: false, webhook_secret: 'tok' }],
    sales: [],
  };
  const read = (row: Row, column: string) => column.split(/->>?/).reduce<any>((value, key) => value?.[key], row);
  const from = (table: string) => {
    let rows = tables[table];
    let patch: Row | null = null;
    let inserted: Row | null = null;
    const run = () => {
      if (patch) rows.forEach((row) => Object.assign(row, patch));
      return rows;
    };
    const q: any = {
      select: () => q, order: () => q, limit: () => q,
      // A integração vale para qualquer plataforma.
      eq: (column: string, value: unknown) => {
        if (column !== 'platform') rows = rows.filter((row) => read(row, column) === value);
        return q;
      },
      filter: (column: string, _op: string, value: unknown) => q.eq(column, value),
      in: (column: string, values: unknown[]) => { rows = rows.filter((row) => values.includes(read(row, column))); return q; },
      update: (fields: Row) => { patch = fields; return q; },
      insert: (row: Row) => { inserted = { id: `sale-${tables[table].length + 1}`, ...row }; tables[table].push(inserted); return q; },
      single: async () => ({ data: inserted ?? run()[0] ?? null, error: null }),
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      then: (ok: any, fail: any) => Promise.resolve({ data: run(), error: null }).then(ok, fail),
    };
    return q;
  };
  return { sales: tables.sales, client: { from, rpc: async () => ({ error: null }) } };
}

function setup() {
  const db = fakeDb();
  const supabase = { getClient: () => db.client } as any;
  const webhooks = new WebhooksService(supabase);
  const sales = new SalesService(supabase, { matchSale: jest.fn() } as any);
  const capi = { sendPurchases: jest.fn().mockResolvedValue(undefined) };
  const processors = [
    HotmartProcessor, KiwifyProcessor, KirvanoProcessor, PerfectPayProcessor, TictoProcessor, CaktoProcessor, PaytProcessor, HublaProcessor,
    CartPandaProcessor, GGCheckoutProcessor, LastLinkProcessor, GuruProcessor, EduzzProcessor, MundpayProcessor, MonetizzeProcessor, GreennProcessor,
  ].map((Processor: any) => new Processor(supabase, webhooks, sales));
  const queue = new (WebhookQueueService as any)(supabase, ...processors, capi, new GenericCheckoutProcessor(supabase, webhooks, sales)) as WebhookQueueService;
  const send = async (platform: string, body: any) => {
    const result = await queue.processDirect({ platform, body, authToken: 'tok', rawBody: JSON.stringify(body), queryParams: { token: 'tok' } });
    expect(result.status).toBe(200);
    return result.body;
  };
  return { sales: db.sales, send, capi };
}

const mrrOn = (sales: Row[], day: string) => {
  const rows = sales.filter((s) => s.status === 'approved' && s.metadata?.recurring)
    .map((s) => ({ ...s, recurring: s.metadata.recurring })) as any[];
  return recurrenceMetrics(
    { subscriptions: subscriptionsFromSales(rows).subscriptions, since: day, until: day, now: Date.parse(`${day}T23:00:00Z`) }, 'America/Sao_Paulo',
  )!;
};

/** Cobrança nº 1 em 10/11 e nº 2 em 10/12, R$ 50 por mês, no formato de cada checkout. */
const day = (n: number) => (n === 1 ? '2026-11-10' : '2026-12-10');
const next = (n: number) => (n === 1 ? '2026-12-10' : '2027-01-10');
const iso = (n: number) => `${day(n)}T12:00:00Z`;
const local = (n: number) => `${day(n)} 09:00:00`;

const CHARGES: Record<string, (n: number) => any> = {
  hotmart: (n) => ({
    event: 'PURCHASE_APPROVED', data: {
      product: { id: 7, name: 'Plano' }, buyer: { email: 'ana@x.com', name: 'Ana' },
      purchase: {
        transaction: `HP${n}`, status: 'APPROVED', approved_date: Date.parse(iso(n)), order_date: Date.parse(iso(n)), recurrence_number: n,
        date_next_charge: Date.parse(`${next(n)}T12:00:00Z`), price: { value: 50, currency_value: 'BRL' }, full_price: { value: 50, currency_value: 'BRL' },
      },
      subscription: { status: 'ACTIVE', plan: { id: 1, name: 'Mensal' }, subscriber: { code: 'SUB1' } },
    },
  }),
  cakto: (n) => ({
    event: n === 1 ? 'purchase_approved' : 'subscription_renewed', secret: 'tok', data: {
      id: `o${n}`, refId: `R${n}`, status: 'paid', offer_type: 'main', amount: 50, currency: 'BRL', paidAt: iso(n),
      customer: { email: 'ana@x.com', name: 'Ana' }, product: { id: 'p', name: 'Plano' },
      subscription: { id: 'sub1', amount: '50.00', recurrence_period: 30, status: 'active' }, subscription_period: n,
    },
  }),
  hubla: (n) => ({
    type: 'invoice.payment_succeeded', event: {
      product: { id: 'p', name: 'Plano' }, products: [{ id: 'p', name: 'Plano' }],
      invoice: {
        id: `inv${n}`, subscriptionId: 'sub1', type: n === 1 ? 'sell' : 'renewal', amount: { totalCents: 5000 },
        payer: { email: 'ana@x.com', firstName: 'Ana' }, statusAt: [{ status: 'paid', when: iso(n) }], receivers: [{ currency: 'BRL' }],
      },
      subscriptions: [{ id: 'sub1', type: 'recurring', billingCycleMonths: 1 }],
    },
  }),
  lastlink: (n) => ({
    Id: `e${n}`, IsTest: false, Event: n === 1 ? 'Purchase_Order_Confirmed' : 'Recurrent_Payment', Data: {
      Products: [{ Id: 'p', Name: 'Plano' }], Buyer: { Email: 'ana@x.com', Name: 'Ana' },
      Purchase: { PaymentId: `pay${n}`, Recurrency: 1, RecurrenceNumber: n, PaymentDate: iso(n), Price: { Value: 50 }, Payment: {} },
      Subscriptions: [{ Id: 'sub1', ProductId: 'p' }], Plan: { Name: 'Mensal', Recurrency: 1, Amount: 50 },
    },
  }),
  ticto: (n) => ({
    status: 'authorized', token: 'tok', order: { hash: `T${n}`, paid_amount: 5000, order_date: local(n) },
    item: { product_name: 'Plano', product_id: 1, amount: 5000 }, customer: { email: 'ana@x.com', name: 'Ana' },
    subscriptions: [{ id: 119, interval: 1, is_smart_installment: 0, successful_charges: n }],
  }),
  payt: (n) => ({
    integration_key: 'tok', test: false, status: n === 1 ? 'paid' : 'subscription_renewed', transaction_id: `P${n}`,
    customer: { email: 'ana@x.com', name: 'Ana' }, product: { name: 'Plano', price: 5000 },
    transaction: { payment_status: 'paid', total_price: 5000, paid_at: local(n) },
    subscription: { code: 'B4', charges: n, periodicity: '1 month', status: 'active' },
  }),
  perfectpay: (n) => ({
    token: 'tok', code: `PPC${n}`, sale_amount: 50, currency_enum_key: 'BRL', sale_status_enum: 2, date_created: local(n), date_approved: local(n),
    product: { name: 'Plano' }, customer: { email: 'ana@x.com', full_name: 'Ana' },
    subscription: { code: 'PPCS1', charges_made: n, next_charge_date: `${next(n)} 09:00:00`, status: 'active' },
  }),
  mundpay: (n) => ({
    id: `ord${n}`, event_type: 'order.paid', status: 'paid', amount: '5000', currency: 'BRL', paid_at: iso(n),
    customer: { email: 'ana@x.com', name: 'Ana' }, offers: [{ id: 'o', name: 'Plano', type: 'principal' }],
    subscription: { public_id: 'sub_01', status: 'active', current_cycle: n, is_renewal: n > 1, interval: 'month', interval_count: 1, snapshot_price_cents: 5000 },
  }),
  greenn: (n) => ({
    type: 'sale', event: 'saleUpdated', currentStatus: 'paid', product: { id: 3, name: 'Plano', type: 'SUBSCRIPTION', period: 30 },
    sale: { id: 100 + n, amount: 50, paid_at: iso(n) }, client: { id: 9, email: 'ana@x.com', name: 'Ana' },
  }),
  guru: (n) => ({
    api_token: 'tok', webhook_type: 'transaction', id: `g${n}`, status: 'approved', dates: { ordered_at: iso(n) },
    contact: { email: 'ana@x.com', name: 'Ana' }, product: { name: 'Plano' }, payment: { total: 50, gross: 50, currency: 'BRL' },
    subscription: { id: 'sub_1', charged_every_days: 30 },
  }),
  kirvano: (n) => ({
    event: n === 1 ? 'SALE_APPROVED' : 'SUBSCRIPTION_RENEWED', type: 'RECURRING', status: 'APPROVED', sale_id: '5MV9R7Y9', total_price: 'R$ 50,00',
    created_at: local(n), payment: { finished_at: local(n) }, customer: { email: 'ana@x.com', name: 'Ana' }, products: [{ id: 'p', name: 'Plano' }],
    plan: { name: 'Mensal', charge_frequency: 'MONTHLY' },
  }),
  // Sem ciclo no corpo: sai da distância entre as cobranças.
  eduzz: (n) => ({
    event: 'myeduzz.invoice_paid', data: {
      id: `f${n}`, buyer: { email: 'ana@x.com', name: 'Ana' }, paid: { value: 50, currency: 'BRL' }, paidAt: iso(n),
      items: [{ productId: 'p', name: 'Plano', price: { value: 50, currency: 'BRL' }, billingType: 'recurrence' }], contract: { id: 'c1', isUnlimitedInstallments: false },
    },
  }),
  monetizze: (n) => ({
    chave_unica: 'tok', codigo_status: n === 1 ? '2' : '101', venda: { codigo: n, valor: '50.00', dataInicio: local(n), dataFinalizada: local(n) },
    produto: { nome: 'Plano' }, comprador: { email: 'ana@x.com', nome: 'Ana' },
    assinatura: { codigo: '1104', status: 'Ativa', data_assinatura: local(1), parcela: String(n) },
  }),
  asaas: (n) => ({
    id: `evt${n}`, event: 'PAYMENT_CONFIRMED', dateCreated: local(n),
    payment: { id: `pay_${n}`, customer: 'cus_1', subscription: 'sub_1', value: 50, netValue: 48, description: 'Plano', billingType: 'CREDIT_CARD', status: 'CONFIRMED' },
  }),
  assiny: (n) => ({
    event: 'approved_purchase', data: {
      offer: { amount: 5000, amount_client: 5000, recurrence: 'MONTHLY', product: { id: 'p', name: 'Plano' }, subscription: { id: 'sub1', recurrence: 'MONTHLY', cycle: n } },
      transaction: { id: `tx${n}`, currency: 'BRL', created_at: iso(n), status: 'approved' }, client: { email: 'ana@x.com', full_name: 'Ana' },
    },
  }),
  abacatepay: (n) => ({
    event: n === 1 ? 'subscription.completed' : 'subscription.renewed', productName: 'Plano', data: {
      subscription: { id: 'subs_tA', amount: 5000, currency: 'BRL', frequency: 'MONTHLY', status: 'ACTIVE' }, customer: { email: 'ana@x.com', name: 'Ana' },
      checkout: { id: 'bill_1', status: 'PAID', paidAmount: 5000 }, payment: { id: `card_${n}`, status: 'APPROVED', paidAmount: 5000, updatedAt: iso(n) },
    },
  }),
};

describe('assinatura por webhook, checkout a checkout', () => {
  it.each(Object.keys(CHARGES))('%s: a renovação vira venda, e as duas são a mesma assinatura', async (platform) => {
    const { sales, send } = setup();
    await send(platform, CHARGES[platform](1));
    await send(platform, CHARGES[platform](2));
    await send(platform, CHARGES[platform](2)); // reentrega

    expect(sales.map((s) => [s.status, s.amount])).toEqual([['approved', 50], ['approved', 50]]);
    expect(new Set(sales.map((s) => s.metadata.recurring.id)).size).toBe(1);
    expect(mrrOn(sales, '2026-12-15')).toMatchObject({ mrr: 50, activeSubscribers: 1 });
    expect(mrrOn(sales, '2027-01-20')).toMatchObject({ mrr: 0, activeSubscribers: 0 });
  });

  it('Kiwify: o plano e a assinatura vêm em Subscription', () => {
    const body = { order_id: 'o2', order_status: 'paid', subscription_id: 'sub1', Subscription: { id: 'sub1', plan: { frequency: 'semi-annually' } } };
    expect(readRecurringCharge('kiwify', body)).toEqual({ platform: 'kiwify', id: 'sub1', cycle: '6 month', amount: null });
  });

  it('renovação com evento próprio não manda Purchase; a primeira cobrança manda', async () => {
    for (const platform of ['abacatepay', 'cakto', 'kirvano', 'lastlink', 'payt']) {
      const { send, capi } = setup();
      await send(platform, CHARGES[platform](1));
      expect([platform, capi.sendPurchases.mock.calls.length]).toEqual([platform, 1]);
      await send(platform, CHARGES[platform](2));
      expect([platform, capi.sendPurchases.mock.calls.length]).toEqual([platform, 1]);
    }
    expect(isRenewalEvent('kiwify', { event: 'subscription.renewed' })).toBe(false);
  });

  it('compra avulsa, parcelamento e checkout sem suporte não são assinatura', () => {
    expect(readRecurringCharge('eduzz', { data: { contract: { id: 'c' }, items: [{ billingType: 'Única' }, { billingType: 'single' }] } })).toBeNull();
    expect(readRecurringCharge('eduzz', { data: { contract: { id: 'c', isUnlimitedInstallments: true }, items: [{ billingType: 'recurrence' }] } })).toBeNull();
    expect(readRecurringCharge('ticto', { subscriptions: [{ id: 1, interval: 1, is_smart_installment: 1 }] })).toBeNull();
    expect(readRecurringCharge('hubla', { event: { invoice: { subscriptionId: 's' }, subscriptions: [{ id: 's', type: 'one_time', billingCycleMonths: 1 }] } })).toBeNull();
    expect(readRecurringCharge('greenn', { product: { id: 1, type: 'TRANSACTION', period: 30 }, client: { id: 1 } })).toBeNull();
    expect(readRecurringCharge('guru', { subscription: [] })).toBeNull();
    expect(readRecurringCharge('kirvano', { type: 'ONE_TIME', sale_id: 'x' })).toBeNull();
    expect(readRecurringCharge('asaas', { payment: { id: 'pay', installment: 'i' } })).toBeNull();
    expect(readRecurringCharge('cartpanda', { order: { id: 1 } })).toBeNull();
    for (const platform of Object.keys(CHARGES)) for (const body of [null, {}, [], 'x']) expect(readRecurringCharge(platform, body)).toBeNull();
  });
});

describe('cancelar ou atrasar não é reembolso', () => {
  const unaffected = async (platform: string, event: any) => {
    const { sales, send } = setup();
    await send(platform, CHARGES[platform](1));
    await send(platform, event);
    expect(sales.map((s) => s.status)).toEqual(['approved']);
  };

  it('Monetizze: 102 (inadimplente) e 103 (cancelada)', async () => {
    for (const codigo_status of ['102', '103']) await unaffected('monetizze', { ...CHARGES.monetizze(1), codigo_status });
  });

  it('Greenn: contrato cancelado, em atraso, e contrato pago que repete a venda', async () => {
    const { sale, ...rest } = CHARGES.greenn(1);
    const contract = { ...rest, type: 'contract', event: 'contractUpdated', currentSale: sale, contract: { id: 55 } };
    for (const currentStatus of ['canceled', 'unpaid', 'paid']) await unaffected('greenn', { ...contract, currentStatus });
  });

  it('Guru: o webhook de assinaturas não é venda', async () => {
    await unaffected('guru', { ...CHARGES.guru(1), webhook_type: 'subscription', id: 'sub_1', status: 'canceled' });
  });

  it('Kirvano: SUBSCRIPTION_CANCELED repete o sale_id da compra', async () => {
    await unaffected('kirvano', { ...CHARGES.kirvano(1), event: 'SUBSCRIPTION_CANCELED', status: 'CANCELED' });
  });

  it('LastLink: aviso de cancelamento, renovação pendente e remoção de acesso', async () => {
    for (const Event of ['Subscription_Canceled', 'Subscription_Renewal_Pending', 'Purchase_Request_Confirmed']) await unaffected('lastlink', { ...CHARGES.lastlink(2), Event });
    await unaffected('lastlink', { Event: 'Subscription_Product_Access', Data: { Action: 'Remove', Subscription: { Id: 'sub1' } } });
  });

  it('renovação expirada ou recusada não derruba o mês que já foi pago', async () => {
    await unaffected('eduzz', { ...CHARGES.eduzz(2), event: 'myeduzz.invoice_expired' });
    await unaffected('hotmart', { ...CHARGES.hotmart(2), event: 'PURCHASE_CANCELED' });
    await unaffected('perfectpay', { ...CHARGES.perfectpay(2), sale_status_enum: 6 });
    await unaffected('guru', { ...CHARGES.guru(2), status: 'canceled' });
  });
});

describe('reembolso de uma cobrança', () => {
  it('derruba só a cobrança reembolsada', async () => {
    const events: [string, any][] = [
      ['lastlink', { ...CHARGES.lastlink(2), Event: 'Payment_Refund' }],
      ['cakto', { ...CHARGES.cakto(2), event: 'refund' }],
      ['asaas', { ...CHARGES.asaas(2), event: 'PAYMENT_REFUNDED' }],
      ['assiny', { ...CHARGES.assiny(2), event: 'chargedback_purchase' }],
      ['mundpay', { ...CHARGES.mundpay(2), event_type: 'order.chargeback' }],
    ];
    for (const [platform, refund] of events) {
      const { sales, send } = setup();
      await send(platform, CHARGES[platform](1));
      await send(platform, CHARGES[platform](2));
      await send(platform, refund);
      expect([platform, sales.map((s) => s.status)]).toEqual([platform, ['approved', 'refunded']]);
    }
  });
});

describe('Asaas', () => {
  it('conta uma vez quando o dinheiro cai, e ignora criada, vencida e reembolso negado', async () => {
    const { sales, send } = setup();
    for (const event of ['PAYMENT_CREATED', 'PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED', 'PAYMENT_OVERDUE', 'PAYMENT_REFUND_DENIED', 'PAYMENT_PARTIALLY_REFUNDED']) {
      await send('asaas', { ...CHARGES.asaas(1), event });
    }
    expect(sales).toHaveLength(1);
    expect(sales[0]).toMatchObject({ external_id: 'pay_1', status: 'approved', amount: 50, product_name: 'Plano', sold_at: '2026-11-10T12:00:00.000Z' });
  });

  it('parcelas do mesmo parcelamento são um pedido só', async () => {
    const { sales, send } = setup();
    for (const n of [1, 2]) {
      const body = CHARGES.asaas(n);
      await send('asaas', { ...body, payment: { ...body.payment, subscription: undefined, installment: 'inst_1' } });
    }
    expect(sales.map((s) => s.order_external_id)).toEqual(['inst_1', 'inst_1']);
  });
});

it('Hubla no modo de compatibilidade: uma venda, com o total da fatura, mesmo com order bump', async () => {
  const { sales, send } = setup();
  const body = CHARGES.hubla(1);
  await send('hubla', body);
  await send('hubla', { ...body, event: { ...body.event, products: [{ id: 'b', name: 'Bump' }] } });
  await send('hubla', { ...body, event: { ...body.event, invoice: { ...body.event.invoice, id: 'inv1-offer-1', parentInvoiceId: 'inv1', amount: { totalCents: 1500 } } } });
  expect(sales).toMatchObject([{ external_id: 'inv1', amount: 50 }]);
});

it('GG Checkout: a renovação entra no faturamento só quando paga', async () => {
  const { sales, send, capi } = setup();
  const body = (status: string) => ({
    event: 'subscription.renewed', customer: { email: 'ana@x.com' }, payment: { id: 'g1', status, amount: 50 }, product: { id: 'p', title: 'Plano' },
  });
  await send('ggcheckout', body('failed'));
  expect(sales).toHaveLength(0);
  await send('ggcheckout', body('paid'));
  expect(sales).toMatchObject([{ status: 'approved', amount: 50 }]);
  expect(capi.sendPurchases).not.toHaveBeenCalled();
});
