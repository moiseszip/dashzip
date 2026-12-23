import { describe, expect, it } from 'vitest';
import { indexerParams, panelPlatforms } from './trackingPlatforms';

describe('panelPlatforms', () => {
  it('usa a lista de checkouts do painel, na ordem, sem desconhecidos', () => {
    const list = panelPlatforms({ tracking_platforms: ['wiapy', 'nada', 'kiwify', 'wiapy'], tracking_platform: 'wiapy' });
    expect(list.map((p) => p.id)).toEqual(['wiapy', 'kiwify']);
  });

  it('painel salvo antes da lista: o checkout unico', () => {
    expect(panelPlatforms({ tracking_platforms: [], tracking_platform: 'hotmart' }).map((p) => p.id)).toEqual(['hotmart']);
    expect(panelPlatforms({ tracking_platform: null })).toEqual([]);
    expect(panelPlatforms(null)).toEqual([]);
  });
});

describe('indexerParams', () => {
  it('um parametro por tipo, na ordem dos checkouts', () => {
    const list = panelPlatforms({ tracking_platforms: ['wiapy', 'kiwify', 'hotmart', 'kirvano'] });
    expect(indexerParams(list)).toEqual(['utm_term', 'sck', 'src']);
  });
});
