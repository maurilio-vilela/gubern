# 35 — Diagnóstico e retenção de estado local

## Diagnóstico unificado

`gubern doctor` inspeciona Runtime Sessions, runner runs, gate checks, reviews e locks locais.
Estados `starting`, `running` ou `waiting` são **não finais**, não prova de crash: o processo
pode continuar ativo. Locks encontrados também podem pertencer a trabalho ativo. O diagnóstico
não testa sinais de processo, não tenta inferir identidade a partir de PID e não muda arquivos.

`gubern recovery plan` converte os achados em passos de conferência manual. Ele não executa
uma reconciliação nem oferece um modo `apply`: o operador deve confirmar processo, tarefa,
workspace e evidências antes de qualquer ação externa ou limpeza manual.

A ADR-0027 e [`docs/37-durable-local-dispatch-recovery.md`](37-durable-local-dispatch-recovery.md)
definem a ação estreita `runtime recover` para sessões v2, condicionada à confirmação explícita
`--confirm-process-stopped yes`, e o lock de mutação em `runtime-locks/`, separado do lock de
execução. A recuperação marca somente `interrupted` (terminal da sessão), não testa PID, não
inicia/mata/reconecta worker e não remove o lock de execução. `doctor` e `recovery plan`
continuam read-only, não inferem crash e não removem locks.

Locks do runner/runtime/review/gate e da remoção de worktree aparecem em
`.gubern/runner-locks/`; locks de mutação de Runtime Session aparecem em
`.gubern/runtime-locks/` como tipo `runtime-session`; locks de transição de tarefa aparecem em
`.gubern/plans/`. Os metadados de locks de runner incluem PID e timestamp, mas esses campos não
identificam com segurança um processo após reinício ou reutilização do PID.

## Filtros de histórico

Os comandos `gubern runtime list`, `gubern runner runs`, `gubern gate checks` e
`gubern review history` aceitam:

```bash
gubern runner runs --task task_11111111-1111-4111-8111-111111111111 --status running --limit 20
gubern runner runs --workspace firmvs
gubern runtime list --status waiting
gubern gate checks --task task_11111111-1111-4111-8111-111111111111 --status failed
gubern gate checks --workspace firmvs
gubern review history --status protocol_error
gubern review history --workspace firmvs
```

`--task` é um Task ID; `--status` deve corresponder exatamente a um estado do domínio do
comando; `--limit` aceita inteiro de 1 a 200 e o padrão é 200. O filtro é aplicado depois
da leitura validada do histórico. `runtime list`, `runner runs`, `gate checks` e
`review history` aceitam também `--workspace <id>` exato, validado sintaticamente e
contra o registry configurado, combinável com os demais filtros (o `--limit` vale
depois de todos eles); nesses quatro comandos a leitura é somente leitura e não cria
estado.

## Limites de leitura e retenção

| Área | Entradas por diretório | Bytes por arquivo | Bytes agregados por leitura |
|---|---:|---:|---:|
| Runtime Sessions | 10.000 | 64 KiB | 16 MiB |
| Runner runs | 10.000 | 64 KiB | 16 MiB |
| Gate checks | 10.000 | 256 KiB | 16 MiB |
| Reviews | 10.000 | 1 MiB | 16 MiB |
| Locks | 10.000 | 16 KiB | 16 MiB |

Históricos exibem no máximo 200 linhas por chamada. Após uma varredura validada, `doctor`
avisa ao encontrar pelo menos 8.000 registros em uma categoria. Operações limitadas falham
fechadas ao ultrapassar o limite de entradas ou bytes; filtros não contornam o teto de leitura.

O GUBERN não apaga registros, evidências, Event Ledger ou locks por idade/quantidade e não
executa limpeza automática. A retenção é local e indefinida até uma decisão explícita de
arquivamento/remoção pelo operador, com cópia de segurança e verificação de obrigações de
auditoria. Não há política automática de expurgo implementada. Se o limite for atingido,
preserve o diretório e planeje arquivamento offline antes de remover qualquer evidência.

## Referências

- [Ciclo de tarefa e scheduler](20-task-lifecycle-and-scheduler.md)
- [Runner sandboxed](21-sandboxed-command-runner.md)
- [Protocolo Runtime Adapter](22-runtime-adapter-protocol.md)
- [Quality gates](23-quality-gates.md)
- [Revisão independente](26-independent-review.md)
- [ADR-0023 — Inspeção local](adr/ADR-0023-local-execution-record-inspection.md)
- [ADR-0024 — Reconciliação e retenção](adr/ADR-0024-read-only-recovery-and-retention.md)
