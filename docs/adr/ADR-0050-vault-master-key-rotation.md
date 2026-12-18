# ADR-0050 — Rotação da chave mestra do cofre

- **Status:** Aceita
- **Data:** 2026-12-17
- **Aceite:** 2026-12-17, pelo operador (Camada 8, C8-00).
- **Contexto:** completa ADR-0046 (cofre cifrado em arquivo), que registra em Consequências:
  "Rotação da chave mestra (recifrar tudo) fica para uma fatia futura." Hoje o cofre tem uma
  única chave mestra de 32 bytes em arquivo separado apontado por `GUBERN_VAULT_KEY_FILE`
  (`src/file-secret-vault.ts`), o arquivo persiste como `{ version: 1, entries }` sem
  identificação de chave por entrada, e toda leitura usa a única chave carregada na abertura.
  Este ADR desenha — sem implementar — a rotação dessa chave (recifrar as entradas para uma
  chave nova), sem tocar autorização, grants ou qualquer efeito externo, explicitando onde o
  desenho para. Gate **GUB-012**: o cofre é módulo sob gate humano; nenhum código muda por
  este ADR.
- **Implementação:** decisão aceita pelo operador em 2026-12-17; **implementação adiada para sessão supervisionada futura** (recorte da Camada 8). O aceite é pré-condição registrada, e uma frente de
  implementação que exponha comando novo na
  CLI (p. ex. `gubern vault rotate`) exige ainda a aprovação própria da superfície do cofre
  (GUB-012). O comportamento vigente (ADR-0046) permanece integralmente em vigor até a
  implementação em sessão supervisionada futura.

## Contexto

O cofre de ADR-0046 guarda os `secret_ref` de GUB-012 e o segredo do webhook de rotinas
(docs/57 §10): valores cifrados com AES-256-GCM, IV aleatório de 12 bytes por entrada, AAD
amarrando `ref` + workspace + domínio, arquivo `<estado>/vault/secrets.json` 0600 gravado
atomicamente sob lock exclusivo, e chave mestra fora do projeto e do estado — o cofre recusa
abrir com chave em link simbólico, com acesso de grupo/outros, de outro usuário, com formato
errado ou dentro do projeto/estado. Entradas nunca são sobrescritas (`put` remove-e-recria via
`remove` + `put`, ambos auditados no ledger só com metadados), e chave errada ou entrada
adulterada resultam em `vault_unavailable` sem valor.

Limites honestos do estado atual, sem os quais este desenho não se justifica:

- **Há exatamente uma chave.** Rotacionar hoje significa, na prática, trocar o arquivo de
  chave do operador — e todas as entradas se tornam ilegíveis de uma vez, sem caminho de
  volta dentro do código. Não há recifra, não há período de transição, não há como testar a
  chave nova sem abandonar a antiga.
- **O arquivo não nomeia a chave de cada entrada.** Sem `key_id` por entrada, uma recifra
  interrompida no meio produziria um arquivo misto sem registro de qual chave decifra cada
  entrada — perda de segredos por crash, não recuperação.
- **Perder a chave continua sendo perder os segredos** (ADR-0046): rotação não é recuperação.
  Quem rotaciona precisa da chave antiga íntegra até o fim da recifra; quem a perdeu não tem
  o que rotacionar.
- **O arquivo antigo continua decifrável pela chave antiga** onde quer que cópias dele
  existam (backups do operador): rotacionar o arquivo vivo não apaga o passado, e este
  desenho não finge apagar.

## Decisão

### 1. Escopo — recifrar entradas para uma chave nova, nada mais muda

A rotação troca a chave mestra que cifra o **conteúdo** das entradas. Não muda: o formato do
valor cifrado (AES-256-GCM, IV de 12 bytes, AAD `ref` + workspace + domínio), a semântica de
`put`/`remove` (sem sobrescrita), os eventos de ledger existentes, as recusas de abertura de
ADR-0046 (a chave nova passa pelas mesmas), nem quem pode resolver o quê (escopo por
workspace/domínio intacto). Não é recuperação de chave perdida, não é migração entre
máquinas/estados (cada estado tem a sua chave e o seu arquivo; rotacionar um não rotaciona
os outros) e não introduz senha, KMS ou keyring — alternativas já rejeitadas em ADR-0046.

### 2. Identidade de chave — `key_id` público por entrada, arquivo `version: 2`

O arquivo do cofre ganha uma segunda versão, **somente** como registro de qual chave cifra
cada entrada:

```json
{
  "version": 2,
  "keys": {
    "<key_id>": { "status": "active | retired", "registered_at": "<instante>", "origin": "initial | rotation" }
  },
  "entries": {
    "<ref>": { "key_id": "<key_id>", "workspace_id": "...", "domain": "...", "created_at": "...", "created_by": "...", "iv": "...", "ciphertext": "...", "tag": "..." }
  }
}
```

- `key_id` é um identificador **público e não-secreto**, gerado aleatoriamente junto da
  criação de cada chave mestra (pelo procedimento que a gera fora do cofre) e registrado no
  arquivo na primeira rotação que a introduz. Nada no arquivo deriva da chave em si.
- A decifragem escolhe a chave **exclusivamente** pelo `key_id` da entrada. Entrada cujo
  `key_id` não está registrado, ou cuja chave o processo não carrega, falha fechada como
  `vault_unavailable` — nunca tenta a outra chave, nunca "acha" por tentativa.
- Entradas `version: 1` (sem `key_id`) são, por definição, da chave única vigente de
  ADR-0046; a primeira rotação as registra sob um `key_id` inicial antes de recifrar
  qualquer uma (§5). Abrir um arquivo `version: 2` com código que só conhece a `version: 1`
  já falha fechado hoje (versão desconhecida é recusada) — downgrade é recusa, não leitura
  parcial.

### 3. Protocolo ordenado — validar puro, travar, registrar a chave, recifrar, aposentar

1. **Pré-condições puras (sem efeito):** a chave nova é validada pelas recusas integrais de
   ADR-0046 (não-link, 0600, dono, 32 bytes em hex, fora do projeto e do estado); a chave
   antiga carregada decifra uma amostra? Não — decifragem de amostra não prova nada sobre o
   restante e custaria leitura desnecessária: a pré-condição verificável é que **toda**
   entrada referencia um `key_id` registrado ou o legado `version: 1`, e que o arquivo está
   íntegro o bastante para ser lido (mesma leitura validada de hoje). Qualquer falha aqui
   recusa antes de tocar o disco.
2. **Lock exclusivo do cofre durante toda a rotação** (o mesmo lock de `put`/`remove` de
   ADR-0046): durante a rotação, `resolve`/`put`/`remove` não executam — o cofre está
   indisponível por esse intervalo curto e **fala** isso (erro estável), nunca resolve com
   mistura de chaves nem enfileira escrita atrás da recifra.
3. **Registrar a chave nova** no arquivo `version: 2` (escrita atômica existente: temporário
   + `fsync` + rename + `fsync` de diretório), marcando-a `active` ao lado da(s) anterior(es).
   A partir daqui o arquivo é misto por desenho — e dizê-lo é o ponto do `key_id`.
4. **Recifrar entrada a entrada:** para cada entrada ainda sob a chave antiga, decifrar com a
   antiga, cifrar com a nova (IV novo, mesmo AAD), trocar `key_id` + `iv`/`ciphertext`/`tag` e
   regravar o arquivo **atomicamente a cada entrada**. O cofre é um recurso de console local
   com poucas entradas; uma entrada por escrita troca o custo quadrático ingênuo por
   simplicidade auditável — cada passo é durável e o progresso é o próprio arquivo (§4).
   Buffers de valor e de chave seguem o padrão atual (zerados ao fim de cada uso).
5. **Aposentar a chave antiga por último**, quando nenhuma entrada a referenciar: o registro
   passa a `retired` no mesmo arquivo, na mesma escrita atômica final. O código **nunca apaga
   nem move o arquivo da chave antiga** — ele vive fora do projeto por desenho (ADR-0046) e
   o seu descarte seguro é ato do operador, instruído pelo procedimento, não efeito do
   programa.
6. **Auditoria só com metadados**, no ledger: `vault.key_rotation_started` (key_ids
   envolvidos, contagem de entradas, ator, instante) antes da recifra e
   `vault.key_rotated` (key_id novo, contagem recifrada, ator, instante) só ao concluir o
   passo 5. Nenhum material de chave, nenhum valor, nenhum `iv`/`ciphertext` em evento algum —
   o mesmo limite dos eventos `vault.entry_stored`/`vault.entry_removed` de ADR-0046. Um
   crash no meio deixa o `started` sem o `rotated` correspondente, que é exatamente a
   assinatura de "rotação incompleta" para o diagnóstico (§4).

### 4. Recuperação determinística — por janela de crash, nunca por invenção

| Janela do crash | Estado em disco | Recuperação |
|---|---|---|
| Antes do passo 3 | Arquivo `version: 1` intacto, chave nova só no arquivo do operador | Nada a recuperar; repetir a rotação do zero. |
| Depois do passo 3, durante o passo 4 | `version: 2` misto; cada entrada nomeia sua chave | Reexecutar a rotação para o mesmo `key_id` novo: entradas já recifradas são puladas (o objetivo já está nelas), as restantes são recifradas. Idempotente por construção. |
| Depois do passo 5 (aposentadoria) | Todas as entradas sob a chave nova; antiga `retired` | Rotação concluída. Reexecutar recusa: nenhuma entrada referencia a chave aposentada. |
| Arquivo adulterado (key_id desconhecido, entrada apontando chave `retired` com texto cifrado), em qualquer janela | — | Fail-closed por entrada (`vault_unavailable`), sem recifrar com chave errada, sem "consertar" o `key_id` na leitura. A rotação recusa pré-condição (§3.1) em vez de avançar sobre arquivo que não entende. |

A chave antiga só pode ser descartada pelo operador **depois** do passo 5 durável; enquanto
houver entrada sob ela, o procedimento a declara necessária. Descartá-la antes disso é a
única perda irrecuperável deste desenho — e é do operador, com o `key_rotation_started` sem
`key_rotated` como evidência de que ela ainda era preciso.

### 5. Migração `version: 1 → 2` — na primeira rotação, nunca na abertura

Abrir o cofre `version: 1` continua exatamente como hoje. A conversão de formato acontece
**dentro** da primeira rotação (§3.3), que registra a chave vigente como `key_id` inicial
(`origin: "initial"`) ao mesmo tempo que introduz a nova. Não há escrita de migração em
abertura somente-leitura (`list`/`resolve` nunca reescrevem o arquivo para "modernizar" o
formato — quem só lê, só lê). Cofre vazio (`entries: {}`) rotaciona trivialmente: registra
as duas chaves, aposenta a antiga, conclui — o caso em que rotacionar é quase grátis é
documentado, não escondido.

### 6. Limites honestos — o que a rotação não faz

- **Não recupera chave perdida.** Sem a chave antiga íntegra, as entradas sob ela são
  irrecuperáveis (ADR-0046); a rotação §3.1 recusa antes de tocar o disco.
- **Não apaga cópias antigas.** Backups do `secrets.json` anterior seguem decifráveis pela
  chave antiga até o operador descartá-los; o desenho instrui o descarte e registra a
  aposentadoria, mas não alcança o que está fora do estado vivo.
- **Não protege contra quem já tem chave + arquivo.** Quem lê os dois lê tudo (ADR-0046);
  rotacionar reduz a janela de exposição de uma chave comprometida daqui para frente, não
  apaga exposição passada.
- **Não rotaciona outros estados nem outras máquinas.** Cada `<estado>/vault/` tem chave e
  arquivo próprios; o procedimento é por cofre, e repeti-lo em N estados é N rotações
  independentes.
- **Não endurece a taxonomia de erro do cofre.** O resíduo registrado de erro cru na leitura
  de JSON corrompido do cofre (gate GUB-012 próprio, fora desta fila) segue fora de escopo:
  a rotação lê o arquivo pela leitura validada existente e não o mistura com a recifra.

### 7. Rollout proposto (cada etapa, evidência própria)

- **Fase 0 (este ADR):** desenho. Nenhum código.
- **Fase 1 (após aprovação):** leitura `version: 2` + migração na rotação (§5) na API
  `FileSecretVault`, com suíte de testes locais (chaves temporárias fora do projeto,
  crash-in-window simulado por `key_id` misto, idempotência da reexecução). Sem comando de
  CLI novo, sem rede, sem credencial real.
- **Fase 2 (aprovação própria, GUB-012):** superfície operator-facing da rotação (comando,
  confirmação explícita do operador, instrução de descarte da chave antiga), provada sobre
  cofre temporário. Enquanto a Fase 2 não existir, rotacionar exige chamar a API — o que,
  para o console local, é aceitável e honesto; o desenho não finge um comando que não há.

### 8. Questões abertas para a aprovação humana

1. **Granularidade da recifra:** uma entrada por escrita atômica (§3.4) é a proposta pela
   simplicidade; cofres grandes podem querer lote com progresso — o `key_id` por entrada
   suporta os dois sem mudar o formato. Qual teto, se algum?
2. **Quem gera a chave nova e o seu `key_id`:** o operador gera o arquivo de chave fora do
   projeto (como hoje) e o procedimento só o consome, ou um comando futuro gera os dois e
   entrega o `key_id` para registro? A proposta (§3) assume a primeira; a segunda toca a
   superfície da Fase 2.
3. **Período de graça da chave aposentada:** manter a antiga registrada como `retired`
   indefinidamente (registro histórico) ou expurgá-la do arquivo após prazo? O registro é
   metadado público; mantê-lo não decifra nada, mas nomes têm valor de inventário.
4. **Evento por entrada vs. só resumo:** `started`/`rotated` (§3.6) bastam para diagnóstico;
   um evento por entrada recifrada daria trilha fina ao custo de volume. Algum consumidor
   real pede a trilha fina?

## Consequências

- Se aceito e implementado, trocar a chave mestra deixa de ser abandono dos segredos: o
  operador gera a chave nova fora do projeto, roda o procedimento (que recusa antes de
  tocar o disco se algo estiver errado, trava o cofre durante, recifra entrada a entrada
  sob escrita atômica e aposenta a antiga por último) e só então descarta a chave antiga.
- Um crash em qualquer ponto deixa estado nomeado e recuperável (§4): misto com dono por
  entrada, reexecução idempotente, e o par de eventos `started` sem `rotated` como
  assinatura auditável de incompletude. A perda irrecuperável exige o descarte prematuro
  da chave antiga pelo operador — fora do alcance do código e assim declarado.
- O formato `version: 2` é aditivo no que importa: valores, escopos, AAD e eventos
  existentes não mudam; o único campo novo é dizer qual chave cifra cada entrada. Código
  anterior recusa o arquivo novo fechado (§2) — upgrade é unidirecional e rotacionar exige
  operador presente, não é efeito colateral de uma abertura somente-leitura.
- Nada muda com o aceite: a implementação segue adiada para sessão supervisionada futura, e a única chave de ADR-0046 e a sua consequência ("perder a
  chave torna os segredos irrecuperáveis") seguem valendo integralmente.

## Alternativas consideradas

- **Recifrar tudo numa escrita única, sem `key_id`:** rejeitada. Um crash entre a decifragem
  e a gravação produziria arquivo misto sem registro de dono por entrada — a janela viraria
  perda, exatamente o que §2 existe para evitar.
- **Gerar a chave nova dentro do estado ou do projeto:** rejeitada. Viola a fronteira central
  de ADR-0046 (a chave nunca mora onde o texto cifrado mora); conveniência não compra essa
  regressão.
- **O código apagar o arquivo da chave antiga ao aposentar:** rejeitada. A chave vive fora do
  projeto por desenho e pode ter cópias que o operador escolhe guardar; apagar arquivo alheio
  em nome da higiene troca uma decisão do operador por um efeito irreversível do programa
  (§3.5).
- **Rotacionar sem lock, serializando por escrita atômica:** rejeitada. Um `put` concorrente
  gravaria entrada sob a chave em aposentadoria depois da varredura, e a aposentadoria a
  deixaria órfã de chave legível (§3.2). Indisponibilidade curta e declarada é o preço honesto.
- **Derivar a chave mestra de senha do operador (KDF):** rejeitada por escopo. Muda o modelo
  de ameaça de ADR-0046 inteiro (senha fraca vira o elo), exige UI de senha que o console
  local não tem, e não é o que "recifrar tudo" pede. Fica fora, sem prejuízo de um ADR próprio.

## Fora de escopo

- Qualquer código `src/` nesta frente e, até aprovação própria, o comando de CLI da Fase 2 —
  cofre e sua superfície são gate GUB-012.
- Recuperação de chave perdida, migração entre estados/máquinas e sincronização de chaves
  entre instalações (§6).
- Endurecimento da taxonomia de erro do cofre (resíduo registrado sob gate próprio) e
  qualquer mudança em grants reais (`connector-grants`, GUB-012) ou na integração
  CLI/vault (GUB-013): a rotação é do cofre de segredos, não dos grants que o referenciam.
- KMS, keyring do sistema e `systemd-creds` — alternativas já rejeitadas em ADR-0046.

## Documentos afetados

- `docs/adr/ADR-0046-encrypted-file-vault.md`: ponteiro para este ADR na consequência da
  rotação (a decisão de ADR-0046 não muda).
- `src/file-secret-vault.ts`: nenhuma mudança neste aceite; a Fase 1 (§7) é a implementação
  futura, em sessão supervisionada, sob o gate GUB-012.
- `docs/adr/README.md` e `scripts/validate-blueprint.sh`: índice e lista de arquivos
  esperados deste ADR, nesta frente.
