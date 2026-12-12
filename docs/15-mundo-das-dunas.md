# 15 — Operação empresarial: Mundo das Dunas

## Objetivo e lugar no Office

A **Mundo das Dunas** é uma das frentes de negócio acompanhadas pelo GUBERN Office.
Ela tem um workspace empresarial próprio, distinto dos workspaces de engenharia do
Dialogix e do FIRMVS e das operações comerciais SaaS desses produtos.

O CEO do Office acompanha a empresa de turismo e coordena seus departamentos. O workspace
representa a empresa, seus processos, metas, agentes e indicadores; não é uma instância
alternativa do CRM ou do ERP.

## Papel de cada sistema

A operação da Mundo das Dunas usa Dialogix e FIRMVS com funções complementares:

### Dialogix — relacionamento e frente conversacional

O Dialogix permanece como a frente de contato com o viajante e de relacionamento comercial:

- recebe e organiza leads e conversas;
- agentes de IA conversam com potenciais clientes;
- identifica necessidades, destinos, datas, quantidade de pessoas e preferências;
- qualifica oportunidades e acompanha o estágio comercial;
- prepara/apresenta orçamentos ao cliente e conduz follow-ups;
- negocia e conduz a venda pela conversa;
- mantém o histórico de interação, preferências e relacionamento;
- comunica ao cliente atualizações operacionais recebidas do ERP.

### FIRMVS — retaguarda ERP e registro empresarial

O FIRMVS será a retaguarda de gestão da empresa, conforme cada módulo for migrado e
validado. A visão de destino inclui:

- cadastros e gestão de clientes e fornecedores;
- orçamentos e propostas como registros empresariais;
- vendas, pedidos e gestão comercial;
- financeiro, contas, recebimentos, pagamentos, custos e resultados;
- reservas, serviços contratados, hospedagem, passeios e transfers;
- integração com o site e demais canais;
- rotinas administrativas e demais capacidades de ERP disponíveis no produto.

O FIRMVS pode fornecer ao Dialogix dados necessários à conversa — por exemplo, preços,
regras, disponibilidade, condições e situação de reservas — através das ferramentas MCP
publicadas e autorizadas. O Dialogix continua responsável pela experiência conversacional
e pelo envio da proposta ao cliente.

**Atendimento tem dois sentidos diferentes:** Dialogix cuida da conversa e do relacionamento
com o viajante; FIRMVS cuida do registro e da execução administrativa/operacional do serviço
no ERP. A integração deve manter o contexto conectado sem transformar os dois sistemas em
fontes concorrentes.

## Fluxo comercial integrado

O fluxo-alvo para uma solicitação de viagem é:

1. O viajante inicia a conversa no Dialogix.
2. O agente de IA identifica a necessidade, qualifica o lead e coleta os dados necessários.
3. O agente de integração consulta o FIRMVS, quando o módulo estiver ativo, para obter
   informações empresariais como catálogo, preços, condições, disponibilidade e regras.
4. O agente do Dialogix prepara e apresenta o orçamento ao viajante, conduz a negociação e
   executa o follow-up pelo canal de relacionamento.
5. Quando o orçamento é aceito, o agente autorizado envia o comando de criação/atualização
   ao FIRMVS para registrar a venda, reserva e compromissos operacionais/financeiros, caso
   o domínio já tenha sido migrado e esteja habilitado.
6. O FIRMVS devolve identificadores e estados oficiais. O Dialogix atualiza o histórico
   comercial e os agentes podem informar o cliente sobre confirmação, pagamento, alteração
   ou cancelamento.
7. Mudanças posteriores na reserva/financeiro são publicadas de volta para o Dialogix por
   eventos MCP autorizados, para manter a conversa contextualizada.

O orçamento pode ser construído e apresentado pelo agente no Dialogix, mas deve possuir uma
identidade rastreável entre os sistemas. Após o cutover do domínio, o registro empresarial
do orçamento/venda/reserva fica no FIRMVS; o Dialogix guarda sua referência externa e o
histórico da negociação. Antes do cutover, vale a autoridade temporária declarada no mapa
de migração, sem duplicar a operação.

## Agente de integração via MCP

A comunicação Dialogix ↔ FIRMVS será feita por servidores/ferramentas MCP autorizados e por
um agente de IA de integração, com responsabilidades específicas:

- interpretar o objetivo de cada troca de dados;
- mapear IDs de lead, cliente, orçamento, venda e reserva entre os sistemas;
- consultar dados autorizados no ERP para apoiar o agente comercial;
- transmitir eventos e comandos para o sistema que detém a autoridade do domínio;
- devolver ao Dialogix IDs, status e resultados relevantes para o atendimento;
- detectar duplicidade, divergência, falha ou sincronização atrasada e escalar exceções.

O agente não deve usar SQL genérico, shell, endpoints Master ou credenciais administrativas
amplas. As ferramentas MCP devem ter schemas e escopos estreitos, por operação e tenant.
Escritas precisam de idempotência, correlation ID, trilha de auditoria e tratamento de
retries. Em conflitos, a regra de autoridade do domínio decide; não usar “última gravação
vence” sem uma política explícita.

## Autoridade durante a migração

A migração Dialogix → FIRMVS acontece por domínios e módulos, não por uma virada presumida
de toda a empresa. O Office deve manter um mapa de cutover com, no mínimo:

| Domínio | Papel do Dialogix | Papel do FIRMVS após cutover |
|---|---|---|
| Conversa, histórico e relacionamento | sistema principal | recebe referência/estado necessário, sem substituir o histórico conversacional |
| Lead e qualificação | CRM e agente comercial | cadastro/identidade empresarial vinculada, conforme integração |
| Catálogo, preços e regras | apresenta ao cliente | fonte empresarial de referência quando módulo ativo |
| Orçamento/proposta | prepara, envia, negocia e acompanha | registro empresarial oficial e versionado após cutover |
| Venda/pedido confirmado | registra o resultado comercial e comunica | registro ERP oficial após cutover |
| Reserva e execução de serviços | informa e acompanha o cliente | gestão operacional oficial após cutover |
| Financeiro | comunica cobranças e estados ao cliente | fonte oficial de lançamentos, recebimentos e pagamentos após cutover |
| Clientes e fornecedores | contexto de relacionamento do CRM | cadastro mestre empresarial após cutover |

Para cada domínio, registrar sistema autoritativo atual, estado (não iniciado, em migração,
validado, operacional ou desativado), data de cutover, IDs de correspondência e última
sincronização.

Não habilitar dual-write por padrão. Antes de um domínio migrar, o sistema atual continua
sendo a autoridade. Depois de validado, a escrita oficial deve ocorrer no FIRMVS, salvo
exceção documentada. A migração de um domínio não altera automaticamente a autoridade dos
demais.

## Visão organizacional inicial

Departamentos que o CEO poderá coordenar:

- **Atendimento e Vendas:** leads, qualificação, orçamentos conversacionais, follow-up e conversão.
- **Reservas e Operações:** confirmação de serviços, hospedagem, transfers, passeios,
  fornecedores, capacidade e logística dos viajantes.
- **Financeiro:** receitas, custos, pagamentos, comissões, margem por produto e conciliação.
- **Marketing e Conteúdo:** posicionamento, campanhas, calendário, redes sociais e análise.
- **Relacionamento e Pós-venda:** orientações pré-viagem, suporte durante a experiência,
  feedback e recorrência.
- **Diretoria/Planejamento:** metas, desempenho, prioridades, riscos e capacidade.

Essa estrutura é a base para o Office Foundation. A configuração efetiva de agentes,
metas, KPIs e fluxos depende dos módulos e integrações realmente disponíveis no FIRMVS e
no Dialogix.

## Contexto executivo e privacidade

O Context Bridge deve priorizar indicadores agregados e o mínimo de dados operacionais:

| Domínio | Contexto executivo padrão |
|---|---|
| Atendimento/Vendas | leads por estágio, tempo de resposta agregado, conversão e orçamentos pendentes |
| Reservas | reservas por status/período, serviços confirmados, pendências e capacidade |
| Operações | agenda de passeios/transfers, ocorrências agregadas e riscos |
| Financeiro | receita/custo/margem agregados, valores pendentes e conciliação por período |
| Marketing | campanhas, conversão agregada, calendário e desempenho de canais |
| Pós-venda | avaliações agregadas, chamados por status e temas recorrentes |

Contatos, números de telefone, documentos, conversas integrais, dados sensíveis de viajantes
e credenciais não são publicados ao CEO por padrão. Quando uma tarefa exigir dados pessoais,
a permissão deve ser específica, limitada à finalidade, ao agente e ao período, com auditoria.

Todo indicador deve mostrar sistema de origem, escopo, instante da consulta, última
atualização e lacunas. Dados de Dialogix e FIRMVS não podem ser somados sem deduplicação e
regra de autoridade explícita.

## Relação com os workspaces de produto

O workspace Mundo das Dunas referencia os workspaces técnicos `dialogix` e `firmvs`.
Essa ligação permite consultar capacidades, status e contratos publicados; não concede
acesso irrestrito a repositórios, bancos de dados, conversas, console Master ou credenciais.

- Dialogix Master administra somente Dialogix.
- FIRMVS Master administra somente FIRMVS.
- GUBERN Owner administra políticas, agentes e grants do Office.
- O agente de integração da Mundo das Dunas utiliza apenas grants operacionais limitados
  às ferramentas MCP publicadas por cada produto.

## Critério de aceite

O CEO consegue separar claramente: o que é conversa/negociação no Dialogix; o que é
registro ERP no FIRMVS; quais domínios já foram migrados; quais ainda não; e quando cada
fonte foi atualizada. Uma falha de integração ou dado desatualizado aparece como lacuna,
nunca como confirmação de que a operação está saudável.
