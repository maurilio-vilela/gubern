# ADR-0005 — CLI e persistência local inicial

- **Status:** Accepted for P1 implementation
- **Date:** 2026-12-12

## Contexto

A primeira entrega deve provar a ergonomia de terminal e a fronteira de configuração sem
introduzir API remota, engine de workflow ou execução autônoma. O CLI precisa ser instalável,
validar os workspaces configurados e criar planos que sobrevivam ao encerramento do processo.

## Decisão

- Node.js + TypeScript em módulo ESM; Node.js `>=22.16.0`, com Node.js 26 LTS recomendado.
- Um pacote CLI na raiz do repositório, com o binário `gubern`.
- A biblioteca `yaml` lê os arquivos de configuração versionados; validação de domínio
  permanece no código GUBERN e falha de forma fechada.
- Configuração raiz `gubern.yaml`, registry separado em `config/workspaces.yaml` e estado
  local em `.gubern/`.
- Planos são JSON e ficam fora do versionamento Git: `.gubern/` está no `.gitignore`.
- Gravação atômica por arquivo temporário + rename; diretório privado e arquivo `0600`
  onde permissões POSIX estiverem disponíveis.
- O CLI não chama shell, runtimes, agentes, MCPs ou APIs externas nesta fase.

## Consequências

- Instalação e distribuição multiplataforma ainda precisam de spike antes de release.
- O filesystem atende o primeiro slice; a camada de armazenamento será abstraída antes
  da adoção de banco de dados.
- O plano nasce em estado `draft`; aprovação e dispatch serão entregas posteriores.
- Node 22 permanece suportado por compatibilidade; CI valida Node 22, 24 e 26 LTS.
