import { describe, expect, it } from 'vitest';
import { INSTALLED_UPDATES, parseUpdates, pendingMigrations, pendingUpdates, updatePrompt, type Update } from './updates';

const update = (id: string, migrations: string[] = []): Update => ({ id, title: `Versão ${id}`, highlights: ['Novidade'], migrations });
const A = update('2027-01-01', ['20270101120000_a.sql']);
const B = update('2027-01-02', ['20270102120000_b.sql', '20270101120000_a.sql']);

describe('atualizações', () => {
  it('pendente é o que está no público e não está instalado', () => {
    expect(pendingUpdates([B, A], [A])).toEqual([B]);
    expect(pendingUpdates([A], [B, A])).toEqual([]);
  });

  it('ids instalados não se repetem', () => {
    expect(new Set(INSTALLED_UPDATES.map((item) => item.id)).size).toBe(INSTALLED_UPDATES.length);
  });

  it('o prompt lista as migrations de todas as pendentes, em ordem e sem repetir', () => {
    expect(pendingMigrations([B, A])).toEqual(['20270101120000_a.sql', '20270102120000_b.sql']);
    const prompt = updatePrompt([B, A]);
    expect(prompt.indexOf('20270101120000_a.sql')).toBeLessThan(prompt.indexOf('20270102120000_b.sql'));
    expect(prompt.indexOf('20270102120000_b.sql')).toBeLessThan(prompt.indexOf('git push origin main'));
  });

  it('sem migration, o prompt diz que o banco não muda', () => {
    expect(updatePrompt([update('2027-01-03')])).toContain('não há migration para rodar');
  });

  it('título e novidades não entram no prompt', () => {
    expect(updatePrompt([{ ...A, title: 'TITULO', highlights: ['NOVIDADE'] }])).not.toMatch(/TITULO|NOVIDADE/);
  });

  it('recusa lista fora do formato, inclusive nome de migration com comando', () => {
    expect(() => parseUpdates({})).toThrow();
    expect(() => parseUpdates([{ ...A, migrations: ['20270101120000_a.sql; rm -rf .'] }])).toThrow();
    expect(() => parseUpdates([{ ...A, id: 'nova' }])).toThrow();
  });
});
