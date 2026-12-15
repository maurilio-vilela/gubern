# 30 — Resumo local do Event Ledger

`gubern ledger summary` valida a cadeia local antes de agregar os eventos. A resposta inclui
quantidade total, contagem por tipo e workspace, e os horários `recorded_at` mínimo/máximo.
`--workspace <id>` filtra por um ID configurado no registry de workspaces, inclusive quando
o workspace não está disponível no ambiente atual.

A resposta omite payloads, IDs de evento, correlation IDs, idempotency keys e hashes. Isso
reduz exposição acidental em terminais e relatórios, mas não equivale a controle de acesso:
qualquer processo com acesso ao projeto ainda pode executar `ledger list` e ler registros.
Os dados são locais e não atestam sincronização, estado ou frescor de sistemas de origem.

Exemplos:

```bash
gubern ledger summary
gubern ledger summary --workspace firmvs
```

## Lacunas de auditoria (`ledger gaps`)

`gubern ledger gaps` complementa o resumo com um diagnóstico somente leitura
que cruza planos persistidos, o ledger verificado e as sessões de runtime já
carregáveis, relatando lacunas legadas entre os artefatos (`docs/18`, Frente
52). A saída inclui contadores das fontes verificadas, contagens por código
e por workspace e a lista ordenada de achados com código estável,
identificadores já persistidos e fontes comparadas — sem payloads, objetivos
de plano ou hashes. Lacunas são achados relatados, nunca reparados: o
comando não grava eventos, não retrofabrica evidência nem timestamps e não
cria estado; qualquer fonte inválida falha fechado antes do filtro exato de
`--workspace`.

## Limites

- O resumo percorre todo o ledger validado, limitado ao teto existente de 16 MiB.
- Timestamps inválidos não contribuem para o primeiro/último horário.
- Registros sem tipo ou workspace válido são agrupados como `invalid` ou `unscoped`.
- Não há agregação remota, retenção, tracing distribuído ou classificação de dados.
