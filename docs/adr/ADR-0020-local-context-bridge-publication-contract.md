# ADR-0020 — Contrato local de publicação do Context Bridge

**Estado:** Accepted  
**Data:** 2026-12-13

## Contexto

O Office precisa consumir resumos com origem, workspace, horário, classificação e escopo.
Antes de implementar leitura entre workspaces, é necessário um formato restrito que aceite
indicadores agregados sem transportar texto livre ou registros identificáveis.

## Decisão

Definir `context-bridge-publication.schema.json` e parser local para pacotes versionados
com capabilities identificadas e métricas numéricas agregadas, incluindo origem, horários
UTC e classificação `public` ou `internal`. O parser rejeita campos não reconhecidos,
valores métricos textuais, identificadores fora do formato e dados sem status explícito.

Esse contrato não inclui audiência, destinatário, grant ou regra de acesso. Ele não lê
workspaces e não publica ou entrega pacotes.

## Consequências

- Produtores futuros podem testar o formato agregado sem implementar conectividade.
- A distinção entre classificação e autorização fica explícita no contrato e na documentação.
- O escopo não atende summaries textuais, dados individuais, work requests ou relatórios de
  issues; esses casos requerem decisões adicionais de minimização e acesso.
- Uma fatia de consumo entre workspaces dependerá de aprovação para o gateway/grants e de
  testes negativos de isolamento.

## Referências

- [Office e Context Bridge](../03-office-and-context-bridge.md)
- [Contrato de publicação](../32-context-bridge-publication-contract.md)
- [Modelo de autoridade](../08-authority-and-mcp-access.md)
