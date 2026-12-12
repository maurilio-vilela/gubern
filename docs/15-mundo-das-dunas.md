# 15 — Workspace empresarial: Mundo das Dunas

## Objetivo

A Mundo das Dunas é a empresa de turismo que o GUBERN Office ajudará a administrar.
Ela possui um workspace de negócio próprio, distinto dos workspaces de produto Dialogix
e FIRMVS. O CEO do Office responde pela visão consolidada da empresa; os gestores de
departamento acompanham a operação e delegam trabalho dentro das permissões concedidas.

O workspace representa a empresa e seus processos, não uma nova instância de CRM/ERP.

## Estado da transição de sistemas

- **Dialogix:** sistema operacional atual para os fluxos que ainda estão rodando nele.
- **FIRMVS:** destino da migração em andamento. Só passa a ser autoridade de um domínio
  após o cutover desse domínio ser validado.
- **GUBERN Office:** camada de coordenação e visão executiva; não substitui a fonte oficial
  dos registros de clientes, vendas, reservas ou financeiro.

A migração pode ocorrer por módulos. Por isso, o Office deve registrar a fonte autoritativa
por domínio e período, indicar o estado do cutover e exibir a última sincronização. Não
deve presumir que toda a empresa já migrou apenas porque um módulo está no FIRMVS.

Não realizar dual-write entre Dialogix e FIRMVS por padrão. Ações de escrita devem ser
direcionadas a um único sistema de origem autoritativa, com grant e aprovação aplicáveis.

## Visão organizacional inicial

Departamentos que o CEO poderá coordenar:

- **Atendimento e Vendas:** leads, qualificação, propostas, follow-up e conversão.
- **Reservas e Operações:** confirmação de serviços, hospedagem, transfers, passeios,
  fornecedores, capacidade e logística dos viajantes.
- **Financeiro:** receitas, custos, pagamentos, comissões, margem por produto e conciliação.
- **Marketing e Conteúdo:** posicionamento, campanhas, calendário, redes sociais e análise.
- **Relacionamento e Pós-venda:** orientações pré-viagem, suporte durante a experiência,
  feedback e recorrência.
- **Diretoria/Planejamento:** metas, desempenho, prioridades, riscos e capacidade.

Essa estrutura é uma proposta organizacional inicial; a configuração efetiva dos agentes,
metas e indicadores será feita no Office Foundation.

## Contrato de contexto executivo

O Context Bridge deve priorizar indicadores agregados e dados operacionais mínimos:

| Domínio | Contexto executivo permitido como padrão |
|---|---|
| Atendimento/Vendas | leads por estágio, tempo de resposta agregado, conversão, propostas pendentes |
| Reservas | reservas por status/período, serviços confirmados, pendências e capacidade |
| Operações | agenda de passeios/transfers, ocorrências agregadas e riscos de execução |
| Financeiro | receita/custo/margem agregados, valores pendentes e conciliação por período |
| Marketing | campanhas, alcance/conversão agregados, calendário e desempenho de canais |
| Pós-venda | avaliações agregadas, chamados por status e temas recorrentes |

Contatos, números de telefone, documentos, conversas integrais, dados sensíveis de
viajantes e credenciais não são publicados ao CEO por padrão. Quando uma tarefa exigir
dados pessoais, a permissão deve ser específica, limitada à finalidade, ao agente e ao
período, com registro de auditoria.

Todo indicador publicado deve trazer sistema de origem, escopo, instante de consulta,
última atualização e eventuais lacunas. Dados de Dialogix e FIRMVS não podem ser somados
sem deduplicação e regra de autoridade explícita.

## Relação com workspaces de produto

O registry conecta `mundo-das-dunas` a `dialogix` e `firmvs` como workspaces relacionados.
Essa relação é apenas uma referência de Context Bridge. Ela não concede acesso ao
repositório, banco de dados, conversas, console Master ou credenciais dos produtos.

- Dialogix Master continua restrito à administração do Dialogix.
- FIRMVS Master continua restrito à administração do FIRMVS.
- O GUBERN Owner administra políticas, agentes e grants do Office.
- A equipe/agentes da Mundo das Dunas operam apenas com os acessos funcionais concedidos
  no sistema que for fonte de verdade para cada domínio.

## Critério de aceite

O CEO consegue informar a situação da Mundo das Dunas e separar claramente o que ainda
está no Dialogix, o que já foi migrado e validado no FIRMVS, o que está pendente e quando
cada fonte foi atualizada. Uma falha de integração ou dado desatualizado deve aparecer
como lacuna, nunca como confirmação de que a operação está saudável.
