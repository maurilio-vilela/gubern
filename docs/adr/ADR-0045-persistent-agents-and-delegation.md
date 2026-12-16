# ADR-0045 — Agentes persistentes num quadro do ledger e delegação que só desce e nunca amplia (GUB-018/GUB-019)

- **Status:** Aceita
- **Data:** 2026-12-16
- **Contexto:** desenho em [docs/58](../58-persistent-agents-and-delegation.md); complementa ADR-0035
  (gateway, `agent_cannot_modify_own_policy`), ADR-0044 (rotinas) e docs/20 (tarefas).

## Contexto

CEO e departamentos precisam de agentes duráveis que repartam trabalho. Referências auditadas guardam
bots em JSON solto e executam subagentes sem gate de permissão, herdando o acesso do pai.

## Decisão

1. Agentes são registrados no Event Ledger, só pelo patrocinador humano, com cadastro imutável e
   hierarquia validada (um CEO por workspace e domínio; gestor sob o CEO; especialista sob gestor do
   mesmo departamento; tetos de risco e custo nunca acima do chefe).
2. Delegação só para subordinado direto, pelo responsável da tarefa mãe; especialista não delega.
3. A tarefa filha nunca amplia: risco e orçamento limitados pela mãe e pelos dois agentes, soma das
   filhas dentro do orçamento da mãe, restrições herdadas, no máximo 10 filhas.
4. O evento de delegação precede a tarefa; o replay decide disputas e a filha é uma tarefa comum.

## Consequências

- Toda execução delegada passa pelo mesmo caminho de autorização, quota e auditoria.
- Mudar a política de um agente exige aposentá-lo e registrar outro, deixando trilha completa.
- Alternativa rejeitada: subagentes efêmeros com as permissões do pai (amplificação de privilégio).
