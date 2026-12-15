# 44 — Gateway de autorização (desenho GUB-013)

- **Estado:** Desenho (design). Não implementa nada, não cria grants, não lê segredos, não altera autoridade vigente.
- **Data:** 2026-12-15
- **Owners:** GUBERN Core
- **ADR:** [ADR-0035](adr/ADR-0035-authorization-gateway.md) (accepted somente como critérios de desenho)
- **Referências normativas:** [04 — Segurança, autonomia e governança](04-security-autonomy.md), [08 — Modelo de autoridade e acesso MCP](08-authority-and-mcp-access.md), [11 — Backlog](11-initial-backlog.md) (linha GUB-013), [25 — Gestão local](25-project-management.md)

> Conflito de numeração evitado: o handoff mencionava `docs/44` apenas como possibilidade
> não fixada para o documento de execução da fase 2 (P1–P10). Com este desenho, `docs/44`
> passa a ser o desenho do gateway GUB-013; o documento de execução da fase 2, quando e se
> aprovado, deve usar `docs/45` ou superior.

## 1. Objetivo e resultado observável

Fechar o desenho e a Definition of Ready da menor fatia do gateway de autorização local
(GUB-013): um ponto único de decisão de autorização, fail-closed, que separa os três
domínios não intercambiáveis (Tenant/empresa, Master do produto, GUBERN Owner) e exige
confirmação humana vinculada à ação para operações sensíveis — sem implementar OAuth,
MCP, vault, grants reais, provider worker (GUB-008), reconnect/resume (GUB-016) ou
qualquer efeito externo.

Resultado observável desta frente: `docs/44` + ADR-0035 revistos, ponteiros atualizados
e gates verdes. Nenhum comando novo, nenhuma flag nova, nenhum grant criado.

## 2. Fronteiras

### Dentro desta frente (só documentos)

- Formalizar o contrato de decisão do gateway a partir de `docs/08` §§ domínios,
  conexões MCP, Master pelo GUBERN, ações de alto risco e controles obrigatórios.
- Fixar o formato da confirmação humana vinculada (hash do payload normalizado,
  recurso-alvo, identidade que aprovou, validade, contexto e chave de idempotência).
- Fixar a matriz mínima de negação cruzada (seção 5) como critério de aceite da
  futura implementação — sem executar nenhum teste de integração real aqui.
- Fixar a Definition of Ready da fatia de implementação futura (seção 6).

### Fora (exige frente própria com aprovação explícita L4)

- Qualquer código em `src/`, `contracts/` ou `config/`; qualquer flag de CLI.
- OAuth/MCP/API reais, vault/cofre, emissão ou armazenamento de grants/tokens.
- Provider worker (GUB-008), reconnect/resume (GUB-016), promoção do `v2`,
  Portão P8, reconnect, daemon, rede/egress, billing.
- Execução da fase 2 (P1–P10) — continua PENDENTE DE APROVAÇÃO HUMANA.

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

## 5. Matriz mínima de negação cruzada (aceite da futura implementação)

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

A futura implementação deve cobrir X1–X12 com testes determinísticos; revisão por LLM,
quando houver, é adicional — nunca substitui os testes, como exige `docs/04`.

## 6. Definition of Ready da implementação futura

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

- Este desenho não autoriza implementação, provider, auth/egress, credenciais,
  grants, vault, promoção do v2, Portão P8, reconnect/resume, daemon ou fase 2.
- GUB-013 permanece parcial até a implementação da seção 6 ser entregue e auditada;
  exatamente-uma-tentativa, retry automático e supervisor continuam valendo somente
  sobre o fake contratual (fronteira honesta das Frentes 4–23).
- Nenhum worker real foi qualificado por este desenho; `docs/42`/`docs/43` seguem
  vigentes com a qualificação restrita ao arranjo do contêiner persistente.

## 8. Ponteiros e sequência

- Normativos: `docs/04` (níveis L0–L4, controles, invioláveis), `docs/08`
  (domínios, MCP, Master, alto risco, CEO/Office, grants, Mundo das Dunas).
- Decisão: ADR-0035. Backlog: `docs/11` linha GUB-013 (status inalterado por esta
  frente — atualização de ponteiros no rebase final). Estado: `docs/25`, `README.md`,
  `docs/34` (registro no rebase final, arquivos quentes da Trilha A).
- Sequência: somente com evidência futura da implementação X1–X12, as frentes
  dependentes (vault de grants reais, GUB-008 classe B, GUB-016) ganham definição
  própria — cada uma com aprovação L4 exata.
