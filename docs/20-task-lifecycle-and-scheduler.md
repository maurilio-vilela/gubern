# 20 — Task lifecycle e scheduler local

## Objetivo e escopo

Esta entrega transforma os planos persistidos em tarefas consultáveis e numa fila local
dependente de DAG. Ela é uma camada de coordenação e controle, não um executor. Não inicia
agentes, workers, scripts, shells, testes de projeto nem chamadas de rede.

## Estados e transições expostas na CLI

| Estado | Significado |
|---|---|
| `draft` | Plano recém-criado, ainda não revisado |
| `ready` | Operador local revisou e aceitou o plano para a fila |
| `queued` | Tarefa persistida na fila local |
| `running` | Reservado para um runtime futuro |
| `waiting_approval` | Reservado para o gateway de aprovação futuro |
| `completed` | Reservado para confirmação do runtime e quality gates |
| `failed` | Reservado para falha reportada pelo runtime |
| `cancelled` | Tarefa cancelada antes do dispatch nesta primeira fatia |

Transições que a CLI permite:

- `draft → ready`: revisão explícita pelo operador; exige objetivo, nível de risco e ao
  menos um critério de aceite.
- `ready → queued`: adiciona a tarefa à fila local.
- `draft/ready/queued → cancelled`: cancela uma tarefa que ainda não foi despachada.

A CLI não permite simular estados de execução, aprovação, sucesso ou falha. Esses estados
são definidos para compatibilidade do contrato e só poderão ser escritos por componentes
de runtime/gateway autorizados em fatias futuras. Estados finais não podem ser reabertos
pela CLI atual.

## Dependências e integridade do DAG

O plano aceita `--depends-on <task-id>` repetido. Na criação, toda dependência deve:
- existir no diretório local de planos;
- pertencer ao mesmo workspace da nova tarefa;
- não estar cancelada;
- ser única e referenciar um Task ID válido.

A leitura da lista e o scheduler validam referências, fronteiras de workspace e ciclos do
grafo. O DAG é validado novamente antes de uma transição para `ready`. Alterar diretamente
os JSONs locais pode invalidar o grafo e bloquear a consulta até a correção.

## Fila e elegibilidade

A tarefa em `queued` continua na fila mesmo quando dependências não foram concluídas. O
scheduler calcula:

- **eligible**: todas as dependências estão em `completed` (ou a tarefa não tem dependências);
- **blocked**: uma ou mais dependências ainda não estão em `completed`.

A saída identifica as dependências bloqueadoras. Não há dispatch automático, reserva de
worker, concorrência, lease, retry nem wave execution nesta versão.

## Persistência, concorrência e auditoria

O estado atual permanece no arquivo `.gubern/plans/<task-id>.json`, preservando o Task
Envelope original. Transições são gravadas com arquivo temporário, `fsync` e rename
atômico, com permissões `0600`. Um lock exclusivo por tarefa impede duas transições
simultâneas. Após o rename, o diretório de planos também recebe `fsync` para persistir a
entrada do arquivo em filesystems que honram essa operação. Lock remanescente após encerramento abrupto exige inspeção manual, sem
remoção automática.

O Event Ledger registra apenas workspace, correlation/idempotency IDs, estado anterior e
seguinte e quantidade de dependências. Objetivo, critérios de aceite, contexto e conteúdo
do plano não são copiados para o ledger. Arquivo de estado e Event Ledger são dois recursos
locais: cada escrita é atômica isoladamente, mas ainda não existe transação ACID entre eles.

## Comandos

```bash
gubern task list
gubern task show <task-id>
gubern task ready <task-id>
gubern task queue <task-id>
gubern task cancel <task-id>
gubern task scheduler
```

## Critérios de aceite cobertos

- Dependência inexistente, duplicada, cancelada ou de outro workspace é rejeitada.
- Ciclos e referências inconsistentes bloqueiam leitura/scheduler.
- Transições ilegais e reabertura de tarefa cancelada são rejeitadas.
- Estado sobrevive ao encerramento do processo CLI.
- A fila informa elegibilidade e dependências bloqueadoras sem iniciar processos.
- Eventos são metadata-only e não incluem objetivos ou critérios.
