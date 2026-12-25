import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * A instalação nova roda só supabase/schema_completo.sql. Migration que não
 * estiver lá deixa o banco do operador sem a coluna ou tabela, e o painel não abre.
 */
const SUPABASE = join(__dirname, '../../../../../supabase');
const normalize = (sql: string) => sql.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').trim();

describe('supabase/schema_completo.sql', () => {
  const schema = normalize(readFileSync(join(SUPABASE, 'schema_completo.sql'), 'utf8'));
  const migrations = readdirSync(join(SUPABASE, 'migrations')).filter((file) => file.endsWith('.sql'));

  it('encontra as migrations', () => expect(migrations.length).toBeGreaterThan(0));

  it.each(migrations)('contém %s', (file) => {
    const statements = normalize(readFileSync(join(SUPABASE, 'migrations', file), 'utf8'))
      .split(';').map((statement) => statement.trim()).filter(Boolean);
    expect(statements.filter((statement) => !schema.includes(statement))).toEqual([]);
  });

  // O prompt de atualização do painel só manda rodar as migrations anunciadas em updates.json.
  it('toda migration desde o aviso de atualizações está anunciada, e as anunciadas existem', () => {
    const file = join(SUPABASE, '../packages/frontend/src/updates.json');
    const announced = (JSON.parse(readFileSync(file, 'utf8')) as { migrations: string[] }[]).flatMap((update) => update.migrations);
    expect(announced.filter((name) => !migrations.includes(name))).toEqual([]);
    expect(migrations.filter((name) => name >= '20261224' && !announced.includes(name))).toEqual([]);
  });
});
