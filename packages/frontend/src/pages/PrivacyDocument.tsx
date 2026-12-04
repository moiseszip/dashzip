import React from 'react';
import { ArrowLeft } from 'lucide-react';

export const deletionId = 'exclusao-de-dados';
const headingClass = 'text-xl font-semibold text-foreground';
const linkClass = 'font-medium text-accent-readable underline underline-offset-4';

export function privacySettings(env: Record<string, unknown>) {
  return {
    controller: String(env.VITE_PRIVACY_CONTROLLER ?? '').trim(),
    contact: String(env.VITE_PRIVACY_CONTACT_EMAIL ?? '').trim(),
    metaApp: String(env.VITE_PRIVACY_META_APP ?? '').trim(),
    instagram: String(env.VITE_PRIVACY_INSTAGRAM_ACCOUNT ?? '').trim(),
    hosting: String(env.VITE_PRIVACY_HOSTING ?? '').trim(),
  };
}

export function PrivacyDocument({ controller, contact, metaApp, instagram, hosting }: ReturnType<typeof privacySettings>) {
  const deletionEmail = `mailto:${contact}?subject=${encodeURIComponent('Solicitação de exclusão de dados')}`;

  return (
    <main className="min-h-screen bg-background">
      <div className="container mx-auto max-w-4xl px-4 py-12">
        <a
          href="/"
          className="mb-6 inline-flex h-10 items-center gap-2 rounded-md px-5 text-sm font-medium text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
        >
          <ArrowLeft aria-hidden="true" className="h-4 w-4" />
          Voltar
        </a>

        <h1 className="mb-8 text-2xl font-semibold text-foreground">Política de Privacidade</h1>

        <div className="space-y-5 leading-relaxed text-muted-foreground">
          <p><strong>Última atualização</strong> em <time dateTime="2026-11-25">25 de novembro de 2026</time>.</p>
          <p>
            Esta política explica como esta instância do Dash.zip trata dados pessoais
            conforme a Lei Geral de Proteção de Dados (LGPD, Lei nº 13.709/2018).
            {metaApp && <> Ela também descreve o uso dos dados recebidos pelo aplicativo {metaApp} da Meta.</>}
          </p>
          <p><a href={`#${deletionId}`} className={linkClass}>Como solicitar a exclusão de dados</a></p>

          <h2 className={headingClass}>1. Quem trata os dados</h2>
          <p>
            O responsável por esta instância do Dash.zip é {controller || 'o Operador que a mantém'}.
            Esse responsável é o controlador dos dados tratados pela instância
            {instagram && ' e pela integração de comentários do Instagram'}.
            Os dados ficam no banco de dados e na hospedagem contratados pelo controlador.
          </p>

          <h2 className={headingClass}>2. Dados de usuários do painel</h2>
          <p>
            Tratamos nome, e-mail, registros de acesso e preferências para autenticar você,
            proteger sua conta e lembrar suas configurações.
          </p>

          <h2 className={headingClass}>3. Dados recebidos da Meta</h2>
          <h3 className="font-semibold text-foreground">Contas de anúncio e Marketing API</h3>
          <p>
            O Dash.zip consulta as contas de anúncio autorizadas no Meta Business. Para as contas
            vinculadas a cada painel, a Meta fornece dados como identificadores, nomes, moeda, fuso,
            status e orçamento, além de métricas agregadas de campanhas, conjuntos e anúncios, como
            gasto, impressões, alcance, cliques e ações. O histórico de alterações de status e orçamento
            pode incluir o horário e o nome de quem fez a alteração.
          </p>
          <p>
            Usamos esses dados para acompanhar o desempenho dos anúncios e relacioná-lo às vendas
            atribuídas no painel. Quando o usuário autorizado solicita ou configura uma regra, o
            Dash.zip pode pausar ou reativar campanhas, conjuntos e anúncios, ou ajustar o orçamento
            das campanhas e dos conjuntos que o controlam.
          </p>
          {instagram && (
            <>
              <h3 className="font-semibold text-foreground">Comentários do Instagram de {instagram}</h3>
              <p>
                A Meta envia à integração de comentários o texto do comentário e, quando
                disponíveis, o nome de usuário e os identificadores da conta do autor, do comentário
                e da publicação. Quando o comentário contém uma palavra-chave da automação,
                a integração responde no próprio comentário e envia por mensagem privada o
                link do material associado à palavra-chave.
              </p>
              <p>
                A integração registra os dados recebidos no aviso da Meta, o link enviado e o
                resultado das tentativas de resposta para evitar duplicidade e investigar falhas.
                Também consulta o tipo, a legenda e o identificador curto da publicação para
                identificar a origem da visita pelo link.
              </p>
            </>
          )}

          <h2 className={headingClass}>4. Dados de visitantes e compradores</h2>
          <p>
            Nas páginas de venda com o rastreador do Dash.zip, coletamos visitas, origem (UTMs),
            identificadores de anúncio e de navegador, endereço IP, informações do navegador e
            cliques no checkout. Os checkouts conectados enviam os dados dos pedidos, como valor,
            status e dados de contato do comprador. Usamos esses dados para analisar o funil,
            atribuir vendas às campanhas e medir conversões.
          </p>
          <p>
            Quando a API de Conversões está habilitada, podemos enviar à Meta eventos de visita,
            início de checkout e compra. Campos como e-mail e telefone são transformados por hash
            antes do envio. A API também pode receber endereço IP, informações do navegador e
            identificadores do Pixel e do clique em seu formato original.
          </p>
          <p>
            O rastreador do Dash.zip respeita o sinal Do Not Track quando o navegador o fornece
            e interrompe a coleta na página.
          </p>

          <h2 className={headingClass}>5. Segurança e compartilhamento</h2>
          <p>
            O Dash.zip usa um token de usuário do sistema (System User) para consultar e gerenciar
            as contas autorizadas na Meta. O servidor usa o token nas chamadas à API. Ao salvar a
            conexão, o Dash.zip cifra o token antes de gravá-lo no banco. O painel exige autenticação
            e restringe o acesso às pessoas com permissão para cada painel.
          </p>
          {instagram && (
            <p>
              O servidor verifica a assinatura dos avisos enviados pela Meta antes de processar
              comentários do Instagram. As credenciais usadas para responder ficam no servidor,
              e a leitura e a gravação dos registros de comentários são restritas ao servidor.
            </p>
          )}
          <p>
            Prestadores de hospedagem e banco de dados processam dados para manter o serviço.
            Os checkouts conectados fornecem os dados dos pedidos. A Meta recebe os dados
            necessários para executar as ações nas contas de anúncio e, quando habilitado, para
            medir conversões{instagram && ' e publicar ou enviar as respostas do Instagram'}.
          </p>
          {hosting && <p>{hosting}</p>}

          <h2 className={headingClass}>6. Retenção</h2>
          <p>
            O Dash.zip consulta as métricas da Meta conforme o período selecionado e usa cache
            temporário para reduzir requisições. Algumas consultas podem reaproveitar a última
            leitura por até três horas quando a Meta limita as chamadas. Os dados e as credenciais
            da conexão ficam no banco. Desativar uma conta no painel interrompe as consultas e
            ações do painel para a conta. Para solicitar a remoção do registro da conexão, use
            as instruções abaixo.
          </p>
          {instagram && (
            <p>
              Os registros dos comentários ficam no banco para evitar respostas duplicadas e
              investigar falhas. A remoção desses registros é feita pela equipe responsável pela
              integração, inclusive quando atende a um pedido de exclusão.
            </p>
          )}
          <p>
            Os demais registros são mantidos enquanto necessários para as finalidades descritas.
            Ao término do tratamento, os dados pessoais são eliminados, observadas as hipóteses
            de conservação previstas no art. 16 da LGPD.
          </p>

          <h2 className={headingClass}>7. Seus direitos e contato</h2>
          <p>
            Você pode pedir confirmação de tratamento, acesso, correção, informação sobre
            compartilhamento, portabilidade, anonimização, bloqueio ou eliminação de dados,
            bem como revogação do consentimento quando aplicável, nos termos da LGPD.
            {' '}
            {contact
              ? <>Envie sua solicitação para <a href={`mailto:${contact}`} className={`${linkClass} break-words`}>{contact}</a>.</>
              : 'Envie sua solicitação ao administrador desta instância pelo canal que ele usa para atender sua operação.'}
          </p>
          <p>
            Se o pedido continuar sem solução após o contato com o controlador, você pode apresentar
            uma petição à Autoridade Nacional de Proteção de Dados (ANPD).
            {' '}<a className={linkClass} href="https://www.gov.br/pt-br/servicos/abrir-requerimento-relacionado-a-lgpd">Canal de atendimento da ANPD</a>.
          </p>

          <h2 id={deletionId} className={`${headingClass} scroll-mt-6`}>8. Como solicitar a exclusão de dados</h2>
          <ol className="list-decimal space-y-2 pl-6">
            <li>
              {contact
                ? <>Envie um e-mail para <a href={deletionEmail} className={`${linkClass} break-words`}>{contact}</a></>
                : 'Entre em contato com o administrador desta instância'}
              {' '}com o assunto <strong>Solicitação de exclusão de dados</strong>.
            </li>
            <li>
              Diga quais dados quer excluir. Para dados do painel, informe o e-mail de acesso
              e, se pertinente, o ID da conta de anúncios. Para dados de uma visita ou compra,
              informe o site visitado e a data aproximada ou o número do pedido.
              {instagram && <> Para dados do Instagram, informe seu @usuário e a data aproximada
                ou o link da publicação em que comentou.</>}
              {' '}Mantenha suas senhas, códigos de acesso e tokens em sigilo.
            </li>
            <li>
              A equipe pode pedir as informações mínimas necessárias para verificar sua identidade
              ou autorização. Use o mesmo canal para acompanhar o pedido. A resposta informa a
              exclusão realizada ou quais registros precisam ser conservados e por quê.
            </li>
          </ol>
          <p>
            Se você administra a conta de anúncios e quer interromper o acesso, abra
            {' '}<strong>Tracking → Integrações → Gerenciar contas</strong> no Dash.zip,
            desmarque a conta e salve. Remova também a permissão do usuário do sistema para essa
            conta no Meta Business. Para excluir os dados mantidos pelo serviço, envie a solicitação acima.
          </p>
        </div>
      </div>
    </main>
  );
}
