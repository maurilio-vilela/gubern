# 08 — Modelo de autoridade e acesso MCP

## Regra central

GUBERN coordena trabalho, mas não se torna automaticamente administrador dos produtos
que conecta. A autoridade é explícita, limitada ao sistema de destino e validada pelo
próprio sistema de destino. O Context Bridge não pode funcionar como bypass de autorização.

## Três domínios de autoridade distintos

| Domínio | Identidade | O que administra | O que não concede |
|---|---|---|---|
| **Tenant/empresa** | usuário ou agente autorizado para uma empresa | dados e operações daquela empresa, conforme scopes operacionais | console global do SaaS ou outra empresa |
| **Master do produto** | identidade Master explicitamente provisionada no produto | console e administração global daquele produto específico | administração dos outros produtos ou do GUBERN |
| **GUBERN Owner** | proprietário/administrador da própria plataforma GUBERN | usuários, workspaces, políticas, conexões, workers, orçamento e configuração do GUBERN | privilégio implícito de Master no FIRMVS ou Dialogix |

### Separação entre produtos

- Dialogix Master administra somente o Dialogix.
- FIRMVS Master administra somente o FIRMVS.
- GUBERN Owner administra somente o GUBERN e as conexões/grants que lhe foram concedidos.
- Um grant para um produto não pode ser reutilizado em outro produto ou recurso OAuth.
- Um administrador de tenant/empresa não é Master apenas por possuir uma role administrativa local.

## Conexões MCP

GUBERN atua como cliente MCP de servidores externos. Cada conexão guarda, de forma
isolada:
- servidor e URL do recurso;
- issuer/authorization server e audience esperada;
- projeto e domínio de autoridade (operacional ou Master);
- identidade/conta conectada, owner e workspace autorizado;
- escopos concedidos, validade, estado de revogação e política de uso;
- referência a segredo cifrado, nunca o token em texto no banco de configuração;
- limites de ferramenta, rate limit, timeout e política de confirmação.

A implementação deve usar os fluxos OAuth suportados pelo servidor MCP e pelos clientes
conectados, com PKCE quando aplicável. Não presumir que todos os fornecedores suportam a
mesma modalidade de registro de cliente ou autorização. Verificar cada integração no
momento da implementação.

## Context Bridge

O Office e os agentes de coordenação recebem ferramentas estreitas por projeto, por exemplo:

- `projects.list`
- `project.summary.read`
- `project.capabilities.read`
- `project.roadmap.read`
- `project.release_history.read`
- `project.known_issues.read`
- `project.public_metrics.read`
- `project.work_request.create`

Essas ferramentas são de leitura controlada ou criação de demanda. Não concedem leitura
arbitrária do repositório, dados de clientes, segredos ou acesso ao console Master.

## Administração Master pelo GUBERN

Quando houver conexão Master com FIRMVS ou Dialogix:

1. O servidor de destino expõe recurso, audience, metadados, OAuth grant e scopes
   próprios para o endpoint Master.
2. O consentimento é autorizado por uma identidade Master daquele produto.
3. O GUBERN armazena o grant em cofre cifrado e associa a conexão ao projeto correto.
4. Toda chamada valida issuer, audience, scopes, grant, identidade e política no destino.
5. Tokens operacionais não são aceitos pelo endpoint Master; tokens Master não são aceitos
   pelo endpoint operacional.
6. Operações sensíveis exigem confirmação humana vinculada à ação e ao recurso-alvo.

### Ferramentas Master — primeira família candidata

- visão geral/saúde da plataforma;
- leitura e gestão de tenants;
- planos e assinaturas;
- administração de usuários e concessões;
- configurações de plataforma;
- gestão de integrações;
- auditoria e histórico administrativo.

A lista real de ferramentas e scopes pertence ao contrato de cada produto. GUBERN não
inventa nem amplia permissões que o produto não publicou.

## Ações de alto risco

Suspender ou excluir tenant, alterar planos/cobrança, mudar papéis ou concessões, excluir
contas, executar deploy e ações destrutivas precisam de aprovação explícita. A aprovação
contém hash dos argumentos normalizados, recurso-alvo, identidade que aprovou, validade,
contexto e chave de idempotência quando aplicável. A mudança de payload invalida a aprovação.

## Controles obrigatórios

- Audience/resource binding: token de um recurso não funciona em outro.
- Isolamento por workspace e projeto em credenciais, logs e ferramentas.
- Revogação imediata ou invalidação explícita de cache após remoção de grants.
- Nenhuma ferramenta genérica de SQL, shell remoto ou proxy de rota administrativa.
- Segredos não entram em prompts, outputs, logs, diffs ou artefatos.
- Testes negativos para acesso cruzado entre tenant, Master e GUBERN Owner.


## Papel do CEO virtual e autoridade do Office

O CEO é o principal agente de coordenação da empresa, não um superusuário implícito dos
produtos. Ele pode consultar o estado publicado de departamentos e projetos, abrir demandas,
delegar para gestores, produzir briefings e usar ferramentas conectadas mediante grants
explícitos. A identidade de CEO/Office Owner é uma autoridade do ambiente GUBERN Office.

- O CEO pode administrar filas, agentes, workflows, metas e conectores do Office conforme
  as permissões GUBERN Owner.
- O CEO não pode chamar console Master do Dialogix/FIRMVS sem grant OAuth Master separado.
- O gestor Financeiro não recebe automaticamente as ferramentas concedidas a Marketing.
- Uma conexão instalada pelo proprietário precisa ter escopo de uso por departamento,
  identidade, ferramenta e finalidade.
- O uso de ferramenta externa deve registrar conexão, agente, usuário patrocinador, ação,
  payload hash, resultado e origem.

## Grants de ferramentas de produtividade

Cada connector grant identifica fornecedor, conta, identidade autorizadora, workspace,
departamento, scopes, ferramentas permitidas, classificação de risco e validade. Separar
capacidade de leitura da capacidade de escrita. Um token amplo do fornecedor deve ser
reduzido por política interna: o fato de o OAuth grant possuir scope amplo não obriga o
GUBERN a expor a capacidade correspondente aos agentes.

Enviar mensagens/e-mails, publicar, alterar registros reais, compartilhar arquivos,
convidar usuários, movimentar dinheiro ou executar ação destrutiva exige aprovação conforme
a política de risco. A aprovação é revogada quando conexão, destino ou argumentos mudam.


## Workspace de negócio Mundo das Dunas

Mundo das Dunas é uma operação empresarial acompanhada pelo GUBERN Office. Seu workspace
usa a autoridade GUBERN Owner para administrar políticas, agentes, briefings e conectores
do próprio Office; essa autoridade não substitui a autorização operacional do Dialogix ou
do FIRMVS.

Durante a migração:
- Dialogix é a fonte operacional atual para os fluxos ainda mantidos nele.
- FIRMVS é o destino de migração; passa a ser fonte de verdade para cada domínio somente
  após validação explícita do respectivo cutover.
- O Office deve mostrar sistema de origem, horário da última atualização e situação da
  migração. Não pode somar registros dos dois sistemas como se fossem uma única base nem
  presumir que uma migração concluída para um módulo concluiu todos os demais.
- Não fazer dual-write entre Dialogix e FIRMVS por padrão. A escrita só será habilitada
  em um sistema por operação, após grant e política próprios.
- Dados de viajantes e clientes permanecem restritos aos sistemas de origem; briefings do
  CEO usam agregados ou campos mínimos publicados, salvo concessão específica.
