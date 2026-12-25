# Atualizações

> **Módulos:** `packages/frontend/src/updates.json`, `src/lib/updates.ts`, `src/hooks/useUpdates.ts`, `src/components/UpdateNotice.tsx`, `src/components/CopyUpdatePrompt.tsx`, `src/components/settings/UpdatesCard.tsx`
> **Última atualização:** 2026-12-24

Avisa quem administra uma instância quando sai uma versão nova do Dash.zip e entrega o prompt para o agente dela atualizar.

## Como funciona

1. `updates.json` vai dentro do app e lista as versões que a instância já tem.
2. O navegador do administrador lê o mesmo arquivo no repositório público (`raw.githubusercontent.com`), ao abrir o painel e a cada 6 horas. Nada da instância é enviado.
3. Os `id` que estão no público e não estão no app são as atualizações pendentes.

O arquivo público fica em cache por até 5 minutos no GitHub. Sem rede ou com o arquivo fora do formato, o aviso não aparece, e a aba de Configurações mostra que não deu para verificar.

## Telas

- **Aviso no canto:** só para administradores (`ADMIN_EMAILS`). **Copiar prompt para atualizar** ou **Agora não**. As duas ações guardam a versão neste aparelho, e o aviso só volta na próxima.
- **Configurações → Atualizações:** pendentes com o que muda, o mesmo botão, **Verificar de novo** e a lista das já instaladas.

A pendência some quando a instância publica o código novo, porque o `updates.json` dela passa a ter a versão.

## O prompt

Traz os comandos de merge com o `upstream`, build, migrations das versões pendentes em ordem, push e verificação. Do arquivo público só entram nomes de migration no formato `AAAAMMDDHHMMSS_nome.sql`; título e novidades aparecem na tela, não no prompt.

O painel não atualiza sozinho porque precisaria guardar um token com escrita no GitHub e outro com acesso ao banco.

## Publicar uma versão

Acrescente uma entrada no topo de `updates.json`:

```json
{
  "id": "2027-01-15",
  "title": "Título curto",
  "highlights": ["O que muda para quem usa. A primeira linha aparece no aviso."],
  "migrations": ["20270115120000_exemplo.sql"]
}
```

- `id`: a data. Segunda versão no mesmo dia: `2027-01-15-2`. Não mude nem apague um `id` publicado.
- `migrations`: todas as que a versão traz, ou `[]`. O teste `schema-completo.spec.ts` falha se uma ficar de fora.
