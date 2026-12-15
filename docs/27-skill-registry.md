# 27 — Registry local de skills

## Comandos

```bash
gubern skill list [--workspace <id>]
gubern skill validate
gubern skill verify <workspace> <name>
```

`skill list --workspace <id>` é somente leitura: filtra por workspace exato
validado no registry configurado, sem criar `.gubern` em projeto vazio, sem
escrever o registry e sem registrar eventos de verificação; uma skill com
workspace não configurado continua falhando fechado antes do filtro, e um
estado existente sem `skills.yaml` continua falhando fechado.

`skill validate` é somente leitura: aceita somente `--config` (no máximo
uma vez) e valida a aridade antes de ler, sem criar `.gubern` em projeto
vazio — nesse caso o registry é validado com 0 entradas; uma skill com
workspace não configurado continua falhando fechado e um estado existente
sem `skills.yaml` continua falhando fechado sem criar artefato. Somente
`skill verify` prepara o estado e registra o evento de integridade.

`gubern init` cria `.gubern/skills.yaml` vazio com permissão `0600`. A configuração é local
e separada por instalação. Cada entrada identifica a skill e workspace, versão ou commit,
SHA-256 declarado, licença, origem, runtimes compatíveis, dependências, conflitos, risco,
presença de scripts e estado de aprovação. Estados `approved` e `pinned` exigem autor e data.

O parser rejeita campos desconhecidos, entradas duplicadas, referência a dependências ou
conflitos ausentes, checksum inválido e permissões amplas. `skill list` exibe somente
metadados operacionais; `skill validate` valida o registry local. `skill verify` compara o
SHA-256 declarado com a árvore instalada em `<workspace>/.agents/skills/<name>`. A leitura
é local e limitada a 2.048 arquivos e 32 MiB; symlinks, hard links, arquivos sensíveis,
entradas especiais, `.git` e diretórios acima dos limites bloqueiam a verificação. É
obrigatório um `SKILL.md` na raiz.

O digest canônico ordena lexicalmente os caminhos relativos, depois alimenta SHA-256 com
`path UTF-8 + NUL + tamanho decimal + NUL + bytes do arquivo` para cada arquivo. Timestamp,
permissões e diretórios vazios não fazem parte do digest. O Event Ledger recebe somente
workspace, nome, hashes, resultado e contagem/tamanho; nenhum conteúdo é persistido.

Nenhum comando baixa, instala, carrega ou executa scripts de skills.

## Limites

- `sha256` é declaração do registry. `skill verify` compara essa declaração com o conteúdo
  atual, mas não autentica quem publicou/aprovou o pacote nem prova a origem do arquivo.
- Os registros não concedem autoridade nem carregam skills em runtime. A autorização de
  tools continua sendo aplicada no gateway e no sistema de destino.
- Origem, licença e aprovação são declarações locais do operador, não atestados externos.
- Integração de instalação, assinatura/proveniência, scanner semântico de scripts e revogação efetiva
  permanecem pendentes.

O exemplo está em [`config/skills.example.yaml`](../config/skills.example.yaml), e o schema
em [`contracts/skill-registry.schema.json`](../contracts/skill-registry.schema.json).
