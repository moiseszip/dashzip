import installed from '@/updates.json';

/**
 * Aviso de versão nova (docs/features/34-updates/updates.md).
 * `src/updates.json` vai dentro do app e diz o que esta instalação já tem. O
 * mesmo arquivo no repositório público diz o que já saiu; a diferença é o que falta.
 */
export const UPDATES_URL = 'https://raw.githubusercontent.com/moiseszip/dashzip/main/packages/frontend/src/updates.json';

export interface Update {
  id: string;
  title: string;
  highlights: string[];
  migrations: string[];
}

const ID = /^\d{4}-\d{2}-\d{2}(-\d+)?$/;
const MIGRATION = /^\d{14}_[a-z0-9_]+\.sql$/;

/** Da mais nova para a mais antiga. Arquivo fora do formato lança erro, para não esconder uma migration. */
export function parseUpdates(value: unknown): Update[] {
  if (!Array.isArray(value)) throw new Error('Lista de atualizações em formato inesperado.');
  return value.map((item) => {
    const { id, title, highlights, migrations } = (item ?? {}) as Partial<Update>;
    const valid = typeof id === 'string' && ID.test(id) && typeof title === 'string'
      && Array.isArray(highlights) && highlights.every((text) => typeof text === 'string')
      && Array.isArray(migrations) && migrations.every((file) => typeof file === 'string' && MIGRATION.test(file));
    if (!valid) throw new Error('Atualização em formato inesperado.');
    return { id, title, highlights, migrations };
  });
}

export const INSTALLED_UPDATES = parseUpdates(installed);

export async function fetchPublishedUpdates(): Promise<Update[]> {
  const response = await fetch(UPDATES_URL);
  if (!response.ok) throw new Error(`Lista de atualizações: HTTP ${response.status}`);
  return parseUpdates(await response.json());
}

/** O que já saiu e esta instalação ainda não tem. */
export function pendingUpdates(published: Update[], current: Update[] = INSTALLED_UPDATES): Update[] {
  const have = new Set(current.map((update) => update.id));
  return published.filter((update) => !have.has(update.id));
}

/** Migrations das atualizações pendentes, sem repetir, na ordem em que devem rodar. */
export function pendingMigrations(pending: Update[]): string[] {
  return [...new Set(pending.flatMap((update) => update.migrations))].sort();
}

/** Prompt para o agente do operador. Do arquivo público só entram os nomes das migrations, já validados. */
export function updatePrompt(pending: Update[]): string {
  const migrations = pendingMigrations(pending);
  const database = migrations.length
    ? `Aplique estas migrations no meu Supabase, nesta ordem e antes do push. Se faltar o SUPABASE_ACCESS_TOKEN, me peça:
${migrations.map((file) => `   npm run setup -- migration --file supabase/migrations/${file}`).join('\n')}`
    : 'Esta atualização não mexe no banco: não há migration para rodar.';
  return `Atualize o meu Dash.zip para a versão mais nova. Trabalhe na pasta do meu repositório do Dash.zip.

1. Confira o git status. Se houver mudança não commitada, me avise antes de continuar.
2. Confira se o remoto upstream aponta para https://github.com/moiseszip/dashzip.git (crie se não existir). Depois rode git fetch upstream e git merge upstream/main.
3. Se houver conflito, preserve as minhas personalizações e me pergunte quando não der para manter os dois lados.
4. Rode npm ci e npm run build. Se falhar, pare e me mostre o erro.
5. ${database}
6. Se uma migration falhar, não faça o push e me mostre o erro.
7. Rode git push origin main e espere a publicação terminar.
8. Rode npm run setup -- verify --app-url com o endereço do meu painel e me diga o que mudou. Em Configurações → Atualizações deve aparecer que o painel está atualizado.`;
}

const dismissedKey = (userId: string) => `dashzip:update-dismissed:${userId}`;

/** Id da última atualização que a pessoa já viu e fechou neste aparelho. */
export function readDismissedUpdate(userId: string): string | null {
  try { return localStorage.getItem(dismissedKey(userId)); } catch { return null; }
}

export function dismissUpdate(userId: string, id: string) {
  try { localStorage.setItem(dismissedKey(userId), id); } catch { /* navegação privada: volta no próximo acesso */ }
}
