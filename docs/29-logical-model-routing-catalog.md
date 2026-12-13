# 29 — Catálogo de perfis lógicos de roteamento

## Comandos

```bash
gubern route list
gubern route validate
```

`config/model-routing.yaml` descreve cinco perfis lógicos e suas capabilities. Candidate
references são referências opacas opcionais a configuração de adapter/provider; este catálogo
não interpreta seus IDs. `route list` não exibe os valores de candidates. `route validate`
confere schema, perfis esperados, capabilities e regras de segurança obrigatórias.

O `gubern init` cria essa configuração sem candidates, com o conjunto de regras fail-closed.
Arquivos existentes não são sobrescritos.

## Limites

- Validação local não confirma que provider/runtime está instalado, habilitado, autenticado ou
  suporta a capability. Não chama API e não seleciona modelo.
- Nenhum dispatch, fallback ou reserva de orçamento acontece neste slice.
- Não adicionar IDs de modelo sem verificar a interface e documentação oficial do provider no
  momento da integração.
- Quota oficial, uso observado, custo estimado e billing oficial são métricas distintas; este
  catálogo não as calcula nem as altera.

Schema: [`contracts/model-routing.schema.json`](../contracts/model-routing.schema.json).
