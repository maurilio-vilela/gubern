# ADR-0015 — Registry local de metadados de skills

- **Status:** Accepted for local metadata and integrity verification slices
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
- Expor `gubern skill list`, `gubern skill validate` e `gubern skill verify <workspace> <name>`.
- A verificação calcula SHA-256 sobre paths relativos e bytes da árvore instalada em
  `.agents/skills/<name>`, limitada por profundidade, quantidade/tamanho e sem symlinks,
  hard links, entradas especiais ou caminhos sensíveis. Evidência metadata-only vai ao ledger.
- Não buscar, instalar, carregar, analisar diretórios arbitrários ou executar skills.
- Exigir autor e timestamp nos estados `approved` e `pinned`; isso registra decisão local, não
  autentica identidade nem prova proveniência.
- Manter instalação, proveniência/assinatura e autorização de tools fora deste slice.

## Consequências

- O registry melhora validação de metadados e escopo por workspace sem introduzir efeitos
  externos.
- A comparação local detecta divergência com o pin declarado, mas não autentica a origem do
  pacote nem a identidade do aprovador.
- Um registro nunca concede grants; validação no gateway e no destino permanece necessária.

## Documentos relacionados

- [Skills, MCPs e conhecimento operacional](../05-skills-governance.md)
- [Registry local de skills](../27-skill-registry.md)
