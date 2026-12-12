# 17 — Portfólio empresarial e operações comerciais

## Modelo de portfólio do GUBERN Office

O Office coordena três frentes de negócio distintas:

1. **Mundo das Dunas:** empresa de turismo.
2. **Dialogix SaaS:** negócio de software que comercializa o CRM Dialogix.
3. **FIRMVS SaaS:** negócio de software que comercializará o ERP FIRMVS quando o produto e
   sua operação comercial estiverem maduros.

Dialogix e FIRMVS também são produtos de tecnologia, com workspaces de engenharia separados.
O fato de um SaaS ter uma operação comercial acompanhada pelo Office não mistura sua
equipe comercial com os agentes que desenvolvem o produto.

## Separação de workspaces

| Workspace de negócio | Workspace técnico relacionado | Papel |
|---|---|---|
| `mundo-das-dunas` | `dialogix` e `firmvs` | Operação turística que usa os dois sistemas |
| `dialogix-saas` | `dialogix` | Comercialização do CRM Dialogix |
| `firmvs-saas` | `firmvs` | Comercialização do ERP FIRMVS |

Os workspaces comerciais usam GUBERN Owner para políticas, metas, coordenação de agentes e
relatórios do Office. As referências aos produtos são somente Context Bridge; não concedem
acesso Master nem privilégios administrativos.

## Operação comercial Dialogix SaaS

É uma operação própria para vender e sustentar o produto Dialogix: aquisição, qualificação,
demonstração, teste, proposta, fechamento, onboarding, relacionamento, suporte, expansão e
retenção. O sistema comercial atualmente utilizado pode ser o próprio Dialogix, com o funil
e as entidades publicados para o agente comercial. O líder técnico do produto continua
responsável por roadmap, releases, defeitos e capacidade técnica; não administra o funil
comercial por inferência.

## Operação comercial FIRMVS SaaS

É uma frente comercial independente, ativada conforme o produto amadurecer. O escopo
comercial deverá contemplar prospecção, qualificação, demonstrações, propostas, contratos,
fechamento, implantação, suporte, renovação e expansão. O FIRMVS poderá gerir os próprios
processos comerciais/ERP quando esses módulos estiverem disponíveis e validados. Antes
disso, o Office deve marcar o processo como planejado ou parcial, sem simular capacidade.

## Operação turística Mundo das Dunas

A Mundo das Dunas utiliza Dialogix como CRM e frente conversacional de atendimento,
qualificação, apresentação de orçamentos, negociação e relacionamento. O FIRMVS é a
retaguarda ERP para cadastros, orçamentos, vendas, financeiro, clientes, fornecedores,
reservas, site e gestão operacional conforme a migração seja concluída módulo a módulo.

A integração entre ambos usa MCP e um agente de IA de integração, com ferramentas
específicas e limitadas. O agente apoia a negociação consultando dados empresariais no ERP
e sincroniza o resultado comercial para o FIRMVS quando o domínio já estiver oficialmente
migrado.

## Regras de consolidação executiva

O CEO pode fornecer uma visão consolidada do portfólio, mas deve preservar a segregação:

- cada frente tem seu próprio pipeline, carteira, metas, receita, despesas e KPIs;
- métricas indicam a frente, o workspace e a fonte de origem;
- não deduplicar clientes entre negócios sem uma regra de identidade explícita;
- não somar vendas ou leads de sistemas que possam conter o mesmo registro;
- separar métricas observadas, estimativas e metas;
- exibir data de atualização e lacunas de integração.

## Agentes e hierarquia

Cada frente pode ter um gestor de negócio e especialistas comerciais/operacionais. Cada
produto mantém um líder técnico e agentes de engenharia no seu workspace de produto.

O CEO coordena ambos os lados, mas delega para a hierarquia correta. O gestor comercial
pode solicitar ao líder técnico uma informação de capacidade, recurso ou release pelo
Context Bridge; não acessa o repositório nem altera o roadmap diretamente. O líder técnico
pode reportar disponibilidade do produto, sem receber autoridade sobre preços, contratos
ou carteira comercial.

## Critérios de aceite

- O CEO responde separadamente sobre turismo, Dialogix SaaS e FIRMVS SaaS.
- A visão consolidada preserva a origem e não mistura funis ou receitas.
- Agentes comerciais e técnicos possuem grants, ferramentas e metas distintos.
- A integração Mundo das Dunas identifica a fonte autoritativa de cada domínio e estágio
  da migração.
- A operação comercial FIRMVS é apresentada como planejada/parcial até os módulos e
  processos correspondentes estarem efetivamente maduros.
