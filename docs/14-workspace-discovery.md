# 14 — Workspace Discovery (GUB-002)

## Objetivo

O comando `gubern workspace inspect <id>` cria um inventário local e reproduzível das
instruções, documentação e skills que o registry permite considerar como contexto para
um workspace. É uma etapa de descoberta; não executa agentes nem altera o projeto.

## Fontes permitidas

O scanner utiliza exclusivamente os padrões `context_sources` declarados no registry
daquele workspace. São aceitos caminhos relativos exatos e padrões de diretório terminados
em `/**`. Não há varredura implícita de todo o repositório.

## Conteúdo do manifesto

O manifesto contém:
- ID, nome, tipo, domínio de autoridade e política do workspace;
- data da descoberta;
- dicas de tecnologia identificadas por manifests conhecidos na raiz;
- inventário e limites aplicados;
- caminho relativo, categoria, tamanho, SHA-256 e título Markdown quando disponível.

**O manifesto não armazena o conteúdo dos arquivos.** Os bytes são lidos apenas para
calcular hash e extrair título, sem copiar instruções, documentos ou segredos para o estado
do GUBERN. Uma etapa posterior de context retrieval poderá carregar conteúdo selecionado
com política e limites próprios.

## Proteções

- Não segue symlinks de arquivos ou diretórios.
- Resolve e verifica caminhos em relação à raiz autorizada.
- Bloqueia arquivos sensíveis por nome/ extensão e todos os arquivos `.env*`.
- Aceita apenas extensões textuais allowlisted.
- Ignora arquivos binários e arquivos maiores que 256 KiB.
- Limita profundidade, diretórios, candidatos, quantidade e bytes totais.
- Exclui diretórios de dependências, build, cache, sessão e secrets.
- O manifesto é salvo atomicamente em `.gubern/discovery/` com permissão restrita.
- Não imprime caminhos absolutos, conteúdo, tokens ou credenciais.

## Comando

```bash
gubern workspace inspect firmvs
gubern workspace inspect dialogix
```

O output informa tecnologias detectadas, quantidade de arquivos selecionados, itens
ignorados, truncamento e caminho relativo do manifesto. Qualquer falha de configuração ou
workspace desconhecido resulta em erro sem fallback para varredura ampla.

## Validação local de prontidão

```bash
gubern workspace validate <workspace-id>
```

A validação exige workspace habilitado, `state_dir` dedicado dentro da raiz do projeto sem
escape por symlink e uma raiz configurada por variável de ambiente, absoluta e existente. Ela
não imprime caminhos, não cria `.gubern`, não grava ledger/manifests/locks e não executa projeto,
hooks ou comandos de shell.

Para `software`, também valida repositório Git, `default_branch` local como commit e, quando o
state dir estiver dentro do repositório, sua exclusão pelo Git. As chamadas Git são fixas e
read-only, como no Worktree Manager. Para `business_operations`, esses três requisitos são
`not-required`; somente a raiz e a configuração são exigidas. Isso não altera `worktree create`,
que continua exigindo Git quando for invocado.

## Limites desta etapa

O comando não envia contexto a modelos, não executa MCP, não modifica workspaces, não
abre arquivos de código-fonte fora da allowlist e não executa comandos de shell.
