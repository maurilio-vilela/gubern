# ADR-0032 — Critérios de auditoria de worker real e prova da fase 2 (desenho)

- **Status:** Accepted (somente como critérios de desenho para a auditoria posterior de `docs/39` §9)
- **Date:** 2026-12-15
- **Owners:** GUBERN Core
- **Implementation:** Desenho fechado na Frente 16. **Esta decisão não autoriza, por si, a execução da fase 2, nenhuma implementação de provider/GUB-008, nenhum uso de autenticação/egress/credenciais, nenhuma promoção do protocolo v2 e nenhuma mudança de autoridade.** Escopo, critérios e Definition of Ready estão em [Auditoria de worker real e prova da fase 2](../42-real-worker-audit-proof.md). A ADR-0029/`docs/39`, a ADR-0030/`docs/40` e a ADR-0031/`docs/41` permanecem integralmente vigentes e intocadas.

## Contexto

As ADR-0027–0031 implementaram, sobre o worker fake contratual local, toda a
espinha de GUB-005 que existe hoje: recuperação durable de dispatch, nova
tentativa explícita singular, identidade durable de efeitos do worker
(protocolo v2, sessão v4, journal cooperativo, reconciliação fail-closed),
retry automático opt-in com orçamento/backoff derivados e supervisor local
observador-disparador do vencimento. Todas elas registraram o mesmo limite:
a **prova por worker real auditado** (`docs/39` seção 9) é condição para
qualquer alegação sobre workers efetivos e para habilitar a política
automática em perfis reais — e nada disso foi definido ou provado.

O gap operacional é concreto: nenhum documento versionado diz o que torna um
worker “real auditado” (identidade, procedência, versão, digest, auditoria,
re-auditoria), que evidências a fase 2 deve produzir, que pré-requisitos de
host ela exige e que limite distingue o worker fake contratual de um worker
local auditado (classe A) e de um worker de provider (classe B, GUB-008).
Sem essa definição, cada frente seguinte reinventaria os critérios — ou pior,
uma alegação de “worker real auditado” poderia nascer sem base verificável.
Este documento fecha esse gap como desenho; não qualifica nenhum worker e
não executa nenhuma prova.

## Decisão

Adotar, como critérios de desenho para a auditoria posterior exigida por
`docs/39` seção 9, a definição operacional de worker real auditado, os
critérios por classe, o checklist contra o contrato v2, a política do probe
verde, o modelo de evidência, a matriz de cenários P1–P10 e a Definition of
Ready da fase 2 desenhados em `docs/42`. Em síntese:

1. **Worker real auditado é identidade verificável, não reputação.** A
   qualificação exige identidade, procedência, versão exata conferida com a
   documentação oficial (sem IDs de modelo, flags ou capacidades
   inventados), digest SHA-256 do binário (ou commit de origem + digest do
   artefato, se compilado), caminho/método de instalação, auditor
   responsável, evidência registrada, escopo/limites da revisão e gatilhos
   de re-auditoria: mudança de versão ou digest invalida a qualificação.
2. **Duas classes com fronteiras explícitas.** Classe A (worker local
   auditado) deve demonstrar operação comprovadamente sem rede e sem
   credenciais/segredos de host (dependências verificadas, ambiente
   herdado eliminado) dentro dos limites de sandbox da ADR-0010/ADR-0011/
   `docs/21`. Classe B (worker de provider) tem seus pré-requisitos
   possuídos pela futura frente de definição da GUB-008 — spike de
   compatibilidade sobre a versão instalada e documentação oficial,
   somente autenticação suportada pelo provider (nunca contornar
   autenticação ou billing) e egress mediado. **Enquanto a GUB-008 não
   estiver definida e aprovada, a classe B não pode ser qualificada nem
   usada na fase 2.**
3. **Checklist contra o contrato v2 sem afrouxamento.** O worker real é
   verificado cenário por cenário contra os requisitos vigentes da
   ADR-0029: `effect_scope` estável, `effect_key` por operação validada
   fail-closed, journal metadata-only registrado **antes** do efeito com
   desfecho depois (sem desfecho = `unknown`), reconciliação obrigatória
   no início de toda tentativa não-inicial (`completed` nunca re-executado;
   `failed` re-executado uma vez sob a mesma chave; `unknown` bloqueado
   sem confirmações humanas), frames inválidos fail-closed e auditoria
   `runtime:v4:*` com `effect_attestation` como declaração auditável de
   frames validados — nunca garantia do GUBERN sobre o mundo externo.
4. **Probe verde é pré-requisito, não decoro.** Executar a prova real
   requer probe `bwrap`+`prlimit`+user namespaces disponível no host-alvo
   (`probeSandboxTools`/`gubern runner doctor`). Probe indisponível é skip
   honesto registrado com o motivo técnico — nunca alegação de suporte de
   sandbox. E12/S12 (worker fake atrás do sandbox real) não são prova por
   worker real; este ambiente de desenvolvimento segue com o probe
   indisponível e registrado, e nenhuma alegação de sandbox é feita aqui.
5. **Evidência é observação independente, não saída da CLI.** A fase 2
   conta sessões, spawns, efeitos (por `effect_key`) e eventos por
   instrumentação do worker/host e arquivos de fixture fora dos relatórios
   da CLI; o journal do worker é cooperação contratual exigida, mas o
   GUBERN não o lê como prova e não consulta sistemas externos.
6. **Matriz P1–P10 rastreada às coberturas fake.** Cada cenário da prova
   real é rastreado às matrizes E1–E12, A1–A12 e S1–S12 e fixa a evidência
   nova exigida e o limite honesto — incluindo o portão explícito P8:
   habilitar retry automático num perfil real é decisão e portão próprios,
   nunca consequência automática do verde desta prova.
7. **Definition of Ready da fase 2 fechada.** Entrada exige worker+classe
   escolhidos pela frente de qualificação (Frente 17), GUB-008 definida e
   aprovada antes de qualquer caminho de classe B, host com probe verde e
   plano de instrumentação definido; runtime/budget/timeout são fixados
   com o worker concreto. A execução só pode tocar harness/testes/fixtures,
   eventual mudança mínima de `src/` com gap de injeção/observação
   demonstrado, exemplos seguros de configuração e documentos — nunca Task
   Envelope, scheduler, perfis de sandbox ou autoridade sem ADR própria.

Nada nesta decisão altera wire v2, sessão v4, orçamento/backoff/portão da
ADR-0030, supervisor da ADR-0031, Task Envelope, scheduler, sandbox,
grants, credenciais ou autoridade. GUB-005 permanece parcial; a prova por
worker real continua pendente.

## Consequências

- A próxima frente tem um alvo objetivo: qualificar **um** worker concreto
  e **um** host com probe verde, preenchendo o checklist de `docs/42` com
  evidência real, de modo que a fase 2 se torne executável sem redefinir
  critérios.
- A expressão “worker real auditado” deixa de ser vaga: com `docs/42`, é
  auditável-se **quando** uma alegação dessas é válida — e qualquer registro
  de qualificação de classe B anterior à aprovação da GUB-008 é inválido
  por definição.
- O custo é burocrático por design: identidade, digest, auditor e
  re-auditoria precisam ser registrados e re-verificados a cada execução
  (P10). Isso é deliberado — a alternativa barata é a alegação sem base que
  este desenho existe para impedir.
- Nenhuma garantia de efeitos aumenta com esta decisão: o exactly-once
  continua valendo somente para o worker fake contratual até que a fase 2
  seja executada e observada com evidência independente.
- Riscos residuais registrados: termo antes indefinido, agora definido como
  critérios — mas nenhum worker/host concreto está qualificado; o probe
  deste host de desenvolvimento segue documentado como indisponível; a
  classe B permanece bloqueada até a GUB-008.

## Alternativas consideradas

1. **Apenas uma seção adicional em `docs/39` (§9):** rejeitada. `docs/39`
   já é o contrato do protocolo v2; acumular nele os critérios de
   auditoria, a matriz da fase 2 e a Definition of Ready alongaria o
   contrato e misturaria o “o que o worker deve implementar” com “como
   provar que um worker concreto o implementa”. Documento próprio
   (`docs/42`) + ADR própria seguem o padrão das Frentes 10/13 e 13/13;
   `docs/39` §9 recebe apenas um ponteiro.
2. **Definir critérios somente para a classe A (worker local):**
   rejeitada. A condição de `docs/39` §9 fala de worker real em geral, e
   o provider worker é caminho conhecido (GUB-008). Deixar a classe B sem
   definição recrearia o mesmo gap logo na frente seguinte. A decisão
   aqui delimita a classe B como bloqueada até a GUB-008 — que é
   diferente de ignorá-la.
3. **Definir somente a classe B (provider), postergando a classe A:**
   rejeitada. A classe B está bloqueada pela GUB-008, que não tem
   definição aprovada; desenhar só ela produziria critérios não
   executáveis agora, enquanto o caminho local (classe A) — o único
   executável nesta fase — ficaria sem critérios.
4. **Pular o desenho e implementar a fase 2 diretamente:**
   rejeitada. Sem critérios, a fase 2 definiria seus próprios critérios
   durante a execução — exatamente a possibilidade de alegação sem base
   que o repositório evita. Além disso, a entrada da fase 2 depende de
   decisões que ainda não existem (worker concreto, classe, host com
   probe verde, instrumentação), e executá-la agora exigiria inventar
   essas decisões sem definição do operador.
5. **Considerar o E12/S12 (fake atrás do sandbox real) como prova de
   worker real:** rejeitada explicitamente. E12/S12 provam o caminho do
   adapter com o fake; nenhum verde deles autoriza alegação sobre workers
   efetivos — e neste host o probe segue indisponível (skip honesto
   registrado).

## Referências

- [Auditoria de worker real e prova da fase 2](../42-real-worker-audit-proof.md)
- [Identidade durable de efeitos do worker](../39-worker-effect-identity.md)
- [Retry automático local com orçamento e backoff](../40-runtime-automatic-retry.md)
- [Supervisor local de vencimento de backoff](../41-runtime-backoff-supervisor.md)
- [Nova tentativa local após `interrupted`](../38-runtime-retry-after-interrupted.md)
- [Runner Linux de comandos sandboxed](../21-sandboxed-command-runner.md)
- [Protocolo Runtime Adapter local](../22-runtime-adapter-protocol.md)
- [ADR-0010 — Runner Linux de comandos sandboxed](ADR-0010-linux-sandboxed-command-runner.md)
- [ADR-0011 — Protocolo NDJSON de Runtime Adapter local](ADR-0011-runtime-adapter-protocol.md)
- [ADR-0027 — Recuperação durable de dispatch local após reinício](ADR-0027-durable-local-dispatch-recovery.md)
- [ADR-0028 — Nova tentativa explícita após `interrupted`](ADR-0028-runtime-retry-after-interrupted.md)
- [ADR-0029 — Identidade durable de efeitos do worker](ADR-0029-worker-effect-identity.md)
- [ADR-0030 — Retry automático local com orçamento e backoff](ADR-0030-runtime-automatic-retry.md)
- [ADR-0031 — Supervisor local de vencimento de backoff](ADR-0031-runtime-backoff-supervisor.md)
