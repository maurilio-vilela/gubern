# ADR-0038 — Definição da classe B e política local de egress (GUB-008 Fatia 1)

- **Status:** Accepted
- **Date:** 2026-12-15
- **Documentos afetados:** [docs/49](../49-provider-worker-egress-design.md),
  [docs/22](../22-runtime-adapter-protocol.md), [docs/42](../42-real-worker-audit-proof.md),
  [docs/48](../48-connector-grants-design.md),
  [ADR-0004](ADR-0004-runtime-and-credential-boundaries.md),
  [ADR-0032](ADR-0032-real-worker-audit-proof.md)

## Contexto

`docs/42` §5.2 bloqueia workers de provider (classe B) até a GUB-008 definir spike de
compatibilidade, autenticação suportada e egress mediado. O sandbox não tem rede e não deve
ganhar rede irrestrita. Não havia regra executável para decidir o egress de um worker.

## Decisão

1. Egress de worker de provider só existirá por um proxy mediado que consulta um avaliador
   determinístico e default-deny (`EgressPolicyEvaluator`) por salto, antes de abrir conexão.
2. Destinos são declarados por workspace e perfil de runner: host DNS público exato, porta
   443, prefixos de caminho, métodos, query opcional e teto de corpo. Sem curingas, IPs
   literais, nomes internos ou esquemas além de `https`.
3. Todo destino pertence a uma conexão do catálogo e exige um grant ativo dessa conexão no
   mesmo workspace (`ConnectorGrantStore`); revogação corta o egress na decisão seguinte.
4. O worker nunca envia cabeçalhos de credencial; o proxy injeta a credencial do vault pelo
   `secret_ref`. A auditoria não registra caminho, query, cabeçalhos, corpo nem `secret_ref`.
5. A classe B continua bloqueada até as seis condições de `docs/49` §5 (provider escolhido,
   spike na versão instalada, autenticação suportada, proxy implementado, custo verificável,
   checklist de auditoria) serem cumpridas e aprovadas.

## Consequências

- O critério de egress fica testável antes de existir rede, proxy ou provider.
- A Fatia 1 não alega worker de provider funcional, autenticação, proxy nem verificação de custo.
- O proxy futuro precisa ainda validar o IP resolvido (DNS rebinding), o que o avaliador,
  sem DNS, não cobre.
- `GUB-008` permanece pendente como runtime; a definição de entrada da classe B passa a existir.
