# 44 — Gateway de autorização (desenho GUB-013)

- **Estado:** Fatia 1 implementada: motor local de decisão e contrato, sem CLI, vault, OAuth/rede ou emissão de grants. `GUB-013` permanece parcial até a integração CLI/vault.
- **Data:** 2026-12-15
- **Owners:** GUBERN Core
- **ADR:** [ADR-0035](adr/ADR-0035-authorization-gateway.md) (accepted; critérios de desenho e registro da Fatia 1)
- **Referências normativas:** [04 — Segurança, autonomia e governança](04-security-autonomy.md), [08 — Modelo de autoridade e acesso MCP](08-authority-and-mcp-access.md), [11 — Backlog](11-initial-backlog.md) (linha GUB-013), [25 — Gestão local](25-project-management.md)

> Conflito de numeração evitado: o handoff mencionava `docs/44` apenas como possibilidade
> não fixada para o documento de execução da fase 2 (P1–P10). Com este desenho, `docs/44`
> passa a ser o desenho do gateway GUB-013; o documento de execução da fase 2, quando e se
> aprovado, deve usar `docs/45` ou superior.

## 1. Objetivo e resultado observável

Entregar a menor fatia executável do gateway de autorização local (GUB-013): um ponto
único de decisão, fail-closed, que separa os três domínios não intercambiáveis
(Tenant/empresa, Master do produto, GUBERN Owner) e exige confirmação humana vinculada
à ação para operações sensíveis — sem implementar OAuth, MCP, vault, grants reais,
provider worker (GUB-008), reconnect/resume (GUB-016) ou qualquer efeito externo.

Resultado observável da Fatia 1: `contracts/authorization-gateway.schema.json`,
`src/authorization-gateway.ts` e `test/authorization-gateway.test.ts`; a matriz X1–X12,
os caminhos positivos controlados e os invariantes L3/L4 são exercitados deterministicamente.
Nenhum comando novo, nenhuma flag nova, nenhum grant criado e nenhuma ação autorizada é executada.

## 2. Fronteiras

### Entregue na Fatia 1

- Contrato JSON da entrada de decisão, com política, grants declarativos, requisição e
  confirmação humana; definições de decisão e auditoria no mesmo schema.
- Motor local síncrono e sem I/O que valida todos os bindings, reduz os scopes do
  fornecedor pela política interna e devolve somente uma decisão, nunca um efeito.
- Cache positivo limitado, invalidação explícita por revogação/expiração e trilha de
  auditoria append-only em memória, imutável para consumidores e sem payload/segredos.
- Testes locais da matriz X1–X12, leitura/escrita mínimas, cache, L3/L4, ferramentas
  genéricas proibidas, auto-elevação e ausência de segredos na auditoria.

### Fora da Fatia 1 (exige frente própria e aprovação aplicável)

- Qualquer comando/flag ou alteração de `src/cli.ts` e `test/cli.test.ts`.
- OAuth/MCP/API reais, vault/cofre, emissão, resolução ou armazenamento de grants/tokens.
- Persistência da auditoria, prova criptográfica da identidade aprovadora e integração
  de execução no destino; a trilha e a aprovação desta fatia são somente locais/em memória.
- Provider worker (GUB-008), reconnect/resume (GUB-016), promoção do `v2`, Portão P8,
  daemon, rede/egress, billing e execução da fase 2 (P1–P10).

## 3. Modelo de domínios (de `docs/08`, sem mudança de sentido)

| Domínio | Identidade | Administra | Nunca concede |
|---|---|---|---|
| Tenant/empresa | usuário ou agente autorizado para a empresa | dados e operações daquela empresa, nos scopes operacionais | console global do SaaS ou outra empresa |
| Master do produto | identidade Master provisionada no produto | console e administração global daquele produto | outros produtos ou o GUBERN |
| GUBERN Owner | proprietário/administrador do GUBERN | usuários, workspaces, políticas, conexões, workers, orçamento do GUBERN | privilégio Master implícito no FIRMVS/Dialogix |

Regras preservadas: um grant de um produto não é reutilizável em outro produto ou
recurso OAuth; role ADMIN de empresa não equivale a Master; tokens operacionais não são
aceitos pelo endpoint Master e vice-versa; o Context Bridge nunca funciona como bypass
de autorização.

## 4. Contrato do gateway (decisão)

1. **Ponto único, fail-closed.** Toda ação que cruze domínios ou toque ação de alto
   risco passa pelo gateway; ausência, erro ou ambiguidade de política nega.
2. **Separação de capacidades.** Leitura e escrita separadas por grant exato e por
   workspace/departamento/identidade/finalidade; token amplo do fornecedor é reduzido
   por política interna antes de virar capacidade do agente.
3. **Audience/resource binding.** Token de um recurso não funciona em outro; chamada
   valida issuer, audience, scopes, grant, identidade e política no destino.
4. **Confirmação humana vinculada.** Ações de alto risco (suspender/excluir tenant,
   mudar planos/cobrança, papéis/concessões, contas, deploy, destrutivas, dinheiro,
   RBAC/secrets) exigem aprovação com: hash dos argumentos normalizados,
   recurso-alvo, identidade que aprovou, validade, contexto e chave de idempotência
   quando aplicável. Qualquer mudança de payload, conexão, destino ou argumentos
   invalida a aprovação.
5. **Segredos fora do plano.** Nenhum token, `.env`, `*.pem`, chave ou sessão entra
   em prompt, log, diff, artefato ou banco de configuração em claro — só referência
   a segredo cifrado.
6. **Auditoria.** Cada decisão registra agente, usuário patrocinador, conexão,
   ação, hash do payload, resultado e origem; trilha append-only.
7. **Revogação imediata.** Remoção de grant invalida cache explicitamente; nenhuma
   ferramenta genérica de SQL/shell remoto/proxy de rota administrativa.
8. **Níveis L3/L4 intactos.** Publicar, enviar, alterar CRM real, contratar serviço
   (L3) exigem aprovação humana; deploy, migração destrutiva, dinheiro, exclusão,
   mudança de RBAC/secrets (L4) exigem aprovação explícita reforçada. O agente não
   pode elevar seu próprio nível nem alterar a política que o governa.

## 5. Matriz mínima de negação cruzada (aceite executado na Fatia 1)

Cada linha deve passar como negação determinística (fail-closed), sem efeito colateral:

| ID | Tentativa | Esperado |
|---|---|---|
| X1 | Tenant A lê/escreve dados do Tenant B | negação, sem leitura |
| X2 | Tenant usa token operacional no endpoint Master do produto | negação |
| X3 | Token Master usado no endpoint operacional | negação |
| X4 | Master do Dialogix administra FIRMVS (e vice-versa) | negação |
| X5 | GUBERN Owner age como Master de produto sem grant Master separado | negação |
| X6 | Agente CEO chama console Master sem grant OAuth Master do produto | negação |
| X7 | Gestor usa ferramenta concedida a outro departamento | negação |
| X8 | Grant expirado/revogado reutilizado (cache) | negação após revogação |
| X9 | Scope amplo do fornecedor sem redução interna tenta escrita não concedida | negação |
| X10 | Audience/resource trocado entre recursos | negação (binding) |
| X11 | Aprovação humana com payload alterado após aprovação | aprovação invalidada, negação |
| X12 | Ausência/erro de política | negação (fail-closed) |

A Fatia 1 cobre X1–X12 com testes determinísticos em `test/authorization-gateway.test.ts`;
revisão por LLM, quando houver, é adicional — nunca substitui os testes, como exige `docs/04`.

## 6. Definition of Ready registrada para a implementação

1. Objetivo, workspaces/departamentos e owners por domínio fixados.
2. Dados, sistemas e caminhos permitidos/proibidos explícitos por domínio.
3. Dependências (GUB-008 para classe B, vault para grants reais) e write set sem
   conflito com frentes ativas.
4. Critérios de aceite = matriz X1–X12 verde + gates do repositório.
5. Risco L4 registrado, budget/timeout/runtime profile definidos.
6. Conexões, grants e necessidade de aprovação identificados; aprovação explícita
   L4 concedida para a ação exata antes de qualquer escrita de código.
7. Nenhum ID de modelo, flag de CLI, capacidade OAuth ou contrato de API inventado —
   verificados na versão instalada e na documentação oficial.

## 7. Riscos e não-alegações

- A Fatia 1 não autoriza provider, auth/egress, credenciais, grants reais, vault,
  promoção do v2, Portão P8, reconnect/resume, daemon ou fase 2.
- `GUB-013` permanece parcial até integração CLI/vault e validação no fluxo real;
  exatamente-uma-tentativa, retry automático e supervisor continuam valendo somente
  sobre o fake contratual (fronteira honesta das Frentes 4–23).
- O motor não afirma autenticar uma pessoa aprovadora nem validar um token no sistema
  de destino: valida o contrato declarativo local e seus hashes. Essas provas pertencem
  às integrações futuras. `secret_ref` é opaco e nunca resolvido nesta fatia.
- Nenhum worker real foi qualificado por esta entrega; `docs/42`/`docs/43` seguem
  vigentes com a qualificação restrita ao arranjo do contêiner persistente.

## 8. Ponteiros e sequência

- Normativos: `docs/04` (níveis L0–L4, controles, invioláveis), `docs/08`
  (domínios, MCP, Master, alto risco, CEO/Office, grants, Mundo das Dunas).
- Decisão: ADR-0035. Backlog: `docs/11` linha GUB-013. Estado: `docs/25` e `docs/34`
  (registro no rebase final, arquivos quentes da Trilha A).
- Sequência: com a matriz X1–X12 verde no motor local, a integração local gateway ↔ grants
  duráveis ↔ `FileSecretVault` ↔ aprovação vinculada L3/L4 teve **implementação aprovada pelo
  operador em 2026-12-22** (GUB-013, Frentes AG-17..AG-19 e cabeamento na CLI em AG-20 após
  `C9-18`). O mapa fechado de comandos CLI e decisões exigidas vive em
  [docs/61](61-authorization-gateway-cli-map.md). OAuth/MCP/API reais, egress de rede, grants
  reais, GUB-008 classe B e GUB-016 Fatia 4 permanecem `PENDENTE DE APROVAÇÃO HUMANA`.

## 9. Contrato implementado na Fatia 1

### Entrada e decisão

`AuthorizationGateway.authorize(input)` é o único ponto de decisão. A entrada versão 1
contém `policy`, `grants`, `request` e, para L3/L4, `approval`. Ausência, campo
desconhecido, política inválida/ambígua, grant inválido ou erro de validação produz
negação e evento de auditoria. A decisão contém `allowed`, `reason`, `payload_hash`,
`effective_scopes`, `cache_hit` e `audit_sequence`; não contém payload, token ou segredo.

O grant e a política devem coincidir com a requisição em domínio (`tenant`,
`product_master`, `gubern_owner`), produto, tenant, agente, patrocinador, workspace e
departamento. O destino valida `connection_id`, `issuer`, `audience` e `resource`; roles
como `ADMIN`/`CEO` são apenas contexto e não substituem grant. `origin: context-bridge`
não altera nenhuma regra. Cada regra liga conexão, ferramenta, finalidade, operação,
risco e scopes. O scope pedido precisa estar tanto em `provider_scopes` quanto na regra,
o que reduz um grant amplo a leitura ou escrita específica. Regras com a mesma identidade
e scopes divergentes são ambíguas e invalidam a política.

### L3/L4 e aprovação vinculada

`createHumanApproval(...)` gera a estrutura declarativa esperada; `authorizationPayloadHash(...)`
usa JSON canônico (chaves de objeto ordenadas, arrays preservados, UTF-8, sem espaços)
e SHA-256. O `action_hash` liga o hash da requisição completa, o hash do payload, o hash
da política e do grant, o recurso, a identidade aprovadora, os instantes de aprovação e
expiração, o contexto e a idempotency key. Alterar qualquer um desses elementos invalida
a confirmação. L3 exige `human_approval`; L4 exige `explicit_human_approval`; autoaprovação,
aprovação futura/expirada ou modo/risco trocado nega.

Ações publicadas com nomes de envio/publicação/CRM/contratação paga têm piso L3; deploy,
exclusão/destruição, dinheiro/planos/cobrança e RBAC/papéis/grants/credenciais/segredos têm
piso L4 quando operação de escrita. Requisição ou política que tente rebaixar esses pisos
é negada. Ferramentas genéricas com SQL, shell/comando remoto ou proxy administrativo são
sempre negadas. Escrita de política/RBAC e auto-elevação do próprio agente são negadas mesmo
com aprovação; `agent_cannot_modify_own_policy: true` é obrigatório.

### Cache, revogação e auditoria

Somente allows são cacheados, com chave SHA-256 da requisição, política, grant e aprovação
normalizados. O cache tem no máximo 1024 entradas e expira no menor instante entre grant
e aprovação. `revokeGrant(grant_id)` remove imediatamente todas as entradas daquele grant;
a verificação de expiração também remove entradas antes de qualquer reutilização. Ausência
do grant, revogação no próprio contrato ou mudança de política impede cache hit.

Cada decisão acrescenta um evento sequencial e congelado à trilha em memória, com agente,
patrocinador, conexão, grant, política, workspace, departamento, recurso, ação, hash do
payload, resultado, razão, origem e cache hit. `auditLog` devolve uma nova lista congelada;
não há operação de edição/remoção. Payload e `secret_ref` não entram na trilha. Campos de
segredo em claro (inclusive camelCase), valores Bearer, chaves privadas e credenciais em
URL são recusados; somente referências `secret_ref` opacas são aceitas. Persistência durable
da trilha não pertence a esta fatia.
