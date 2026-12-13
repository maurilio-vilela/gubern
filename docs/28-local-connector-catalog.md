# 28 — Catálogo local de conectores

## Comandos

```bash
gubern connector list
gubern connector validate
```

`gubern init` cria `.gubern/connectors.yaml` vazio com permissão `0600`. Definições
catalogadas registram apenas ID local, workspace dono, sistema descrito, interface proposta,
domínio de autoridade, classificação de dados, risco, ações descritivas de leitura/escrita e
se a policy futura deve pedir aprovação humana.

Os únicos estados são `proposed` e `deprecated`; o catálogo não anuncia conectores disponíveis.
Os comandos validam campos estritos, IDs únicos por workspace e consistência do domínio de
autoridade com o workspace configurado. Ações declaradas são documentação, não grants.

## Limites de segurança

- O catálogo não contém URL de recurso, scope OAuth, identidade, grant, referência de segredo
  ou token. Não existe fluxo de autenticação nem chamada ao sistema de destino.
- `connector validate` verifica somente metadados locais; não testa OAuth/API/MCP/browser nem
  verifica capacidades publicadas pelo fornecedor.
- O catálogo não concede acesso, não altera permissões e não torna uma ferramenta executável.
  Gateway de autorização e validação no sistema de destino continuam obrigatórios.
- Definições são isoladas por workspace e devem usar o domínio de autoridade daquele workspace.

Exemplo vazio: [`config/connectors.example.yaml`](../config/connectors.example.yaml). Schema:
[`contracts/connector-registry.schema.json`](../contracts/connector-registry.schema.json).
