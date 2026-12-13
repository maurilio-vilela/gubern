# ADR-0017 — Catálogo local de perfis lógicos de roteamento

- **Status:** Accepted for metadata validation slice
- **Date:** 2026-12-13
- **Owners:** GUBERN Core

## Contexto

O projeto define perfis lógicos de planejamento, engenharia, testes e revisão, mas não deve
inventar IDs concretos de modelos nem sugerir que uma integração foi validada antes de testar
provider, runtime, capability, autenticação e policy.

## Decisão

- Validar `config/model-routing.yaml` contra perfis/capabilities lógicos e regras obrigatórias.
- Expor apenas `gubern route list` e `gubern route validate`; candidatos são referências opacas
  e seus valores não aparecem na listagem.
- `gubern init` cria a configuração padrão com listas de candidates vazias e não sobrescreve
  arquivo existente.
- Não selecionar modelo, chamar provider/runtime, executar fallback ou reservar orçamento.
- Verificação de provider/model ID deve usar a documentação oficial atual durante a integração.

## Consequências

- Regras de roteamento conhecidas podem ser validadas sem executar ações externas ou custos.
- Catálogo válido não significa rota pronta; a execução continua fail-closed até uma integração
  testada existir.

## Documentos relacionados

- [Model Router e orçamento](../06-model-routing-and-budgets.md)
- [Catálogo lógico de roteamento](../29-logical-model-routing-catalog.md)
