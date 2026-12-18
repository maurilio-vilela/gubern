# ADR-0046 — Cofre cifrado em arquivo com chave mestra fora do projeto

- **Status:** Aceita
- **Data:** 2026-12-17
- **Contexto:** realiza o vault cifrado de ADR-0004 para os `secret_ref` de GUB-012 (docs/52) e do
  webhook de rotinas (docs/57 §10). Implementação em `src/file-secret-vault.ts`.

## Contexto

`SecretVault` tinha só `UnavailableSecretVault`, que recusa tudo, e `InMemorySecretVault`, que serve
apenas para testes. Sem um cofre real, o endpoint do webhook não conseguia verificar assinaturas. O
backend precisa funcionar igual na máquina local e no VPS e não deve trazer dependência nova.

## Decisão

- Valores cifrados com AES-256-GCM (`node:crypto`), IV aleatório de 12 bytes por entrada. O AAD
  amarra o texto cifrado a `ref`, workspace e domínio: mover ou copiar entradas faz a decifragem falhar.
- Arquivo do cofre em `<estado>/vault/secrets.json`, 0600, gravado de forma atômica sob lock exclusivo
  (lock de processo morto comprovado é substituído). Nenhum valor fica em claro.
- Chave mestra de 32 bytes em hex num arquivo separado, apontado por `GUBERN_VAULT_KEY_FILE`. O cofre
  recusa abrir se a chave for link simbólico, tiver acesso de grupo ou outros, não pertencer ao
  usuário, tiver formato errado ou estiver dentro do projeto ou do estado.
- O valor só sai num `SecretLease` (redigido, zerado no `dispose`). Chave errada ou entrada adulterada
  resultam em `vault_unavailable`, sem valor.
- Entradas não são sobrescritas: trocar um segredo é remover e criar de novo, e as duas coisas ficam
  no ledger como `vault.entry_stored` / `vault.entry_removed`, só com metadados.
- A CLI não aceita valor de segredo por argumento. `gubern vault generate` cria um valor aleatório e o
  mostra uma única vez.

## Alternativas rejeitadas

- **systemd-creds:** prende o cofre ao systemd e à versão instalada em cada host.
- **Keyring do desktop (libsecret):** indisponível em servidores sem sessão gráfica.
- **Ferramenta externa (age, gpg):** dependência nova e chamadas de processo para cada resolução.

## Consequências

- Perder a chave mestra torna os segredos irrecuperáveis. O dono precisa guardar cópia fora da máquina.
- Quem tem a chave e o arquivo do cofre lê todos os segredos daquele estado. A proteção é a de um
  arquivo 0600 do usuário: adequada ao console local de um dono, não a multiusuário na mesma conta.
- Rotação da chave mestra (recifrar tudo): Fases 1 e 2 (biblioteca `version: 2`, protocolo ordenado, recuperação por janela de crash e comando CLI `gubern vault rotate` com confirmação explícita e `--output json`) implementadas pelo ADR-0050 com aprovação do operador em 2026-12-17 (gate GUB-012).
