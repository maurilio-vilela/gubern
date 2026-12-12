# 27 — Registry local de skills

## Comandos

```bash
gubern skill list
gubern skill validate
```

`gubern init` cria `.gubern/skills.yaml` vazio com permissão `0600`. A configuração é local
e separada por instalação. Cada entrada identifica a skill e workspace, versão ou commit,
SHA-256 declarado, licença, origem, runtimes compatíveis, dependências, conflitos, risco,
presença de scripts e estado de aprovação. Estados `approved` e `pinned` exigem autor e data.

O parser rejeita campos desconhecidos, entradas duplicadas, referência a dependências ou
conflitos ausentes, checksum inválido e permissões amplas. `skill list` exibe somente
metadados operacionais; `skill validate` valida o registry local. Nenhum comando baixa,
instala, carrega, valida conteúdo de diretório ou executa scripts.

## Limites

- `sha256` é um checksum declarado, ainda não comparado com arquivos instalados. Não é prova
  de integridade até existir um fluxo de ingestão/armazenamento com inventário canônico.
- Os registros não concedem autoridade nem carregam skills em runtime. A autorização de
  tools continua sendo aplicada no gateway e no sistema de destino.
- Origem, licença e aprovação são declarações locais do operador, não atestados externos.
- Integração de instalação, assinatura/proveniência, scanner de scripts e revogação efetiva
  permanecem pendentes.

O exemplo está em [`config/skills.example.yaml`](../config/skills.example.yaml), e o schema
em [`contracts/skill-registry.schema.json`](../contracts/skill-registry.schema.json).
