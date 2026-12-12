# ADR-0015 — Registry local de metadados de skills

- **Status:** Accepted for metadata registry slice
- **Date:** 2026-12-12
- **Owners:** GUBERN Core

## Contexto

O inventário de skills precisa de ownership por workspace, pin, licença, compatibilidade e
estado de revisão. Descobrir uma skill ou registrar seus metadados não deve instalar ou
executar conteúdo automaticamente.

## Decisão

- Guardar o registry privado local em `.gubern/skills.yaml`, com schema versionado e campos
  estritos para workspace, versão/commit, checksum declarado, licença, origem, runtimes,
  dependências/conflitos, risco, scripts e aprovação.
- Expor somente `gubern skill list` e `gubern skill validate` neste slice.
- Não buscar, instalar, carregar, analisar diretórios arbitrários ou executar skills.
- Exigir autor e timestamp nos estados `approved` e `pinned`; isso registra decisão local, não
  autentica identidade nem prova proveniência.
- Manter instalação, comparação de checksum com conteúdo, assinatura e autorização de tools
  fora deste slice.

## Consequências

- O registry melhora validação de metadados e escopo por workspace sem introduzir efeitos
  externos.
- SHA-256 e aprovação são declarações até existir ingestão de conteúdo verificável e
  identidade autenticada.
- Um registro nunca concede grants; validação no gateway e no destino permanece necessária.

## Documentos relacionados

- [Skills, MCPs e conhecimento operacional](../05-skills-governance.md)
- [Registry local de skills](../27-skill-registry.md)
