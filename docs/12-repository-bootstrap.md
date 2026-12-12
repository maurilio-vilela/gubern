# 12 — Bootstrap do repositório remoto

## Identidade proposta

- Owner: `maurilio-vilela`
- Repository: `gubern`
- URL pretendida: `https://github.com/maurilio-vilela/gubern`
- Branch principal: `main`
- Visibilidade inicial recomendada: **private** até decidir licença e revisar se todos os
  detalhes operacionais de workspaces e integrações podem ser públicos.
- Licença: não definida; não adicionar `LICENSE` até uma decisão explícita.

A consulta ao GitHub conectado em 12/12/2026 não encontrou `maurilio-vilela/gubern`.
A ferramenta GitHub disponível nesta sessão permite consultar e alterar arquivos em
repositórios existentes, mas não oferece a operação de criação de repositório. A criação
remota precisa ser feita pelo GitHub UI ou pela CLI autenticada do próprio usuário.

## Criar usando GitHub CLI

A partir da raiz desta pasta, com `gh` autenticado:

```bash
git init -b main
git add .
git commit -m "docs: establish GUBERN product and architecture baseline"
gh repo create maurilio-vilela/gubern --private --source . --remote origin --push
```

## Criar pela interface do GitHub

1. Criar `maurilio-vilela/gubern` como repositório privado e vazio.
2. Não marcar para gerar README, `.gitignore` ou licença; eles já estão no pacote.
3. Na raiz local, executar:

```bash
git init -b main
git add .
git commit -m "docs: establish GUBERN product and architecture baseline"
git remote add origin git@github.com:maurilio-vilela/gubern.git
git push -u origin main
```

## Proteções recomendadas para `main`

- Exigir pull request para mudanças depois do bootstrap.
- Exigir workflow `Documentation validation` verde.
- Bloquear force push e exclusão da branch.
- Manter secrets fora do repositório; usar secrets/actions variables somente quando a
  implementação realmente precisar.
- Adiar licença pública, release, marketplace e anúncio da marca até decidir as questões
  de propriedade intelectual e disponibilidade de domínio.
