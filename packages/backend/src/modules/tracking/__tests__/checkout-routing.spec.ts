import { normalizePlatforms, PLATFORM_PARAM, trackerRouting } from '../checkout-routing';

describe('checkout-routing', () => {
  it('normalizePlatforms: so plataformas conhecidas, minusculas, sem repetir', () => {
    expect(normalizePlatforms(['Wiapy', 'kiwify', 'wiapy', 'nada', 3, null])).toEqual(['wiapy', 'kiwify']);
    expect(normalizePlatforms('wiapy')).toEqual([]);
    expect(normalizePlatforms(Object.keys(PLATFORM_PARAM))).toHaveLength(10);
  });

  it('painel antigo, sem lista: usa o parametro unico salvo', () => {
    expect(trackerRouting([], 'src')).toEqual({ params: ['src'], xcodUtm: false });
    expect(trackerRouting([], 'qualquer')).toEqual({ params: ['sck'], xcodUtm: false });
  });

  it('um checkout: o parametro dele, e a Hotmart com as UTMs no xcod', () => {
    expect(trackerRouting(['hotmart'], 'sck')).toEqual({ params: ['sck'], xcodUtm: true });
    expect(trackerRouting(['wiapy'], 'sck')).toEqual({ params: ['utm_term'], xcodUtm: false });
  });

  it('varios checkouts: os parametros de todos, sem repetir', () => {
    expect(trackerRouting(['wiapy', 'kiwify', 'hotmart'], 'utm_term')).toEqual({
      params: ['utm_term', 'sck'],
      xcodUtm: true,
    });
  });

  it('Hotmart com Greenn: o xcod fica com o indexador', () => {
    expect(trackerRouting(['hotmart', 'greenn'], 'sck')).toEqual({ params: ['sck', 'xcod'], xcodUtm: false });
  });
});
