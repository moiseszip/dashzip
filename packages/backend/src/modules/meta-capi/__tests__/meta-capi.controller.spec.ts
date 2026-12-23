import { BadRequestException } from '@nestjs/common';
import { MetaCapiController } from '../meta-capi.controller';

const WS = '11111111-2222-4333-8444-555555555555';
const MISSING = { code: '42703', message: 'column workspaces.tracking_platforms does not exist' };

/** Banco de mentira: guarda os updates e responde ao select com a linha atual. */
function build({ migrated }: { migrated: boolean }) {
  const row: Record<string, any> = {
    tracking_platform: 'wiapy',
    tracking_param: 'utm_term',
    tracking_domain: null,
    meta_pixel_id: null,
    meta_capi_token: null,
    meta_test_event_code: null,
    meta_mirror_browser: false,
    ...(migrated ? { tracking_platforms: ['wiapy'] } : {}),
  };
  const updates: Record<string, any>[] = [];
  const from = () => ({
    select: (columns: string) => ({
      eq: () => ({
        single: async () =>
          !migrated && columns.includes('tracking_platforms') ? { data: null, error: MISSING } : { data: { ...row }, error: null },
      }),
    }),
    update: (fields: Record<string, any>) => ({
      eq: async () => {
        updates.push(fields);
        if (!migrated && 'tracking_platforms' in fields) return { error: MISSING };
        Object.assign(row, fields);
        return { error: null };
      },
    }),
  });
  const capi = { assertOwner: jest.fn(), invalidateConfig: jest.fn() };
  const controller = new MetaCapiController(capi as any, { getClient: () => ({ from }) } as any, {} as any);
  return { controller, updates, row };
}

describe('MetaCapiController settings', () => {
  it('salva a lista e deriva dela o checkout principal e o parametro', async () => {
    const { controller, updates } = build({ migrated: true });
    const res = await controller.updateSettings('u', { workspace_id: WS, tracking_platforms: ['wiapy', 'kiwify'] });
    expect(updates).toEqual([{ tracking_platforms: ['wiapy', 'kiwify'], tracking_platform: 'wiapy', tracking_param: 'utm_term' }]);
    expect(res.tracking_platforms).toEqual(['wiapy', 'kiwify']);
  });

  it('cliente antigo manda so o checkout unico: a lista acompanha', async () => {
    const { controller, row } = build({ migrated: true });
    await controller.updateSettings('u', { workspace_id: WS, tracking_platform: 'kiwify', tracking_param: 'sck' });
    expect(row.tracking_platforms).toEqual(['kiwify']);
  });

  it('banco sem a migration: um checkout ainda salva nas colunas antigas', async () => {
    const { controller, row } = build({ migrated: false });
    const res = await controller.updateSettings('u', { workspace_id: WS, tracking_platforms: ['kiwify'] });
    expect(row).toMatchObject({ tracking_platform: 'kiwify', tracking_param: 'sck' });
    expect(res.tracking_platforms).toEqual(['kiwify']);
  });

  it('banco sem a migration: varios checkouts pedem a migration', async () => {
    const { controller } = build({ migrated: false });
    await expect(
      controller.updateSettings('u', { workspace_id: WS, tracking_platforms: ['wiapy', 'kiwify'] }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
