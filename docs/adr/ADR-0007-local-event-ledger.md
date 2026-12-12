# ADR-0007 — Event Ledger local e cadeia de integridade

- **Status:** Accepted
- **Date:** 2026-12-12
- **Owners:** GUBERN Core

## Context

O Office precisa de uma linha do tempo verificável para briefings e Organization View.
Antes de existir Control Plane remoto, Connector Manager ou agentes em execução, a CLI já
produz eventos úteis de descoberta de workspace, recuperação de contexto e planejamento.
Esses eventos devem ser registrados sem copiar conteúdo sensível para a auditoria.

## Decision

Implementar o primeiro Event Ledger como NDJSON local em `.gubern/events/ledger.ndjson`.
Cada registro contém sequência, evento metadata-only, hash SHA-256 do registro e hash do
registro anterior. A escrita ocorre sob lock exclusivo local, com append, permissão restrita
e fsync. A CLI expõe `ledger list` e `ledger verify`.

Os payloads são allowlisted, pequenos e limitados a metadados. O ledger atual não armazena
objetivos textuais, critérios de aceitação, conteúdo de arquivos, conversas, dados de
clientes/viajantes nem credenciais.

## Consequences

- A CLI passa a registrar automaticamente discovery, context retrieval e criação de planos.
- A integridade da cadeia pode ser verificada localmente e falhas são reportadas.
- O ledger é tamper-evident contra alterações/truncamentos acidentais, mas não é imutável
  contra um usuário que possa reescrever o arquivo e recalcular a cadeia.
- Locks residuais após crash podem exigir remoção manual e validação do processo escritor.
- A retenção e segmentação precisam ser resolvidas antes do uso contínuo.
- Eventos de runtime, MCP, conectores e aprovações entram em etapas futuras.

## Alternatives considered

1. **SQLite:** bom para consulta concorrente; aumenta o escopo de schema/migrations e não
   fornece por si só uma cadeia verificável.
2. **PostgreSQL remoto:** apropriado ao Control Plane, mas exige infraestrutura antes do
   primeiro evento local.
3. **Log JSON sem hash:** mais simples, mas alterações acidentais não seriam detectáveis.
4. **Assinatura digital/ancoragem remota:** oferece garantias mais fortes, mas depende de
   gestão de chaves e serviço de confiança que ainda não existem.

## References

- [Architecture](../01-architecture.md)
- [Office and Context Bridge](../03-office-and-context-bridge.md)
- [Event Ledger](../18-event-ledger.md)
