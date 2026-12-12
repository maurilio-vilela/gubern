# ADR-0004 — Runtimes e fronteiras de credenciais

- **Status:** Accepted as security baseline
- **Date:** 2026-12-12

## Decisão

Cada runtime/provider mantém sua própria autenticação e política de uso. GUBERN integra por
CLI/SDK/API oficialmente suportados, e mantém apenas referências de credenciais ou grants
em um vault cifrado. Não copia cookies, arquivos de sessão ou tokens privados de CLIs.

## Consequências

- Identidades interativas locais e credenciais de serviço remotas são perfis diferentes.
- Não transformar uma assinatura de consumidor em serviço de proxy ou pool compartilhado.
- Provider/model IDs e opções de CLI são validados contra a versão instalada.
- Segredos nunca aparecem em prompts, logs, artefatos ou diffs.
