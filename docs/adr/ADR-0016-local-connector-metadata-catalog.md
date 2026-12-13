# ADR-0016 — Catálogo local metadata-only de conectores

- **Status:** Accepted for local catalog slice
- **Date:** 2026-12-12
- **Owners:** GUBERN Core

## Contexto

O Connector Manager futuro deve separar inventário de integrações de conexões autenticadas,
grants e ferramentas executáveis. O primeiro corte precisa registrar intenção sem alterar
acesso a sistemas externos.

## Decisão

- Guardar `.gubern/connectors.yaml` como arquivo privado, versionado por schema e com campos
  estritos de workspace, domínio de autoridade, classificação, risco e ações descritivas.
- Expor somente `gubern connector list` e `gubern connector validate`.
- Limitar estados a `proposed` e `deprecated`; não representar uma integração como disponível.
- Não armazenar URLs, scopes OAuth, identidade, credenciais/referências de segredo ou grants.
- Validar que cada definição pertence a workspace habilitado e que seu domínio de autoridade
  coincide com o workspace.
- Não fazer chamadas externas, teste de conexão ou execução de ferramentas neste slice.

## Consequências

- É possível revisar um catálogo por workspace sem conceder acesso ou sugerir suporte de
  fornecedor que ainda não foi verificado.
- Integrações reais exigem verificar contratos oficiais, autenticação suportada, scopes,
  grants, egress, aprovação e enforcement em ADRs futuros.

## Documentos relacionados

- [Autoridade e acesso MCP](../08-authority-and-mcp-access.md)
- [Office e Connector Manager](../03-office-and-context-bridge.md)
- [Catálogo local de conectores](../28-local-connector-catalog.md)
