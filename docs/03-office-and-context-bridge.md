# 03 — Escritório e Context Bridge

## Escritório é um workspace de negócio

O Escritório não é apenas uma animação de agentes. É o ambiente operacional onde equipes virtuais trabalham com tarefas, filas, métricas, aprovações e integrações empresariais.

### Departamentos iniciais
- Diretoria/Planejamento: priorização, metas, relatórios e coordenação.
- Administração: documentos, agenda, políticas e rotinas.
- Financeiro: relatórios, conciliação assistida, despesas, receitas e previsão.
- Marketing: estratégia, campanhas, posicionamento e análise.
- Conteúdo: pauta, copy, design briefs, vídeo e calendário editorial.
- Vendas: pesquisa, qualificação, CRM, propostas e follow-up.
- Sucesso do Cliente: onboarding, saúde de contas, feedback e retenção.
- Operações: processos, automação e indicadores.

Cada departamento tem um agente gestor, perfis especialistas, fila de trabalho, skills autorizadas, conectores MCP e orçamento separado. A hierarquia é funcional, não uma simulação de autoridade humana: decisões legais, financeiras e de pessoal continuam sujeitas a políticas e aprovações humanas.

## Tela Office

A tela deve oferecer duas visões complementares:

1. **Mapa do escritório:** áreas/departamentos, estações de trabalho, agentes, estado (livre, executando, aguardando aprovação, bloqueado, erro), tarefa atual, runtime/modelo, orçamento consumido e próximo passo.
2. **Painel operacional:** fila de tarefas, prioridades, prazos, atividades recentes, aprovações pendentes, indicadores e alertas.

Interações essenciais: abrir detalhe do agente; pausar/retomar novas atribuições; cancelar execução; abrir artefatos; aprovar/rejeitar uma ação; transferir tarefa; revisar histórico. A UI deve ser útil sem animações, respeitar `prefers-reduced-motion` e ser acessível por teclado.

## Context Bridge entre workspaces

O Escritório pode consultar informações dos projetos por ferramentas estreitas, de leitura e com escopo explícito. Não recebe acesso irrestrito aos repositórios.

### Ferramentas iniciais permitidas
- `projects.list`
- `project.summary.read`
- `project.capabilities.read`
- `project.roadmap.read`
- `project.release_history.read`
- `project.known_issues.read`
- `project.public_metrics.read`
- `project.work_request.create`

### Exemplo de perguntas atendidas
- “Quais funcionalidades do Dialogix já existem para campanhas?”
- “Qual é o estado atual da integração MCP do FIRMVS?”
- “Que trabalho técnico é necessário para suportar uma nova campanha?”

### O que o Escritório não recebe por padrão
- conteúdo bruto de clientes, contatos e tickets;
- dados bancários, segredos fiscais, credenciais ou tokens;
- variáveis de ambiente, chaves, cookies ou arquivos de sessão;
- permissão para alterar código, banco de dados ou configurações dos projetos;
- acesso a dados identificáveis sem base legal e autorização específica.

`project.work_request.create` registra uma demanda na fila do workspace de destino. O Planner/Architect do projeto avalia, transforma em plano e devolve status e estimativas. O Escritório não escreve diretamente no repositório do projeto.

## Memória

Separar:
- memória por workspace (decisões, preferências, fatos duráveis);
- memória por tarefa (plano, observações e resultado);
- memória compartilhada aprovada (glossário, portfólio, políticas corporativas).

Toda memória deve ter origem, data, escopo, classificação de sensibilidade, validade/expiração e mecanismo de correção. Evitar memória global implícita compartilhada entre os três ambientes.
