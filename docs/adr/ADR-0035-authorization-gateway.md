# ADR-0035 — Gateway de autorização local: desenho, critérios e Fatia 1 (GUB-013)

- **Status:** Accepted (critérios de desenho e Fatia 1 local; não autoriza provider, auth/egress, credenciais, grants reais, vault ou mudança de autoridade)
- **Date:** 2026-12-15
- **Owners:** GUBERN Core
- **Implementation:** Fatia 1 em `contracts/authorization-gateway.schema.json`, `src/authorization-gateway.ts` e `test/authorization-gateway.test.ts`: contrato de decisão, confirmação humana vinculada e matriz X1–X12 no motor local, sem CLI/vault/OAuth/rede. **Extensão local (implementação aprovada pelo operador em 2026-12-22, AG-17..AG-19 / cabeamento CLI em AG-20 após `C9-18`):** mapa CLI/vault/grants em `docs/61-authorization-gateway-cli-map.md` e adaptador local gateway ↔ `DurableConnectorGrantStore` ↔ `FileSecretVault` ↔ `DurableApprovalFlow` L3/L4 (somente local, sem OAuth/MCP/API reais nem rede). `docs/04`, `docs/08` (domínios, MCP, Master, alto risco, controles), ADR-0002 (workspaces e domínios de autoridade), ADR-0004 (runtime e fronteiras de credenciais) e ADR-0006 (office e conectores) permanecem vigentes e não são alterados no sentido.

## Contexto

O backlog (GUB-013) exige separação Tenant/Master/GUBERN Owner com confirmação humana
e testes de negação cruzada. `docs/08` já fixa os três domínios não intercambiáveis, o
isolamento de conexões MCP, a administração Master via grant separado, as ações de alto
risco com aprovação vinculada e os controles obrigatórios (audience/resource binding,
isolamento por workspace, revogação imediata, sem ferramentas genéricas de SQL/shell/
proxy, sem segredos em prompts/logs/diffs). Faltava fechar, em um documento auditável,
o contrato do ponto único de decisão (gateway), o formato da confirmação vinculada e a
matriz mínima de aceite — sem tocar em código, grants reais ou segredos, e sem colidir
com a Frente 37 (`task scheduler --workspace`, Trilha A). O desenho vive em
`docs/44-authorization-gateway-design.md`.

## Decisão

1. **Gateway como ponto único fail-closed.** Toda ação que cruze domínios ou toque
   ação de alto risco passa por uma decisão local explícita; ausência, erro ou
   ambiguidade de política nega. O Context Bridge nunca é bypass.
2. **Domínios preservados.** Tenant, Master do produto e GUBERN Owner seguem não
   intercambiáveis (`docs/08` § domínios e § separação entre produtos); ADMIN de
   empresa não equivale a Master; tokens operacionais e Master não se cruzam.
3. **Capacidade mínima por grant.** Leitura e escrita separadas por workspace,
   departamento, identidade, ferramenta e finalidade; scope amplo do fornecedor é
   reduzido por política interna antes de virar capacidade do agente.
4. **Binding e validação no destino.** Cada chamada valida issuer, audience, scopes,
   grant, identidade e política; token de um recurso não funciona em outro.
5. **Confirmação humana vinculada.** Ações L3/L4 exigem aprovação contendo hash dos
   argumentos normalizados, recurso-alvo, identidade que aprovou, validade, contexto
   e chave de idempotência quando aplicável; qualquer mudança invalida a aprovação.
6. **Segredos fora do plano.** Somente referência a segredo cifrado; nunca token em
   claro em prompt, log, diff, artefato ou configuração. Barreira de `.env`/chaves
   de `AGENTS.md` estendida ao gateway.
7. **Auditoria e revogação.** Registro append-only de agente, patrocinador, conexão,
   ação, hash, resultado e origem; remoção de grant invalida cache imediatamente.
8. **Aceite da Fatia 1.** A implementação local aprovada separadamente passa a matriz
   X1–X12 de `docs/44` §5 como negações determinísticas sem efeito colateral, além dos
   gates do repositório. Integrações posteriores continuam exigindo frentes/aprovações próprias.

## Consequências

- A Fatia 1 cria somente o contrato e o motor local de decisão. Nenhum comando, flag,
  grant real, vault, provider, rede/egress ou efeito externo passa a existir por esta ADR.
- A aprovação humana e a trilha append-only desta fatia são estruturas locais em memória;
  autenticação da pessoa aprovadora, persistência da trilha e validação pelo destino real
  não são alegadas. `secret_ref` permanece opaco e não é resolvido.
- GUB-013 permanece parcial até integração CLI/vault; exatamente-uma-tentativa, retry
  automático e supervisor continuam valendo somente sobre o fake contratual; fase 2
  (P1–P10), Portão P8, GUB-008, GUB-012 e GUB-016 seguem com definições/aprovações próprias.
- `docs/44` ocupa o número 44; o documento de execução da fase 2, quando aprovado,
  deve usar `docs/45` ou superior (registrado em `docs/44` § cabeçalho).

## Registro da implementação da Fatia 1

- O único ponto de decisão é `AuthorizationGateway.authorize(input)`. Somente decisões
  positivas são cacheadas; revogação e expiração invalidam explicitamente o cache.
- `createHumanApproval` e `authorizationPayloadHash` usam JSON canônico e SHA-256. O hash
  da ação inclui requisição, payload, política, grant, recurso, aprovador, validade,
  contexto e idempotency key; L4 não aceita o modo de aprovação de L3.
- A redução interna de scopes, os bindings de identidade/destino, os pisos L3/L4, o
  bloqueio de ferramentas genéricas e de auto-elevação são aplicados antes de um allow.
- `test/authorization-gateway.test.ts` cobre X1–X12, caminhos positivos mínimos, cache,
  aprovação, ferramentas proibidas, segredos e imutabilidade da auditoria. Não há I/O,
  emissão de grant ou execução da ação autorizada.

## Alternativas consideradas

1. **Implementar o gateway junto com o desenho (código + grants reais):** rejeitada.
   Cruzaria o write set da Frente 37 (`src/cli.ts` travado pela Trilha A), exigiria
   aprovação L4 para ação exata ainda não concedida e misturaria decisão com efeito
   — violando a regra de frentes pequenas e a precedência de segurança.
2. **Desenhar vault (GUB-012) antes do gateway:** rejeitada. O handoff veda
   `connector list` como fatia segura e GUB-012 segue PENDENTE DE APROVAÇÃO HUMANA;
   a ordem correta é fixar a decisão de autorização antes do cofre que guardará grants.
3. **Requalificação em VM descartável em vez deste desenho:** rejeitada para esta
   frente. Exigiria arranjo novo com aprovação exata separada e operação de host
   local, sem destravar o backlog; a qualificação vigente (`docs/43` §15, arranjo
   do contêiner persistente) permanece o registro aplicável.

## Referências

- [Gateway de autorização (desenho GUB-013)](../44-authorization-gateway-design.md)
- [Segurança, autonomia e governança](../04-security-autonomy.md)
- [Modelo de autoridade e acesso MCP](../08-authority-and-mcp-access.md)
- [ADR-0002 — Workspaces e domínios de autoridade](ADR-0002-workspaces-and-authority-domains.md)
- [ADR-0004 — Runtime e fronteiras de credenciais](ADR-0004-runtime-and-credential-boundaries.md)
- [ADR-0006 — Office executivo e conectores de produtividade](ADR-0006-office-and-connectors.md)
