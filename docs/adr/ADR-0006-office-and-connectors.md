# ADR-0006 — Office executivo e conectores de produtividade

- **Status:** Accepted as product and architecture direction
- **Date:** 2026-12-12

## Contexto

O Office deve funcionar como cérebro executivo central da empresa. O proprietário conversa
com um CEO virtual para consultar operação, departamentos e projetos, delegar trabalho e
receber decisões/alertas. A experiência combina conversa, visão ilustrada da operação e
um hub de trabalho com ferramentas externas de produtividade.

## Decisão

- Office é uma superfície de primeira classe do GUBERN, não apenas um workspace interno.
- CEO virtual é o ponto de entrada executivo e coordena department managers e project leads.
- Organization View é uma projeção do Event Ledger e de fontes conectadas, com indicação
  explícita de frescor; não é uma simulação nem a fonte primária de dados.
- Work Hub é suportado por Connector Manager que integra APIs oficiais, MCP, OAuth e
  browser automation delimitada quando necessário.
- Grants e ferramentas são limitados por identidade, workspace, departamento, scopes,
  ação, risco e política de aprovação.
- Dados de FIRMVS/Dialogix continuam sob autoridade dos produtos. GUBERN Owner não herda
  privilégio Master; qualquer conexão Master é grant separado do respectivo produto.
- Escritas externas, publicação, envio, alterações reais e operações críticas obedecem
  classificação de risco e aprovação vinculada à ação.

## Consequências

- O roadmap prioriza CEO/briefings, Connector Manager, Organization View e Work Hub como
  épicos próprios, em fases que dependem de Context Bridge, Event Ledger e Authorization
  Gateway.
- O backend não deve anunciar uma integração como disponível sem OAuth/API/MCP validado,
  escopos e testes.
- O Office pode responder com dados incompletos, mas precisa sinalizar origem, timestamp
  e lacunas; nunca deve inventar estado quando um conector falha.
- A UI deve manter alternativa acessível em listas e painéis sem depender de animação.
