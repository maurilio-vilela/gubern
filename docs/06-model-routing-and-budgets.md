# 06 — Model Router, avaliação e orçamento

## Separar runtime, modelo, provider e identidade

- **Runtime:** CLI, SDK, ACP ou API que executa a sessão de trabalho.
- **Modelo:** identificador concreto disponibilizado por um provider.
- **Provider/conta:** fornecedor e identidade/billing usados naquela execução.
- **Perfil lógico:** classe de capacidade solicitada pela tarefa (por exemplo, planning,
  coding, tests ou independent review).

O GUBERN seleciona somente combinações que o runtime instalado suporta e que a política
contratual, a credencial, a capacidade e o orçamento permitem. Não presumir que duas APIs
compatíveis tenham o mesmo comportamento ou qualidade.

## Perfis lógicos iniciais

| Perfil | Uso | Regra de seleção |
|---|---|---|
| `architecture-planning` | decomposição, decisões e trade-offs | alta capacidade de raciocínio; output estruturado |
| `complex-engineering` | implementação multi-arquivo ou arquitetura sensível | coding/tool use; ambiente isolado; reviewer independente |
| `routine-engineering` | tarefas localizadas e bem especificadas | custo/latência adequados, gates determinísticos |
| `tests-and-documentation` | testes, fixtures e documentação | capacidade comprovada para a stack do workspace |
| `independent-review` | auditoria e revisão adversarial | outro modelo ou runtime sempre que possível |

IDs reais de modelos vivem na configuração do provider/runtime, não neste documento nem
em prompts permanentes. Mudanças de nome ou versão exigem validação na interface suportada.

O catálogo de profiles é validado localmente por `gubern route list/validate`; isso não testa candidates nem habilita dispatch. Consulte [docs/29-logical-model-routing-catalog.md](29-logical-model-routing-catalog.md).

## Avaliação interna

Criar benchmark privado de tarefas representativas e anonimizadas:
- endpoint Go com RBAC e isolamento por empresa;
- consumer assíncrono com idempotência/outbox;
- migration expand-only e compatibilidade;
- alteração de adaptador de canal mantendo limites de domínio;
- componente UI acessível com testes;
- teste negativo de isolamento multi-tenant.

Protocolo: mesmo enunciado, commit base, contexto e ferramentas; repetições para tarefas
estocásticas; testes automatizados e revisão humana cega; medir correção, segurança,
retrabalho, tempo, tokens/custo e intervenção humana. Qualidade e segurança são gates;
preço e velocidade só desempata soluções aprovadas.

## Telemetria e orçamento

Separar explicitamente:
1. `provider_reported_quota`: quota reportada por API/interface oficial;
2. `observed_usage`: tokens, duração e chamadas observados no runtime;
3. `estimated_cost`: estimativa calculada por tabela de preços versionada;
4. `official_billing`: custo obtido de fonte oficial de faturamento, quando disponível;
5. `gubern_budget`: teto interno definido pelo Owner/administrador autorizado.

Nunca apresentar estimativa como fatura ou quota oficial. Para assinatura sem interface
suportada de quota, declarar indisponibilidade em vez de scraping ou extração de sessão.

Hierarquia: global → workspace → departamento → runtime/conta → execução. Antes do
 dispatch, reservar orçamento. Ao atingir o teto, impedir novas execuções, encerrar as
correntes com segurança, alertar e sugerir fallback permitido. Não alterar quota externa.

Endpoints de trial são `evaluation_only`: sem dados reais sensíveis, produção ou ações
empresariais reais, conforme os termos do provider.
