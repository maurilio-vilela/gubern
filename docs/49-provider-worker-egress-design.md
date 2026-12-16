# 49 — Worker de provider (classe B): definição e política de egress local (GUB-008 Fatia 1)

- **Estado:** Fatia 1 entregue: definição dos pré-requisitos da classe B e avaliador local
  determinístico de egress. Nenhum provider foi escolhido, instalado, autenticado ou chamado;
  o sandbox continua sem rede. **A classe B continua bloqueada** (`docs/42` §5.2) até as
  condições da seção 5 serem cumpridas e aprovadas.
- **ADR:** [ADR-0038](adr/ADR-0038-provider-worker-egress-policy.md)
- **Depende de:** [docs/22](22-runtime-adapter-protocol.md) (sandbox sem rede, egress mediado),
  [docs/42](42-real-worker-audit-proof.md) §5.2, [ADR-0004](adr/ADR-0004-runtime-and-credential-boundaries.md),
  [docs/44](44-authorization-gateway-design.md) e [docs/48](48-connector-grants-design.md).

## 1. Problema

Um worker de provider precisa falar com uma API remota, mas o sandbox do runner isola a rede
e não pode ser aberto de forma irrestrita. O caminho previsto é um proxy de egress mediado
pelo Connector Manager: o worker só alcança destinos declarados, com grant ativo, e nunca vê
a credencial. Faltava a regra de decisão desse proxy e a definição do que libera a classe B.

## 2. Entregue na Fatia 1

`contracts/egress-policy.schema.json`, `src/egress-policy.ts` e `test/egress-policy.test.ts`:
`EgressPolicyEvaluator.evaluate(input)` decide um único salto e nunca lança.
`isAllowedEgressHost` expõe a regra de host.

Fora da Fatia 1: o proxy em si (socket, TLS, DNS, pinning de IP resolvido), injeção da
credencial a partir de `secret_ref` (depende do vault, GUB-012), abertura de rede no
sandbox, escolha/instalação/autenticação de provider, billing/custo, persistência da
auditoria, CLI, e qualquer host externo.

## 3. Regras do avaliador (default deny)

| Regra | Comportamento |
|---|---|
| Forma | Campos exatos em entrada, política, destino e requisição; política com `default_action: deny`; `destination_id` único; máx. 64 destinos. Desvio → `invalid_input`/`policy_invalid`. |
| Vínculo | `workspace_id` e `profile_id` da requisição iguais aos da política; destino precisa estar declarado → `workspace_mismatch`, `profile_mismatch`, `destination_not_allowed`. |
| URL bruta | Controles, espaço, `\`, `%2e`/`%2f`/`%5c`/`%00` e segmentos `.`/`..` são recusados **antes** do parser (que normalizaria a travessia) → `url_invalid`. |
| Esquema | Só `https:` → `scheme_denied`. |
| Credencial na URL | `user:pass@` ou qualquer `@` na autoridade → `credentials_in_url_denied`. |
| Host | Nome DNS público exato, ASCII minúsculo, ≥ 2 rótulos, TLD não numérico; sem curinga, IP literal (incl. formas decimais normalizadas, IPv6), IDN (`xn--`), ponto final, `localhost`, metadata ou sufixos internos → `host_denied`. Host diferente do declarado → `host_mismatch`. |
| Porta | Só 443 (política e URL) → `port_mismatch`. |
| Caminho | Prefixo por fronteira de segmento (`/v1/messages` não casa `/v1/messagesX`); fragmento proibido → `path_denied`. |
| Query | Proibida salvo `allow_query: true` → `query_denied` (evita exfiltração por query). |
| Método | Allowlist por destino entre `GET`, `HEAD`, `POST`, `PUT`, `PATCH`, `DELETE`, case-sensitive → `method_denied`. |
| Cabeçalhos | Só nomes em minúsculas; `authorization`, `proxy-authorization`, `cookie`, `x-api-key`, `host`, `forwarded`/`x-forwarded-*` etc. → `header_denied`. A credencial é injetada pelo proxy, nunca pelo worker. |
| Corpo | ≤ `max_body_bytes` (teto 8 MiB); `GET`/`HEAD` sem corpo → `body_too_large`. |
| Grant | Exatamente um grant com o `grant_id`; mesma conexão do destino e mesmo workspace; `active`, dentro da janela → `grant_missing`, `grant_mismatch`, `grant_revoked`, `grant_not_yet_valid`, `grant_expired`. Revogação no `ConnectorGrantStore` corta o egress na decisão seguinte. |
| Redirect | Cada salto é uma nova avaliação; o proxy não segue redirect sem reavaliar. |
| Auditoria | Append-only e congelada: requisição, sessão, workspace, perfil, política, destino, grant, método, host, resultado e motivo. Nunca caminho, query, cabeçalhos, corpo ou `secret_ref`. |

## 4. Contrato do futuro proxy (não implementado)

1. Recebe do worker apenas destino, método, URL, nomes de cabeçalho e tamanho do corpo;
   chama `evaluate` antes de abrir qualquer conexão.
2. Resolve DNS só após allow e recusa IP privado, loopback, link-local ou metadata no endereço
   resolvido (defesa contra DNS rebinding); conecta ao IP validado.
3. Injeta a credencial resolvida do vault pelo `secret_ref` do grant; nunca a devolve ao
   worker nem a registra.
4. Reavalia a cada redirect; limita resposta e tempo; registra a decisão na auditoria persistida.

## 5. Definição da classe B — condições para desbloquear (todas obrigatórias)

1. **Provider escolhido pelo operador** com nome, produto e conta exatos.
2. **Spike de compatibilidade sobre a versão instalada** e a documentação oficial corrente:
   interface (CLI/SDK/API), modelos, flags e capacidades de autenticação verificadas por
   comando efetivamente executado; nada inventado (AGENTS.md, ADR-0004).
3. **Autenticação suportada pelo provider**, como credencial de serviço por `secret_ref` em
   vault cifrado; nunca cópia de cookies, sessões ou tokens de CLI de consumidor, nem
   assinatura de consumidor usada como pool/proxy.
4. **Egress mediado**: proxy da seção 4 implementado e testado com este avaliador; política
   com os hosts/caminhos/métodos exatos do provider, aprovada pelo operador (L4).
5. **Custo**: teto por tarefa e verificação independente do custo reportado pelo worker
   (hoje inexistente, `docs/22`); sem interceptar ou contornar o billing do provider.
6. **Auditoria**: checklist de `docs/42` §6 preenchido com evidência real da execução.

Para o perfil de assinatura do dono (ADR-0039), `docs/51` §9 reinterpreta os itens 3–5: login
oficial do dono sem custódia da credencial, egress por host (CONNECT ou firewall por UID) e
quota/execuções no lugar de custo monetário.

Enquanto qualquer item faltar, nenhum worker de classe B pode ser qualificado, usado na fase
2 ou apresentado como auditado.

## 6. Próximas fatias (não autorizadas)

- Spike do provider escolhido (somente leitura de versão/documentação, sem credencial).
- Proxy local de egress com pinning de IP e injeção de credencial a partir do vault.
- Persistência da auditoria de egress no Event Ledger.

## Nota de implementação (GUB-008 Fatia 6)

O proxy mediado da ADR-0038 §1 existe para o modo CONNECT: `src/egress-proxy.ts` (decisão pelo
avaliador, recusa de resolução para endereço não público, conexão ao endereço verificado) e
`scripts/egress-proxy.mjs`. O modo HTTP por salto com injeção de credencial do vault continua
fora de escopo (depende da GUB-012 com vault).
