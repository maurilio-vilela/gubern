# 23 — Modelo funcional e contrato de integração: Mundo das Dunas

## Objetivo e estado deste documento

Este documento transforma a separação já aprovada entre Dialogix e FIRMVS em um contrato
funcional para a operação turística da Mundo das Dunas. Ele orienta o workspace empresarial
do GUBERN e futuras tarefas no workspace técnico do FIRMVS.

É uma especificação de domínio, não uma declaração de que todos os módulos ou endpoints já
existem. Antes de implementar cada operação, o líder técnico do FIRMVS deve confrontar este
contrato com o código, os schemas, as APIs e os módulos realmente disponíveis.

## 1. Fronteira de autoridade

- **Dialogix:** identidade conversacional do lead, conversas, histórico de relacionamento,
  qualificação, apresentação da proposta e follow-up no WhatsApp.
- **FIRMVS:** fonte empresarial dos cadastros mestres após o cutover de cada domínio,
  catálogo, preços e regras, versões de orçamento, venda confirmada, reservas, fornecedores,
  execução operacional e registros financeiros.
- **GUBERN:** coordenação, planejamento, agentes e contexto executivo. Não substitui a
  autoridade de nenhum dos dois produtos.

A passagem de dados não significa dual-write. Para cada domínio deve existir um único
sistema autoritativo no estado atual da migração. O FIRMVS só passa a ser fonte oficial de
um domínio depois de cutover validado. Até lá, a fonte atual permanece autoritativa.

## 2. Modelo conceitual de entidades

O modelo abaixo descreve responsabilidades e relações, não nomes obrigatórios de tabelas.

| Entidade | Responsabilidade | Sistema autoritativo de destino |
|---|---|---|
| Lead / identidade conversacional | Origem do contato, canal, qualificação e atribuição comercial | Dialogix |
| Conversa / interação | Mensagens, histórico, preferências e follow-ups | Dialogix |
| Cliente | Pessoa ou organização responsável pela compra | FIRMVS após cutover de clientes |
| Viajante / participante | Pessoa vinculada à viagem ou a um item reservado; pode não ser o comprador | FIRMVS após cutover de reservas |
| Produto / pacote | Oferta comercial composta ou unitária | FIRMVS |
| Serviço | Passeio, transfer, hospedagem, experiência ou outro item executável | FIRMVS |
| Fornecedor | Parceiro que fornece um serviço ou capacidade | FIRMVS |
| Orçamento / versão | Condições, itens, preços, custos, validade e revisão ofertada | FIRMVS após cutover de orçamentos |
| Venda | Compromisso comercial originado de uma versão aceita do orçamento | FIRMVS |
| Reserva | Agregado operacional que representa a viagem/compra | FIRMVS |
| Item de reserva | Serviço individual com data, participantes, fornecedor e estado próprios | FIRMVS |
| Recebível / pagamento / reembolso | Valores cobrados, recebidos e devolvidos | FIRMVS |
| Conta a pagar / custo / comissão | Obrigações e custos associados a fornecedores e vendas | FIRMVS |
| Vínculo externo | Correspondência entre IDs de Dialogix e FIRMVS | Registro de integração; sem autoridade comercial própria |

### Relações principais

1. Um cliente pode originar vários leads/conversas e realizar várias compras. A associação
   entre a identidade do Dialogix e o cadastro do FIRMVS deve ser explícita, sem deduplicar
   pessoas apenas por nome.
2. Um orçamento possui uma ou mais versões. Cada versão é imutável depois de apresentada;
   alterações de preço, data, disponibilidade ou escopo geram nova versão.
3. Uma venda confirmada referencia exatamente a versão aceita do orçamento. A aceitação
   registrada pelo Dialogix é um comando de negócio, não confirmação automática da venda.
4. Uma venda pode originar uma reserva. A reserva agrega os serviços da viagem.
5. Uma reserva contém itens independentes. Cada item pode ter fornecedor, data, participantes,
   custo, preço, política de cancelamento e estado de confirmação próprios.
6. Pagamentos, recebíveis, custos, contas a pagar, comissões e reembolsos referenciam a venda,
   a reserva ou o item aplicável. Não devem ser inferidos apenas do texto da conversa.

## 3. Composição de produtos e reservas

O FIRMVS deve representar pelo menos três modalidades operacionais:

### Serviço próprio

A Mundo das Dunas executa diretamente o serviço. O item de reserva deve apontar para a
capacidade, equipe, veículo, guia ou recurso operacional aplicável, conforme o módulo
existente. A confirmação depende da disponibilidade interna.

### Serviço de fornecedor

Um parceiro executa o serviço. O item deve manter o fornecedor responsável, referência da
solicitação/booking externa quando existir, custo contratado, condições e estado da
confirmação. Uma solicitação enviada ao parceiro não equivale a uma reserva confirmada.

### Pacote combinado

Um pacote comercial pode reunir hospedagem, passeios, transfers e experiências executados
por fornecedores ou pela própria empresa. O pacote é uma composição; cada serviço deve
continuar individualizado como item da reserva para permitir confirmação parcial, alterações,
cancelamentos, custos e margem por componente.

**Regra:** não tratar um pacote combinado como uma única reserva indivisível. A reserva pode
estar parcialmente confirmada enquanto um ou mais itens aguardam disponibilidade ou retorno
de fornecedor.

## 4. Ciclo comercial e operacional

1. **Entrada:** Dialogix cria/atualiza o lead e mantém a conversa. O identificador do lead
   acompanha as operações seguintes como referência externa.
2. **Qualificação:** o agente coleta somente os dados necessários, por exemplo período,
   quantidade de viajantes, destinos, hospedagem, serviços e preferências.
3. **Consulta:** Dialogix solicita ao FIRMVS catálogo, preço, regra e disponibilidade por
   ferramentas autorizadas. Uma consulta deve indicar instante da informação e validade,
   quando aplicável.
4. **Orçamento:** o FIRMVS registra o orçamento e sua versão após o cutover do domínio.
   Dialogix apresenta a proposta no canal conversacional. Recalcular ou alterar condições
   produz nova versão rastreável.
5. **Aceitação:** Dialogix registra a manifestação do cliente e envia um comando idempotente
   de aceite, referenciando orçamento e versão. O FIRMVS revalida as condições necessárias.
6. **Venda:** somente o FIRMVS confirma a venda e devolve o ID e o estado oficial. Se preço,
   validade ou disponibilidade tiver mudado, a operação retorna para revisão de proposta.
7. **Reserva:** o FIRMVS cria a reserva e seus itens, associando clientes, participantes,
   serviços e fornecedores. A confirmação é controlada por item.
8. **Financeiro:** o FIRMVS controla recebíveis, pagamentos, custos, contas a pagar,
   comissões e reembolsos. Dialogix recebe apenas estados e valores autorizados para informar
   o cliente.
9. **Execução:** operações atualizam os itens da reserva conforme confirmação, realização,
   alteração ou cancelamento.
10. **Pós-venda:** FIRMVS publica o estado final dos serviços; Dialogix conduz satisfação,
    suporte e relacionamento posterior.

Nenhum agente deve comunicar “venda confirmada”, “reserva confirmada” ou “pagamento recebido”
antes de receber a confirmação do sistema autoritativo.

## 5. Estados de referência

Os nomes abaixo são estados conceituais. A implementação deve alinhá-los aos enums e
transições existentes no FIRMVS, evitando duplicar estados com significados equivalentes.

| Agregado | Estados de referência |
|---|---|
| Orçamento | draft, issued, accepted, expired, rejected, superseded |
| Venda | pending_validation, confirmed, cancelled, refunded |
| Reserva | draft, pending_confirmation, partially_confirmed, confirmed, in_progress, completed, cancelled |
| Item de reserva | pending, confirmation_requested, confirmed, unavailable, in_progress, completed, cancelled |
| Pagamento | pending, partially_paid, paid, overdue, refunded, partially_refunded |

Estado financeiro e estado operacional são independentes. Uma reserva confirmada pode ter
saldo pendente; um pagamento recebido não confirma automaticamente os serviços com
fornecedores.

## 6. Contrato de eventos Dialogix ↔ FIRMVS

Os eventos são notificações de fatos ocorridos; comandos são solicitações de alteração.
Não misturar os dois tipos. Cada operação de escrita deve ser exposta por ferramenta MCP/API
com schema estrito, autorização própria e resposta tipada.

### Eventos de origem Dialogix

- `lead.created`
- `lead.qualified`
- `quote.presented`
- `quote.accepted` (manifestação do cliente registrada no canal; ainda sujeita à validação do FIRMVS)

### Comandos enviados ao FIRMVS

Exemplos conceituais de comandos, sujeitos aos schemas e grants que forem publicados:

- `catalog.availability.query`
- `quote.create` / `quote.revise`
- `quote.accept` (com orçamento e versão explícitos)
- `reservation.cancel.request`

Comandos recebem resposta tipada. Eles não devem ser publicados como eventos factuais antes
de o FIRMVS confirmar o resultado.

### Eventos de origem FIRMVS

- `quote.created`
- `quote.revised`
- `sale.confirmed`
- `sale.rejected`
- `reservation.created`
- `reservation.item.status_changed`
- `payment.status_changed`
- `reservation.changed`
- `reservation.cancelled`
- `service.completed`
- `refund.issued`

### Envelope mínimo

Todo evento publicado deve conter:

- `event_id` único e `event_type`;
- `schema_version`;
- `source_system` e `tenant_id`;
- `occurred_at` em UTC;
- `aggregate_type`, `aggregate_id` e versão/sequência do agregado;
- `correlation_id` para ligar a jornada Dialogix → FIRMVS;
- `causation_id` quando o evento resultar de outro evento;
- `idempotency_key` para comandos e efeitos repetíveis;
- payload mínimo com IDs e estados necessários ao consumidor.

Evitar colocar conversas completas, documentos, telefones, dados de pagamento ou dados pessoais
no envelope. Quando o consumidor precisar de detalhes, deve consultar o sistema de origem por
uma operação autorizada e limitada à finalidade.

## 7. Integridade, idempotência e falhas

- Toda criação/alteração iniciada por integração recebe uma chave de idempotência estável.
  Repetir a mesma solicitação retorna o resultado original, sem criar nova venda, reserva ou
  cobrança.
- O vínculo externo registra, no mínimo, sistema de origem, tipo de entidade, ID local, ID
  remoto, data de sincronização e estado do vínculo. A combinação que identifica um vínculo
  deve possuir unicidade definida pelo contrato.
- Eventos podem ser entregues mais de uma vez. Consumidores deduplicam por `event_id` e
  processam comandos por `idempotency_key`.
- Eventos atrasados ou fora de ordem não podem regredir um agregado. Usar versão/sequência
  do agregado; se houver lacuna ou conflito, consultar a fonte autoritativa.
- Falhas transitórias usam retry limitado com backoff. Falhas permanentes ou esgotamento de
  tentativas vão para fila de exceção/DLQ, com alerta e reprocessamento auditável.
- Não adotar “última gravação vence” entre Dialogix e FIRMVS. Divergências seguem o domínio
  autoritativo e geram exceção quando a regra não for suficiente.
- O Event Ledger do GUBERN registra metadados, IDs de correlação e resultados allowlisted,
  sem copiar conteúdo privado da conversa ou payloads sensíveis.
- Mudanças de status financeiras e operacionais devem sempre apontar para o evento e registro
  que as originou.

## 8. Cutover por domínio

Cada domínio possui um registro de migração contendo: sistema autoritativo atual, sistema
destino, estado, responsável, data de cutover, regra de reconciliação, mapeamento de IDs e
última sincronização.

Estados sugeridos: `not_started`, `in_migration`, `validated`, `operational` e
`retired`.

Checklist mínimo antes de alterar a autoridade:

1. inventariar campos, regras e processos no sistema atual;
2. definir mapeamento de entidades e IDs, sem deduplicação presumida;
3. migrar uma amostra e reconciliar totais/relacionamentos;
4. validar leitura, escrita, idempotência, auditoria e recuperação de falhas;
5. registrar aprovação e instante do cutover;
6. bloquear novas escritas no domínio legado e manter referência de consulta conforme política;
7. documentar plano de rollback e critérios para acioná-lo.

Não habilitar escrita simultânea nos dois sistemas como mecanismo de migração.

## 9. Segurança e autoridade

- Não permitir SQL genérico, shell, acesso direto ao banco ou endpoints Master através do
  agente de integração.
- Cada ferramenta deve declarar recurso, tenant, escopo, operação, classificação de risco,
  campos permitidos e política de aprovação.
- Consultas podem ser automatizadas dentro de grants explícitos. Escritas em venda, reserva,
  pagamento, reembolso, fornecedor ou dados de cliente devem aplicar a política de risco e
  aprovação correspondente.
- O FIRMVS valida novamente tenant, disponibilidade, preço, estado e autorização no momento
  da escrita; não confia na qualificação ou no estado informado pelo Dialogix.
- Logs, diffs e relatórios não devem expor credenciais, dados de pagamento ou dados pessoais
  além do mínimo necessário.

## 10. Critérios de aceite para a próxima implementação

- O catálogo diferencia produto/pacote de serviços que compõem a execução.
- Uma reserva pode combinar serviços próprios e de fornecedores, com estado individual por
  item e confirmação parcial.
- Uma venda referencia uma versão específica e aceita de orçamento.
- Uma venda ou reserva não é criada duas vezes quando a mesma solicitação é reenviada.
- Dialogix recebe IDs e estados oficiais e mantém a conversa sem se tornar fonte financeira
  ou operacional.
- Alterações e cancelamentos de itens não apagam a história nem recalculam silenciosamente
  condições já aceitas.
- Eventos incluem correlação, versão do agregado e dados mínimos; duplicidade, atraso e
  conflito são tratados de forma explícita.
- O estado de cutover fica visível por domínio; nenhum módulo é anunciado como operacional
  antes da validação técnica.
