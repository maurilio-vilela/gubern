# Changelog — GUBERN

Gerado automaticamente por `scripts/generate-changelog.mjs` a partir do
`git log` (nenhuma entrada e escrita a mao; cada linha reproduz o assunto
verbatim do commit). Nao editar manualmente: regenere com
`node scripts/generate-changelog.mjs`.

- Commits incluidos: 428
- HEAD na geracao: 3887f73b7f5b
- Primeiro commit: c46a432f8141 (2026-12-12) docs: establish GUBERN architecture baseline
- Ultimo commit: 3887f73b7f5b (2026-12-23) test: accelerate cli-cov via shared template with same-root restore (AUTO-49, GUB-017) (#358)

## Grupos (pelo primeiro GUB citado no assunto de cada commit)

| Grupo | Commits | Primeiro | Ultimo |
|-------|---------|----------|--------|
| GUB-003 | 1 | f684ade31743 (2026-12-14) | f684ade31743 (2026-12-14) |
| GUB-004 | 13 | 2b9c2b8f20f2 (2026-12-15) | 237aa6cd6791 (2026-12-23) |
| GUB-005 | 5 | a464e88113f8 (2026-12-16) | fd7001325967 (2026-12-18) |
| GUB-006 | 3 | 4d270b6e5d49 (2026-12-15) | cd409ca88d45 (2026-12-23) |
| GUB-008 | 15 | 01b67ea987be (2026-12-15) | 7b8897667bdb (2026-12-17) |
| GUB-009 | 4 | 29d8547bb3fc (2026-12-15) | 495f2199b5f2 (2026-12-16) |
| GUB-010 | 2 | 6875418a69ac (2026-12-15) | 4f1243a5bb33 (2026-12-16) |
| GUB-011 | 2 | 9cb9152dafdd (2026-12-15) | 6c38ea0907e1 (2026-12-15) |
| GUB-012 | 11 | a3b8617d5ca7 (2026-12-15) | ae6f6534ef12 (2026-12-22) |
| GUB-013 | 5 | f04053fa569e (2026-12-15) | de094d70cffd (2026-12-23) |
| GUB-014 | 9 | f3d013a01a85 (2026-12-15) | a1ba2cbc6102 (2026-12-16) |
| GUB-015 | 13 | 80d2c46370ac (2026-12-15) | 66917811fc81 (2026-12-16) |
| GUB-016 | 15 | 07cb14365536 (2026-12-16) | 618368f26bc3 (2026-12-23) |
| GUB-017 | 170 | 6b9112fd696c (2026-12-15) | 3887f73b7f5b (2026-12-23) |
| GUB-018 | 8 | db061eef1a41 (2026-12-16) | cb998baa305d (2026-12-16) |
| GUB-019 | 7 | 251f750322f3 (2026-12-16) | 828801014272 (2026-12-22) |
| GUB-020 | 2 | 7d5d79dbb358 (2026-12-18) | da210dd83886 (2026-12-23) |
| GUB-022 | 5 | 2c1a9172ba36 (2026-12-16) | 4d2b76d036bf (2026-12-23) |
| GUB-023 | 4 | a18652f6e740 (2026-12-18) | ad18209474f5 (2026-12-23) |
| sem GUB no assunto | 134 | c46a432f8141 (2026-12-12) | 6be69697eb3c (2026-12-23) |

## GUB-003 (1 commits)

- f684ade31743 (2026-12-14) docs: record GUB-003 handoff

## GUB-004 (13 commits)

- 2b9c2b8f20f2 (2026-12-15) feat(planner): add read-only plan DAG projection (GUB-004 first slice) (#48)
- be39faebf842 (2026-12-15) feat(planner): add read-only plan list filters (GUB-004 second slice) (#49)
- 6c6c1d8b5ac9 (2026-12-15) feat(planner): add read-only task list filters (GUB-004 third slice) (#51)
- 85e8f6162301 (2026-12-15) feat(planner): add read-only plan dag workspace filter (GUB-004 slice) (front 36) (#60)
- e80280e37339 (2026-12-15) feat(planner): add read-only task scheduler workspace filter (GUB-004 slice) (front 37) (#61)
- 9a13672dbbac (2026-12-15) feat(task): read-only task show without creating state (GUB-004 slice, front 46) (#73)
- cac2a8ce5580 (2026-12-15) feat(plan): structured decomposition proposal evaluation (GUB-004, front 51) (#79)
- 5a6b604d83ce (2026-12-15) feat(plan): materialize validated decomposition as draft plans (GUB-004, front 56) (#87)
- 8c5115d80622 (2026-12-15) feat(plan): validated revision of draft plans (GUB-004, front 58) (#91)
- c675a35d2453 (2026-12-15) feat(plan): read-only structural risk projection of persisted plan (GUB-004, front 64) (#99)
- 227ab75855a2 (2026-12-16) test(plans): offline chaos suite over persisted plan envelopes (GUB-004/GUB-017, front 77) (#116)
- 3951b54b5264 (2026-12-16) fix(plan): fail-closed proposal loader and honest discovery truncation (GUB-004/GUB-015/GUB-017, front 94) (#133)
- 237aa6cd6791 (2026-12-23) docs(planner): propose deterministic script decomposition in ADR-0058 (C9-25, GUB-004) (#334)

## GUB-005 (5 commits)

- a464e88113f8 (2026-12-16) test(runtime): offline chaos suite over persisted runtime sessions (GUB-005/GUB-017, front 78) (#117)
- 6cc426a6ba05 (2026-12-16) test(runner): offline chaos suite over persisted runner runs (GUB-005/GUB-017, front 81) (#120)
- 59550057e3f1 (2026-12-16) test(recovery): offline chaos suite over persisted recovery locks (GUB-005/GUB-017, front 84) (#123)
- d0cad94fd753 (2026-12-16) test(supervisor): offline chaos suite over persisted supervisor state (GUB-005/GUB-017, front 85) (#124)
- fd7001325967 (2026-12-18) docs(status): sync GUB-005/012/016/019/020/023 rows after Layer 8; ADR-0053 Phase 2 prerequisite met (C8-44/C8-45, GUB-017) (#255)

## GUB-006 (3 commits)

- 4d270b6e5d49 (2026-12-15) feat(worktree): add read-only worktree list workspace filter (GUB-006 slice) (#52)
- 246bb4f5b7f4 (2026-12-16) test(worktree): offline chaos suite over persisted worktree metadata (GUB-006/GUB-017, front 82) (#121)
- cd409ca88d45 (2026-12-23) test: pin GUB-006 fail-closed worktree requirement for every checkout-touching command (C9-24, GUB-006) (#333)

## GUB-008 (15 commits)

- 01b67ea987be (2026-12-15) feat(egress): class B definition and local egress policy evaluator (GUB-008 slice 1) (#84)
- 6d8d4afa0b60 (2026-12-15) docs(provider): read-only compatibility spike for Claude Code, Antigravity and OpenCode (GUB-008) (#86)
- dd74f39d9d33 (2026-12-15) docs(runtime): owner subscription runtime on the VPS (GUB-008 redesign, ADR-0039) (#88)
- 04de2da44ee7 (2026-12-15) feat(runtime): CONNECT egress mode and owner runtime profile manifest (GUB-008 slice 2) (#90)
- 7057ffc86f5e (2026-12-15) feat(runtime): owner HOME, execution plan, quota gate and VPS runbook (GUB-008 slice 3) (#92)
- 4d248d608b3c (2026-12-15) feat(runtime): owner mode in the sandbox runner (GUB-008 slice 4) (#101)
- a1380e0b611c (2026-12-15) feat(runtime): first real owner-subscription run on the VPS (GUB-008 slice 5) (#108)
- 63399619a71e (2026-12-15) feat(egress): CONNECT proxy by host name for the owner runtime (GUB-008 slice 6) (#110)
- 96d5a9eaebe6 (2026-12-15) feat(runtime): v2 worker over Claude Code and owner execution host (GUB-008 slice 7) (#112)
- 5cb288c4579f (2026-12-16) feat(runtime): end-to-end owner-subscription proof and GUB-008 closure (slice 8) (#137)
- d60e77796041 (2026-12-16) feat(runtime): audit owner HOME and bwrap binds for credential paths (GUB-008) (#145)
- 6ff62784ba11 (2026-12-16) feat(runtime): durable owner quota across processes (GUB-008/GUB-014) (#147)
- 8faa68e75970 (2026-12-16) test(coherence): offline chaos re-probe over GUB-008 local surfaces and DurableRoutineRegistry (C3-7, front 104) (#162)
- 335a73e89fe1 (2026-12-17) test(runtime): pin fake-provider response vectors, record direct-surface findings as open (C6-23, GUB-008) (#200)
- 7b8897667bdb (2026-12-17) test(quota): pin owner quota/host concurrency and tamper vectors, record direct-surface findings as open (C6-24, GUB-008/014) (#201)

## GUB-009 (4 commits)

- 29d8547bb3fc (2026-12-15) feat(gate): add read-only gate list workspace filter (GUB-009 slice) (front 29) (#53)
- 9896d80cc948 (2026-12-15) feat(gate): deterministic local integration evidence evaluation (GUB-009/GUB-010 slice, front 49) (#76)
- daa76e132d2a (2026-12-16) test(gates): offline chaos suite over persisted gate checks and reviews (GUB-009/GUB-010/GUB-017, front 79) (#118)
- 495f2199b5f2 (2026-12-16) test(catalogs): offline chaos suite over persisted YAML catalogs (GUB-009/GUB-010/GUB-017, front 86) (#125)

## GUB-010 (2 commits)

- 6875418a69ac (2026-12-15) feat(review): add read-only review list workspace filter (GUB-010 slice) (front 30) (#54)
- 4f1243a5bb33 (2026-12-16) test(reports): offline chaos suite over persisted execution reports (GUB-010/GUB-017, front 80) (#119)

## GUB-011 (2 commits)

- 9cb9152dafdd (2026-12-15) feat(skill): add read-only skill list workspace filter (GUB-011 slice) (front 31) (#55)
- 6c38ea0907e1 (2026-12-15) feat(skill): read-only skill validate without creating state (GUB-011 slice, front 48) (#75)

## GUB-012 (11 commits)

- a3b8617d5ca7 (2026-12-15) feat(grants): local connector grant lifecycle (GUB-012 slice 1) (#82)
- 2a097140105a (2026-12-16) feat(authz): durable connector grants, Ed25519 approver proof and vault interface (GUB-012/GUB-013 slice 2) (#139)
- 954fae1963e9 (2026-12-16) feat(authz): durable interactive approval flow (GUB-012/GUB-013 slice 3) (#146)
- 1020bd1f1d81 (2026-12-17) test(vault,webhook): offline chaos over encrypted vault and loopback webhook endpoint (C4-3, GUB-012) (#171)
- 2ea03cf37f09 (2026-12-17) test(grants): pin connector-grant and approver-signature vectors beyond nominal suites, record direct-surface findings as open (C6-20, GUB-012/013) (#197)
- d1339333e790 (2026-12-17) test(approval): pin persisted approval-flow replay vectors, record direct-surface findings as open (C6-21, GUB-012/013) (#198)
- faf4731d0105 (2026-12-17) feat(vault): implement ADR-0050 Phase 1 master-key rotation library (GUB-012) (#242)
- f9914af9c82b (2026-12-17) feat(vault): add ADR-0050 Phase 2 CLI vault rotate and stabilize CP lock nlink window (GUB-012/GUB-016) (#244)
- c55cc7d53ce0 (2026-12-17) feat(grants): implement ADR-0051 Phases 0-2 incremental sync and ADR-0054 verified checkpoint (GUB-012) (#245)
- f4a932687e31 (2026-12-22) fix(vault): wrap GCM tag-length tampering as vault_unavailable in decrypt (C9-02, GUB-012) (#292)
- ae6f6534ef12 (2026-12-22) fix(grants): strict closed checkpoint shape, discard instead of throwing on load (C9-03, GUB-012) (#294)

## GUB-013 (5 commits)

- f04053fa569e (2026-12-15) docs(runtime): P8 hot-file pointers and GUB-013 next gated front (trilha-b human-gub005-gate-p8)
- 24c5c4d73328 (2026-12-17) test(authz): pin gateway vectors beyond X1-X12, record sparse/coercion findings as open (C6-19, GUB-013) (#196)
- 20de6468e276 (2026-12-23) docs(auth): map grants/vault CLI commands to AuthorizationGateway decisions (AG-17, GUB-013) (#318)
- 1f73d9c10672 (2026-12-23) feat(auth): connect AuthorizationGateway to DurableConnectorGrantStore and FileSecretVault (AG-18, GUB-013) (#320)
- de094d70cffd (2026-12-23) feat(auth): enforce bound single-use L3/L4 human approval and forbid agent approvers (AG-19, GUB-013) (#321)

## GUB-014 (9 commits)

- f3d013a01a85 (2026-12-15) feat(route): deterministic local capability and budget resolution (GUB-014, front 50) (#77)
- 33ba7f49e0f6 (2026-12-15) feat(route): persist local declared-ceiling budget reservation (GUB-014, front 57) (#89)
- 9e183af38af4 (2026-12-15) feat(route): explicit auditable local release of declared-ceiling reservation (GUB-014, front 59) (#93)
- d89603dbc977 (2026-12-15) feat(route): auditable partial consumption of declared-ceiling reservation (GUB-014, front 61) (#96)
- b867f23b442c (2026-12-15) feat(route): read-only projection of the declared ceiling (GUB-014, front 67) (#103)
- 6ebfbc19fe61 (2026-12-15) test(budget): offline chaos suite over persisted route reservations (GUB-014/GUB-017, front 76) (#115)
- 338f561463a7 (2026-12-16) feat(route): deterministic TTL expiry for budget reservations (GUB-014, front 99) (#140)
- 74415131a203 (2026-12-16) feat(route): auditable local refund of budget consumption (GUB-014, front 100) (#141)
- a1ba2cbc6102 (2026-12-16) feat(coherence): read-only cross-coherence diagnostic across plans, bridge links, route budget and Event Ledger (GUB-014/GUB-015/GUB-017, front 102) (#159)

## GUB-015 (13 commits)

- 80d2c46370ac (2026-12-15) feat(bridge): read-only local brief composing published artifacts (GUB-015, front 53) (#81)
- 7542e83c7da0 (2026-12-15) feat(bridge): auditable local work request record (GUB-015, front 62) (#97)
- 412d400107fe (2026-12-15) feat(bridge): read-only producer listing of addressed local work requests (GUB-015, front 63) (#98)
- 24baa79a5420 (2026-12-15) feat(bridge): producer decision over local work request (GUB-015, front 65) (#100)
- 01573cfb0ca4 (2026-12-15) feat(bridge): leader draft plan from accepted work request (GUB-015, front 66) (#102)
- 45d42db213e6 (2026-12-15) feat(bridge): producer comment on local work request (GUB-015, front 68) (#104)
- 897d9e55c947 (2026-12-15) feat(bridge): read local work request comments by exact pair (GUB-015, front 69) (#105)
- dba25eab2257 (2026-12-15) feat(bridge): read local work request decision by exact pair (GUB-015, front 70) (#106)
- 2adbb3fad484 (2026-12-15) feat(bridge): read local work request plan link by exact pair (GUB-015, front 71) (#107)
- e121c97fa59e (2026-12-15) test(bridge): offline chaos suite for persisted work-request listings (GUB-015/GUB-017, front 72) (#109)
- 2b6bdcd2bb1f (2026-12-16) test(bridge): offline chaos suite over published artifacts (GUB-015/GUB-017, front 89) (#128)
- 3fb8ba5811c2 (2026-12-16) fix(workspace): context selection shape before discovery + inode recheck (GUB-015/GUB-017, front 96) (#135)
- 66917811fc81 (2026-12-16) feat(bridge): deterministic TTL expiry for work requests (GUB-015, front 101) (#143)

## GUB-016 (15 commits)

- 07cb14365536 (2026-12-16) docs(control-plane): remote control plane design and ADR-0041 (GUB-016 slice 1) (#142)
- 739236e31c71 (2026-12-16) feat(control-plane): fenced leases, event journal and bounded stream (GUB-016 slice 2a) (#144)
- f07a65d16088 (2026-12-17) test(control-plane): pin lease/journal/frame boundary and replay vectors, record direct-surface findings as open (C6-22, GUB-016) (#199)
- 33ed84697790 (2026-12-17) feat(control-plane): implement ADR-0052 process lock Phases 1-2 and Phase 3 guard (GUB-016) (#240)
- be5e25a128da (2026-12-22) feat(control-plane): signed worker enrollment invites and key proof (AG-01, GUB-016) (#290)
- d0bc1d10d662 (2026-12-22) feat(control-plane): WorkerRegistry by Event Ledger replay (AG-02, GUB-016) (#291)
- 13ab18802dd4 (2026-12-22) feat(control-plane): signed worker request authentication with replay protection (AG-03, GUB-016) (#293)
- eaad28241e4b (2026-12-22) feat(control-plane): worker-lease compatibility and immediate expiry on revoke (AG-04, GUB-016) (#295)
- db03c16d132f (2026-12-22) fix(control-plane): fail-closed death probe, clock validation and steal-guard identity (C9-04, GUB-016) (#296)
- dda56c2a53e2 (2026-12-23) test(control-plane): Fatia 2b chaos matrix A1-A3/A9, nonce-race fix, and docs/55 update (AG-05, GUB-016) (#297)
- dd8847e07c35 (2026-12-23) docs(adr): ADR-0057 Fatia 3 loopback HTTP CP (node:http), v1 routes and spool (AG-06, GUB-016) (#298)
- dd8cae1b472c (2026-12-23) feat(control-plane): loopback-only HTTP server guarded by ADR-0052 lock (AG-07, GUB-016) (#301)
- 5c18da0e1feb (2026-12-23) feat(control-plane): v1 worker HTTP API routes over registry, leases and journal (AG-08, GUB-016) (#303)
- 3dc8d1ad4147 (2026-12-23) feat(control-plane): loopback worker HTTP client with durable spool and reconnect (AG-09, GUB-016) (#305)
- 618368f26bc3 (2026-12-23) test(control-plane): multi-process fake worker e2e over loopback (AG-10, GUB-016 Fatia 3) (#306)

## GUB-017 (170 commits)

- 6b9112fd696c (2026-12-15) feat(ledger): add read-only ledger list filters (GUB-017) (#50)
- 3f105b1e46a5 (2026-12-15) feat(runtime): add read-only runtime list workspace filter (GUB-017 slice) (front 32) (#56)
- e02d1815cf07 (2026-12-15) feat(runner): add read-only runner runs workspace filter (GUB-017 slice) (front 33) (#57)
- 005a23cd995d (2026-12-15) feat(gate): add read-only gate checks workspace filter (GUB-017 slice) (front 34) (#58)
- 8c48352a83ea (2026-12-15) feat(review): add read-only review history workspace filter (GUB-017 slice) (front 35) (#59)
- 8e21bb139d87 (2026-12-15) feat(runner): add read-only runner profiles without creating state (GUB-017 slice) (front 38) (#63)
- fa3524f9edc1 (2026-12-15) feat(runner): read-only runner doctor without creating state (GUB-017 slice, front 39) (#64)
- 8702890e17f6 (2026-12-15) feat(ledger): read-only ledger verify without creating state (GUB-017 slice, front 40) (#65)
- b571a186b5f9 (2026-12-15) feat(ledger): read-only ledger summary without creating state (GUB-017 slice, front 41) (#66)
- b2a38a2a0cc1 (2026-12-15) feat(ledger): read-only ledger freshness without creating state (GUB-017 slice, front 42) (#68)
- 6433c1bf563a (2026-12-15) feat(ledger): read-only ledger list without creating state (GUB-017 slice, front 43) (#69)
- 7853b25636ba (2026-12-15) feat(report): read-only report show without creating state (GUB-017 slice, front 44) (#70)
- f9ffb17587ef (2026-12-15) feat(review): read-only review show without creating state (GUB-017 slice, front 45) (#72)
- 3bc5a58a93cd (2026-12-15) feat(runtime): read-only runtime status without creating state (GUB-017 slice, front 47) (#74)
- 2d48cde3bcfd (2026-12-15) feat(ledger): read-only audit gaps diagnostic (GUB-017, front 52) (#80)
- c1d0558b9d84 (2026-12-15) feat(ledger): read-only correlation trace over verified events (GUB-017, front 54) (#83)
- ea7a32e3fd04 (2026-12-15) feat(alerts): local operational alerts composing recovery gaps and freshness (GUB-017, front 55) (#85)
- 2c2d58e39bfc (2026-12-15) feat(runtime): aggregated worker-reported cost report (GUB-017, front 60) (#95)
- ec0ed5cc9d5e (2026-12-15) test(contracts): strict contracts/docs/src conformance suite (GUB-017, front 73) (#111)
- 4f91c5a3c5b6 (2026-12-15) feat(observability): --output json in doctor and ledger diagnostics (GUB-017, front 74) (#113)
- e2604dce9342 (2026-12-15) feat(observability): --output json for remaining read-only diagnostics (GUB-017, front 75) (#114)
- d6b811eec8ec (2026-12-16) test(ledger): offline chaos suite over persisted Event Ledger (GUB-017, front 83) (#122)
- 39f714802057 (2026-12-16) test(workspace): offline chaos suite over persisted project config and workspace registry (GUB-017, front 87) (#126)
- 6fb162f25971 (2026-12-16) test(catalogs): offline chaos suite over remaining YAML catalogs (GUB-017, front 88) (#127)
- c6cbe2241889 (2026-12-16) fix(cli): fail-closed --output/option conformance for read-only commands (GUB-017, front 90) (#129)
- f605d6815841 (2026-12-16) test(cli): HELP conformance, remaining exit paths and skill-tree chaos (GUB-017/GUB-011, front 91) (#130)
- 53cedce2665c (2026-12-16) fix(cli): fail-closed option conformance for local writers (GUB-017, front 92) (#131)
- d627256b3617 (2026-12-16) feat(cli): composed read-only status and connector JSON projection (GUB-017, front 93) (#132)
- a740f3aa0feb (2026-12-16) fix(cli): writers fail closed on missing entity without creating state (GUB-017, front 95) (#134)
- 0754e0ec2772 (2026-12-16) test(cli): reverify eligible local layers item by item (GUB-017, front 97) (#136)
- a87c6d5a05de (2026-12-16) fix(ledger): deterministic orphan-lock recovery for R5/R3 flake (GUB-017, front 98) (#138)
- 083deeea3fe8 (2026-12-17) fix(cli): governance writers fail on missing file/entity before creating state (C4-4, GUB-017) (#172)
- 0b9796f7c1b4 (2026-12-17) feat(coherence): cross-check agents, routines, memory and delegation references (C4-5, GUB-017) (#173)
- b2981ee17e40 (2026-12-17) test(cli): fix status-rich flake by checking ages against each report clock (C5-1, GUB-017) (#174)
- 65f80300cac6 (2026-12-17) fix(cli): second-order governance refusals fail before creating state (C5-2, GUB-017) (#175)
- b81411040619 (2026-12-17) fix(records): fail closed on child-directory traversal and stateful id patterns (C6-01, GUB-017) (#178)
- 17eb662f7c40 (2026-12-17) fix(audit): stable failure on impossible gap-diagnostic inputs, forged-event chaos (C6-02, GUB-017) (#179)
- 6ea317de8120 (2026-12-17) fix(ledger): stable failure on impossible trace inputs, forged-record chaos (C6-03, GUB-017) (#180)
- a1fd5c823992 (2026-12-17) fix(recovery): stable failures without raw OS errors, direct inspection surface (C6-04, GUB-017) (#181)
- a821c1828e93 (2026-12-17) fix(cost): fail closed on coerced fields and overflowing totals, canonical sums (C6-05, GUB-017) (#182)
- d1b51c4c950e (2026-12-17) fix(alerts): fail closed on malformed alert inputs, canonical ordering in ties (C6-06, GUB-017) (#183)
- caff61d76103 (2026-12-17) fix(prompt): fail closed on malformed/hostile prompt inputs, no credential paths or forged sections (C6-07, GUB-017) (#184)
- 994081e03fd8 (2026-12-17) fix(routines): serialize ticks per instance, illegible open tasks fail as failed runs, stable clock errors (C6-08, GUB-017) (#185)
- 133f9cb48085 (2026-12-17) fix(routines): fail closed on impossible guard inputs, exact catch-up bounds, calendar-wide agent interval scan (C6-09, GUB-017) (#186)
- f90b2ac3918d (2026-12-17) fix(bridge): fail closed on coerced statuses, forged self-grants and raw OS errors in access policy (C6-10, GUB-017) (#187)
- ecd219e2012a (2026-12-17) fix(plan): fail closed on forged evaluations, sparse arrays and raw loader errors (C6-11, GUB-017) (#188)
- 5889d23836fd (2026-12-17) fix(skills): fail closed on sparse arrays, coerced enums and raw loader errors (C6-12, GUB-017) (#189)
- 5ecf4abaa268 (2026-12-17) fix(review): fail closed on forged evidence, unknown gate status and raw loader errors (C6-13, GUB-017) (#190)
- 2e9871ff06ee (2026-12-17) fix(context): fail closed on impossible workspace-context inputs and raw root errors (C6-14, GUB-017) (#191)
- 25a4de9dde39 (2026-12-17) fix(coherence): fail closed on impossible diagnostic inputs, stable PT errors, no coerced projections (C6-15, GUB-017) (#192)
- 6fe0e6a4efb1 (2026-12-17) fix(cli): fail closed on unknown governance commands, malformed args and coerced scalars in pre-validation (C6-16, GUB-017) (#193)
- 5ce8c820c20e (2026-12-17) docs(help): align HELP, README and contracts for post-Frente-91 commands (C6-17, GUB-017) (#194)
- 10e0ed69d879 (2026-12-17) docs(status): sync backlog and project management with Layers 3-6 deliveries (C6-18, GUB-017) (#195)
- cf67a0859a24 (2026-12-17) fix(worktree): fail closed on coerced identities, invalid clock and raw OS errors (C7-01, GUB-017) (#202)
- ae9471ed528b (2026-12-17) fix(discovery): fail closed on forged identity, sparse sources, raw root errors and control-byte titles (C7-02, GUB-017) (#203)
- 6925c26ed17b (2026-12-17) fix(supervisor): fail closed on forged deps, clock, delegate results and concurrent ticks (C7-03, GUB-017) (#204)
- 33f9c7eac3c5 (2026-12-17) fix(gates): fail closed on hostile check_id traversal, sparse registry, filter coercion and raw OS errors (C7-04, GUB-017) (#205)
- 9c8ba1353738 (2026-12-17) fix(reports): fail closed on forged direct inputs, coerced kind and raw OS/git errors (C7-05, GUB-017) (#206)
- 492b26e57a9b (2026-12-17) fix(review): fail closed on leaked request extras, coerced identities/severity/status, raw OS errors and concurrent double-advance (C7-06, GUB-017) (#207)
- 603bd5748f2e (2026-12-17) fix(bridge): fail closed on coerced enums, sparse collections, raw OS/TypeErrors and link-window race (C7-07, GUB-017) (#208)
- a2a99f4f1e63 (2026-12-17) fix(route-budget): fail closed on coerced ids, raw TypeErrors and temporally impossible histories (C7-08, GUB-017) (#209)
- b016e2fdebb3 (2026-12-17) fix(scheduler): fail closed on sparse envelopes, coerced ids/status, raw OS errors and concurrent overwrite (C7-09, GUB-017) (#210)
- be7ed1161e52 (2026-12-17) fix(routing): fail closed on sparse catalogs, forged routes/candidates and raw loader errors (C7-10, GUB-017) (#211)
- b41562a55320 (2026-12-17) fix(skill): fail closed on impossible inputs, raw OS errors, escaping sensitive names and pin exact limits (C7-11, GUB-017) (#212)
- 785932783fbf (2026-12-17) fix(runtime-session): fail closed on coerced ids/status, raw TypeErrors/OS errors, sparse chains and forged lock operations (C7-12, GUB-017) (#213)
- b244d2a6a076 (2026-12-17) fix(routines): fail closed on coerced keys/actors, raw Intl/Date errors, forged recorders, live-state aliasing and cross-workspace replay (C7-13, GUB-017) (#214)
- de68a70ae570 (2026-12-17) fix(agents): fail closed on live-state aliasing, coerced ids/currency/actor, raw TypeErrors and NaN cost slipping the ceiling (C7-14, GUB-017) (#215)
- f5c96557296f (2026-12-17) fix(ledger): fail closed on coerced identities poisoning the ledger, raw TypeErrors/OS paths and freshness ties (C7-15, GUB-017) (#216)
- 943f9aa16d5d (2026-12-17) fix(scheduler): recover orphaned task locks deterministically when owner pid is provably dead (C7-16, GUB-017) (#217)
- 747ebed46a20 (2026-12-17) fix(scheduler): empty task lock recovered deterministically, lock never born empty via link publish (C7-17, GUB-017) (#218)
- 9f081af8d32c (2026-12-17) fix(discovery): double-read reconference so in-place writers never inventory mixed bytes (C7-18, GUB-017) (#219)
- e70e47e66771 (2026-12-17) fix(cli): never surface raw OS/YAML errors, absolute paths or probe commands to the user (C7-19, GUB-017) (#220)
- 823f2cd4fdad (2026-12-17) docs(quality-gates): sync docs/23 with the existing independent reviewer registry that already ships (C7-20, GUB-017) (#221)
- 825b62ab75b0 (2026-12-17) docs(adr): sync ADR-0013 with the implemented read-only review content step (C7-21, GUB-017) (#222) (#222)
- 6855aaec3c2a (2026-12-17) docs(retry): sync docs/40 §4.6 — local auto-retry already ships (C7-22, GUB-017) (#223)
- 1bf467694888 (2026-12-17) docs(adr): propose local-record transaction with write-ahead intent journal (C7-23, GUB-017) (#224)
- a84d3aad72e0 (2026-12-17) docs(adr): propose vault master-key rotation design (C7-24, GUB-017) (#225)
- c20bd766dae1 (2026-12-17) docs(adr): propose incremental index design for grants sync() (C7-25, GUB-017) (#226)
- 35cae3c11f4a (2026-12-17) docs(adr): propose control-plane process lock design (C7-26, GUB-017) (#227)
- 46caa282ebce (2026-12-17) docs(adr): propose producer identity and clock-skew design for the Context Bridge (C7-27, GUB-017) (#228)
- 73a482484f6b (2026-12-17) fix(sandbox): tolerate ESRCH when a process dies during the /proc baseline scan (C7-28, GUB-017) (#229)
- d88664eecb85 (2026-12-17) docs(handoff): register src coverage inventory, lowest 15 (C7-29, GUB-017) (#230)
- 62aa963ece11 (2026-12-17) test(docs): verify every command cited in README/CONTRIBUTING/docs13 against HELP and a temp project (C7-30, GUB-017) (#231)
- e5e4fc4a2b9e (2026-12-17) test(help): pin HELP conformance for every command — inventory, required options, dispatch and --output yaml (C7-31, GUB-017) (#232)
- 724f215b1590 (2026-12-17) docs(handoff): AUTO inventory with evidence, 4 items; C7-32 verified under 300 KB (C7-INV, GUB-017) (#233)
- 4e66efe167b9 (2026-12-17) fix(ledger): recover empty ledger lock deterministically via link publish (AUTO-01, GUB-017) (#234)
- 9b7f80f6073a (2026-12-17) fix(scheduler): publish new task plans via atomic link, no cross-process overwrite (AUTO-02, GUB-017) (#235)
- cda1d1b5eb33 (2026-12-17) fix(sandbox): wrap raw /proc root listing errors in stable PT message (AUTO-03, GUB-017) (#236)
- a734f78fb254 (2026-12-17) test(worktree): pin AUTO-04 uncovered branches directly; module coverage 87.75% to 96.58% (GUB-017) (#237)
- 08717b9de199 (2026-12-17) docs(adr): mark ADR-0048 to ADR-0053 accepted by operator; scope Camada 8 implementation (C8-00, GUB-017) (#238)
- f5cf404fe470 (2026-12-17) feat(journal): add ADR-0049 intent journal for plan+ledger pair (C8-01, GUB-017) (#239)
- 225ce403db39 (2026-12-17) feat(transaction): ordered plan+ledger protocol with intent journal (C8-02, GUB-017) (#241)
- 2d3c585c45c0 (2026-12-17) feat(transaction): deterministic crash recovery for plan+ledger pair (C8-03, GUB-017) (#243)
- 734c2257bbae (2026-12-18) feat(transaction): quarantine corrupt journals fail-closed (C8-04, GUB-017) (#246)
- 1b7a4a2c6ad4 (2026-12-18) test(transaction): chaos suite per crash window and cross-process races (C8-05, GUB-017) (#247)
- e6c3703dd436 (2026-12-18) feat(transaction): journal retention with hash-verified auditable pruning (C8-06, GUB-017) (#249)
- 16a2474dc479 (2026-12-18) feat(bridge): ADR-0053 Fase 0 — par declarado×local, classes clock_* e producer_unverified (C8-25..C8-27, GUB-017) (#251)
- 935a451617dd (2026-12-18) feat(bridge): ADR-0053 Fase 1 — producer_id declarado no bridge e no ledger (C8-28..C8-30, GUB-017) (#252)
- 9ff56b7d043e (2026-12-18) docs(handoff): inventory AUTO no. 2 with evidence, re-measured coverage incl. Layer 8 modules (C8-INV, GUB-017) (#256)
- 3d96ff8442ac (2026-12-18) fix(locks): close wx->writeFile window in runner/supervisor/worktree locks via link publish (AUTO-05, GUB-017) (#257)
- 3c6349360b60 (2026-12-18) fix(worktree): rollback deletes branch created by this call (AUTO-06, GUB-017) (#258)
- e8bb19ca1a03 (2026-12-18) fix(flakes): deterministic R5/R3 kill window via spawn gate; probe never throws (AUTO-07, GUB-017) (#259)
- 7fb7c57a7e5a (2026-12-18) test(control-plane-lock): pin uncovered branches directly, tests only (AUTO-08, GUB-017) (#260)
- 5b22764a9ea6 (2026-12-18) test(delegation): pin uncovered branches of auto-dispatch directly, tests only (AUTO-09, GUB-017) (#261)
- 42fb94e7b4b8 (2026-12-18) test(transaction): pin uncovered branches of local-record-transaction directly, tests only (AUTO-10, GUB-017) (#262)
- 5f4f8faebd02 (2026-12-18) test(transaction): pin uncovered branches of task-transition-transaction directly, tests only (AUTO-11, GUB-017) (#263)
- 9eb2ffa90a3e (2026-12-18) test(execution-report): pin uncovered branches directly, tests only (AUTO-12, GUB-017) (#264)
- cd0b42678e1d (2026-12-18) test(workspace-discovery): pin uncovered branches directly, tests only (AUTO-13, GUB-017) (#265)
- 89cd33aa3623 (2026-12-18) docs(handoff): AUTO inventory no. 3 with evidence (C8-INV, GUB-017) (#266)
- cce5d899d06a (2026-12-18) test(durable-grants): pin uncovered branches directly, tests only (AUTO-14, GUB-017) (#267)
- 67f5d957ba07 (2026-12-18) test(runtime-session): pin uncovered branches directly, tests only (AUTO-15, GUB-017) (#268)
- 4878d1d20c32 (2026-12-18) test(control-plane-lock): eliminate Fase 2 flake via observable synchrony, tests only (AUTO-16, GUB-017) (#269)
- 29c1a1caf90a (2026-12-18) test(runtime): second probe failure in S12/E12 becomes honest skip, tests only (AUTO-17, GUB-017) (#270)
- cf30aa8164f8 (2026-12-18) test(runtime): pin uncovered branches of runtime-adapter directly, tests only (AUTO-18, GUB-017) (#271)
- efadd9dadf6f (2026-12-18) test(bridge): pin uncovered branches of context-bridge-work-request directly, tests only (AUTO-19, GUB-017) (#272)
- 15bebc9d6b9d (2026-12-18) test(vault): pin uncovered branches of file-secret-vault directly, tests only (AUTO-20, GUB-017) (#273)
- 95dac15a6843 (2026-12-18) test(recovery,gates): pin uncovered branches of recovery-inspection and gate-registry directly, tests only (AUTO-21, GUB-017) (#274)
- 334e9a382282 (2026-12-18) test(orgview): pin uncovered branches of organization-view directly, tests only (AUTO-22, GUB-017) (#275)
- 75adbc4f2641 (2026-12-18) test(cli): pin uncovered dispatch/error branches of cli.ts directly, tests only (AUTO-23, GUB-017) (#276)
- f8c2ff086fe6 (2026-12-18) docs(handoff): AUTO inventory no. 4 with evidence (C8-INV, GUB-017) (#277)
- 3f0f7adb92f9 (2026-12-18) test(sandbox): pin uncovered branches of sandbox-runner directly, tests only (AUTO-24, GUB-017) (#278)
- 06040aa7b469 (2026-12-18) test(ledger): pin uncovered branches of event-ledger directly, tests only (AUTO-25, GUB-017) (#279)
- 44badd09efa5 (2026-12-18) test(runtime-session): pin uncovered branches directly, tests only (AUTO-26, GUB-017) (#280)
- fba6164e0ef8 (2026-12-18) test(worktree-manager): pin uncovered branches directly, tests only (AUTO-27, GUB-017) (#281)
- 9a94f2e0583c (2026-12-18) test(supervisor): pin uncovered branches of backoff supervisor directly, tests only (AUTO-28, GUB-017) (#282)
- 06fdb33f7170 (2026-12-18) test(route-budget): pin uncovered branches of route-budget-reservation directly, tests only (AUTO-29, GUB-017) (#283)
- 8dd9c5548eff (2026-12-18) test(bridge-access): pin uncovered load-error branches directly, tests only (AUTO-30, GUB-017) (#284)
- 5f89657242a6 (2026-12-18) test(review): pin uncovered branches of review-adapter directly, tests only (AUTO-31, GUB-017) (#285)
- 7001d8b08357 (2026-12-18) test(task-scheduler): pin uncovered branches of task-scheduler directly, tests only (AUTO-32, GUB-017) (#286)
- 86115117236a (2026-12-18) test(flakes): eliminate -cov timing flakes via observable sync, tests only (AUTO-33, GUB-017) (#287)
- 79d18e90320d (2026-12-23) fix(journal): serialize terminal intent rewrites and validate transactions directory (C9-05, GUB-017) (#299)
- 644a685159fc (2026-12-23) fix(producer-clock): fail closed on invalid declared producer and ambiguous declared instants (C9-06, GUB-017) (#300)
- e0f10f9c349d (2026-12-23) test(cli): pin --help and stable-error golden before CLI modularization (C9-09, GUB-017) (#307)
- ce63a80211a1 (2026-12-23) refactor(cli): extract plan/task commands into src/commands (C9-10, GUB-017) (#309)
- 042498b19f27 (2026-12-23) refactor(cli): extract worktree/gate/review/integration commands into src/commands (C9-11, GUB-017) (#311)
- c838021db7c9 (2026-12-23) refactor(cli): extract runner/runtime/recovery commands into src/commands (C9-12, GUB-017) (#313)
- c9b9248bc7ab (2026-12-23) refactor(cli): extract ledger/alerts/doctor/status/report commands into src/commands (C9-13, GUB-017) (#316)
- fc2d5255613c (2026-12-23) refactor(cli): extract connector/bridge commands into src/commands (C9-14, GUB-017) (#319)
- 44ea78e6f23f (2026-12-23) refactor(cli): extract governance dispatch into src/commands (C9-15, GUB-017) (#322)
- d565d88717cf (2026-12-23) refactor(cli): extract routineCommand into src/commands (C9-16, GUB-017) (#324)
- a3d5290f01ff (2026-12-23) refactor(cli): extract briefing/org-view/coherence/workspace/skill/route/init commands (C9-17, GUB-017) (#325)
- a6cd6be9772f (2026-12-23) refactor(cli): reduce src/cli.ts to dispatch and shared parser only (C9-18, GUB-017) (#326)
- 6e5658674fcb (2026-12-23) perf(test): measure per-file test durations and record slowest 15 (C9-19, GUB-017) (#327)
- 678c9d12280a (2026-12-23) perf(test): speed up runtime-recovery and published-artifacts-chaos (C9-20, GUB-017) (#328)
- e489db3634ed (2026-12-23) perf(test): speed up runtime-restart and task-lock-recovery (C9-21, GUB-017) (#329)
- 2599fb9abd1b (2026-12-23) perf(test): speed up gate-review-chaos and remaining-catalogs-chaos (C9-22, GUB-017) (#330)
- 8636d7a8478c (2026-12-23) test: end-to-end main path with fake runtime (C9-23, GUB-017) (#332)
- 1e2c29cc8e30 (2026-12-23) docs(operator): add operator guide with executed examples for briefing/org-view/vault/delegation/coherence (C9-26, GUB-017) (#335)
- 13cb962387cf (2026-12-23) docs(changelog): generate CHANGELOG.md from git log grouped by GUB (C9-27, GUB-017) (#336)
- 943e80662c6d (2026-12-23) fix(cli): resolve installed bin symlink and ship only dist in the tarball (C9-28, GUB-017) (#337)
- c7fe180c79f9 (2026-12-23) docs(management): record Layer 9 results in docs/25 and docs/11, verify handoff under 300KB (C9-29, C9-30, GUB-017) (#338)
- 1ffe998bc70a (2026-12-23) docs(inventory): create first Layer 9 AUTO inventory AUTO-34..40 with evidence (C9-INV, GUB-017) (#339)
- d4128154a674 (2026-12-23) test: accelerate execution-report-chaos and runtime-effect-identity suites (AUTO-34, GUB-017) (#340)
- 10cb71a0837f (2026-12-23) test: eliminate sandbox-runner-cov abort flake via spawn-gated abort (AUTO-35, GUB-017) (#341)
- 855b2f70b8d1 (2026-12-23) test: eliminate lock-wx-window flakes under load (AUTO-36, GUB-017) (#342)
- 602145124ab2 (2026-12-23) fix(delegation): close C9-01 residuals c/d/e in auto-dispatch replay, batch audit, refusal dedup and blocked projection (AUTO-37, GUB-017) (#343)
- 34f081704eec (2026-12-23) fix(packaging): exclude dist/test from tarball via files negation and pin it in the smoke test (AUTO-38, GUB-017) (#345)
- ad2b6ae624ef (2026-12-23) feat(execution-report): persist validated worktree_path as schema v2 with v1 reading preserved (AUTO-39, GUB-017) (#346)
- f98945187294 (2026-12-23) refactor(cli-governance): extract agent/memory/vault/ceo/delegation handlers to src/commands verbatim under the C9-09 golden (AUTO-40, GUB-017) (#347)
- 1a62ac219a00 (2026-12-23) docs(inventory): create second Layer 9 AUTO inventory AUTO-41..47 with evidence (C9-INV, GUB-017) (#348)
- a8f76e398a6d (2026-12-23) fix(supervisor): recheck transient link window in life-lock read, persistent hardlink stays fail-closed (AUTO-41, GUB-017) (#349)
- cd1cbe67d56b (2026-12-23) test: accelerate route-budget-chaos via shared fixture, cli.test.ts verified without removable cause (AUTO-42, GUB-017) (#350)
- b1e86657daa7 (2026-12-23) test: accelerate context-bridge-chaos via shared fixture and runtime-real-bridge via stable unknown lock (AUTO-43, GUB-017) (#351)
- 0cdc3df978e9 (2026-12-23) test: accelerate runner-runs-chaos via shared fixture, supervisor and adapter-cov verified without removable cause (AUTO-44, GUB-017) (#352)
- 037319e9d50e (2026-12-23) test: eliminate main-path-e2e isolation probe flake with probe-gated bounded retry (AUTO-45, GUB-017) (#353)
- 29257913eff1 (2026-12-23) test: accelerate published-artifacts-chaos via shared fixture with single distributed healthy pass (AUTO-46, GUB-017) (#354)
- 812a0939a4f2 (2026-12-23) docs(cli): sync extraction map in docs/13 with post-AUTO-40 state (AUTO-47, GUB-017) (#355)
- 3244d9c150b1 (2026-12-23) docs(inventory): create third Layer 9 AUTO inventory AUTO-48..50 with fresh evidence (C9-INV, GUB-017) (#356)
- 85fb60d5f84b (2026-12-23) docs(governance): sync docs/57 section 11 with src/commands/routine.ts home (AUTO-48, GUB-017) (#357)
- 3887f73b7f5b (2026-12-23) test: accelerate cli-cov via shared template with same-root restore (AUTO-49, GUB-017) (#358)

## GUB-018 (8 commits)

- db061eef1a41 (2026-12-16) feat(routines): tenant-timezone schedule and routine guards (GUB-018/GUB-022 slice 1) (#148)
- 0db546de2859 (2026-12-16) feat(agents): durable agent roster and governed delegation (GUB-018/GUB-019 slice 1) (#151)
- 67fc982a229b (2026-12-16) feat(agents): single execution prompt builder and optional task.prompt (GUB-018 slice 2) (#152)
- e6bc6b30dfe9 (2026-12-16) feat(agents): partitioned agent memory (GUB-018/GUB-019 slice 3) (#154)
- 5bcd11008de0 (2026-12-16) feat(cli): gubern agent and gubern routine governance commands (GUB-018/GUB-022) (#155)
- 52c9db0cf19d (2026-12-16) feat(agents): tasks assigned to an agent run as that agent (GUB-018/GUB-019 slice 4) (#163)
- 622638aefa06 (2026-12-16) feat(agents): CEO conversation and agent memory in the runtime prompt (GUB-018 slice 5) (#164)
- cb998baa305d (2026-12-16) docs(agents): record the real CEO conversation proof on firmvs (GUB-018 slice 5) (#166)

## GUB-019 (7 commits)

- 251f750322f3 (2026-12-16) feat(cli): gubern memory write/show/remove for the sponsoring owner (GUB-019) (#157)
- e38df13e11fa (2026-12-16) feat(agents): delegation proposals from running agents (GUB-019, ADR-0047) (#167)
- 7ef058b9a28e (2026-12-16) docs(agents): record the real delegation proof on firmvs (GUB-019) (#168)
- ed053cb787b2 (2026-12-17) test(agents): offline chaos re-probe over persisted delegation/assignment state (C5-3, GUB-019/GUB-017) (#176)
- 63cfcca85f71 (2026-12-17) docs(agents): design proposed for automatic execution of approved delegation children (C5-4, GUB-019, ADR-0048) (#177)
- 4058ad47b10c (2026-12-22) fix(delegation): honor documented kill-switch env and refuse when parent plan is missing (C9-01, GUB-019) (#289)
- 828801014272 (2026-12-22) feat(delegation): owner-host dispatch subcommand for ADR-0048 stage 1 (GUB-019) (#288)

## GUB-020 (2 commits)

- 7d5d79dbb358 (2026-12-18) feat(org-view): GUB-020 local read-only organization view with static HTML (C8-38..C8-43, GUB-017) (#254)
- da210dd83886 (2026-12-23) fix(org-view): fail closed on forged records, ambiguous instants, impossible freshness and hardlinked output (C9-08, GUB-020) (#304)

## GUB-022 (5 commits)

- 2c1a9172ba36 (2026-12-16) feat(routines): durable routine registry and firing engine (GUB-022 slice 2) (#149)
- 0ccac3579df6 (2026-12-16) feat(routines): signed webhook trigger (GUB-022 slice 3) (#150)
- bf07934b4d75 (2026-12-16) feat(routines): routine firing loop inside the local supervisor (GUB-022 slice 5) (#156)
- 8cb8c5badc64 (2026-12-16) feat(routines): gubern routine serve, the loopback webhook endpoint (GUB-022 slice 6) (#160)
- 4d2b76d036bf (2026-12-23) feat(routine): wire default webhook vault to FileSecretVault with fail-closed fallback (AG-14, GUB-022) (#314)

## GUB-023 (4 commits)

- a18652f6e740 (2026-12-18) feat(briefing): GUB-023 local read-only executive briefing with sources (C8-31..C8-37, GUB-017) (#253)
- dd33c2ac4a29 (2026-12-23) fix(briefing): fail closed on forged records, ambiguous instants and impossible alert counters (C9-07, GUB-023) (#302)
- 64c8c66286b7 (2026-12-23) feat(briefing): versioned operator-defined local goals format and strict validator (AG-15, GUB-023) (#315)
- ad18209474f5 (2026-12-23) feat(briefing): project operator goal progress with source, as_of and empty-state honesty (AG-16, GUB-023) (#317)

## sem GUB no assunto (134 commits)

- c46a432f8141 (2026-12-12) docs: establish GUBERN architecture baseline
- 55d382fcd17d (2026-12-12) feat(cli): bootstrap local GUBERN planning CLI
- 95f5db617505 (2026-12-12) feat(office): define executive Office and inspect workspaces
- 1d6131392ac8 (2026-12-12) feat(office): model tourism and SaaS commercial fronts
- 0b579856a6ff (2026-12-12) feat(audit): add local hash-chained Event Ledger
- 0554207edbfe (2026-12-12) feat(execution): add managed Git worktrees per task
- 2374e3ddc7ca (2026-12-12) feat(tasks): durable lifecycle and dependency-aware local queue
- f8591447c12c (2026-12-12) feat(runner): Linux sandboxed static-profile execution
- a67439d8b3b2 (2026-12-12) feat(runtime): sandboxed NDJSON runtime adapter
- 3ed7e26438b3 (2026-12-12) docs(mundo-das-dunas): define ERP domain and integration contract
- 078cb6d3686d (2026-12-12) docs: index Mundo das Dunas integration contract
- 95c6b590ad5d (2026-12-12) docs(backlog): expand tourism workspace contract
- c8f58e1f2463 (2026-12-12) docs(integration): separate commands from business events
- f38b798a7038 (2026-12-12) feat(gates): add local deterministic quality gate registry
- 36e5cceb4410 (2026-12-12) feat(reports): add metadata-only worktree change reports
- 035d6a0c4093 (2026-12-12) docs(project): add local management and contribution rules
- 73d9e3303d94 (2026-12-12) feat(review): add isolated read-only reviewer protocol
- 73f66021de3c (2026-12-12) feat(skills): add workspace-scoped metadata registry
- eae423c88b48 (2026-12-12) Merge pull request #10 from maurilio-vilela/feat/gub-009-gate-registry
- 3e797b3c8bce (2026-12-12) feat(skills): verify installed skill content digests
- 84b08a44965a (2026-12-12) Merge pull request #11 from maurilio-vilela/feat/gub-011-skill-integrity
- 562707592271 (2026-12-12) feat(connectors): add workspace-scoped metadata catalog
- 93ce44b5f27b (2026-12-12) Merge pull request #12 from maurilio-vilela/feat/gub-012-connector-catalog
- db9f15b99f2f (2026-12-12) feat(routing): validate logical model route catalog
- b19b79bc82f7 (2026-12-12) Merge pull request #13 from maurilio-vilela/feat/gub-014-routing-catalog
- 4352c3fc06f4 (2026-12-12) feat(ledger): add payload-free local summary
- 9b060c6635b1 (2026-12-12) Merge pull request #14 from maurilio-vilela/feat/gub-017-ledger-summary
- 30178a362ec2 (2026-12-12) feat(ledger): track source provenance and freshness
- b767e7a6133a (2026-12-12) Merge pull request #15 from maurilio-vilela/feat/gub-017-source-freshness
- 601d68997cff (2026-12-13) feat(bridge): define local publication contract
- 66fa3be43034 (2026-12-13) Merge pull request #16 from maurilio-vilela/feat/gub-015-publication-contract
- 9f41be92508c (2026-12-13) feat(bridge): gate local capability reads by workspace
- f48fffa17313 (2026-12-13) Merge pull request #17 from maurilio-vilela/feat/gub-015-local-capabilities-read
- 33e2fab468e8 (2026-12-13) fix(tasks): sync plan directory after atomic writes
- 6342ae22c1b6 (2026-12-13) fix(worktrees): persist metadata directory entry
- 590d2e69245b (2026-12-13) fix(runtime): sync session record directories
- 11ef8ab45b8c (2026-12-13) fix(evidence): sync audit artifact directories
- 172adab31b07 (2026-12-13) fix(ledger): sync directory after event append
- 1e3e00c45275 (2026-12-13) docs: clean durability ADR formatting
- 1f2e701fb48b (2026-12-13) Merge pull request #18 from maurilio-vilela/feat/durable-directory-sync
- 4f9d2ee85ad7 (2026-12-13) feat(recovery): inspect persisted execution records
- 3dcd8c33c34e (2026-12-13) Merge pull request #19 from maurilio-vilela/feat/recovery-inspection
- c71a6994142f (2026-12-13) docs: add cross-tool agent handoff
- 221d6d3eee4d (2026-12-13) Merge pull request #20 from maurilio-vilela/docs/agent-handoff
- a9f1e8e7da75 (2026-12-13) feat(recovery): diagnose interrupted local work safely
- e35a223b8e84 (2026-12-13) Merge pull request #21 from maurilio-vilela/feat/recovery-operations
- c97b049ac643 (2026-12-13) feat(tasks): replay local transitions idempotently
- e72a55257977 (2026-12-13) Merge pull request #22 from maurilio-vilela/feat/gub-005-idempotent-transitions
- 8dee957f4aa4 (2026-12-13) feat(bridge): read published metrics with exact grants
- e0e435021c6d (2026-12-13) Merge pull request #23 from maurilio-vilela/feat/gub-015-metrics-read
- 2c68424f4294 (2026-12-13) feat(runtime): show worker-reported usage in session list
- c02385f63c6a (2026-12-13) Merge pull request #24 from maurilio-vilela/feat/gub-017-runtime-usage-list
- 2ae0152dd0e2 (2026-12-13) feat(workspace): validate local readiness read-only
- c2e8064c46c6 (2026-12-13) Merge pull request #25 from maurilio-vilela/feat/gub-002-workspace-validate
- 5e7f177efea0 (2026-12-14) feat(plan): emit persisted envelope as JSON
- 8b9d053a1dbf (2026-12-14) Merge pull request #26 from maurilio-vilela/feat/gub-003-plan-json
- 122808175cc6 (2026-12-14) feat(tasks): formalize task envelope contract
- 106e62d5c48f (2026-12-14) Merge pull request #27 from maurilio-vilela/feat/gub-003-envelope-contract
- 47cd3de3b6de (2026-12-14) Merge remote-tracking branch 'origin/main' into docs/mundo-das-dunas-integration-model
- 9e4a0c7b0c62 (2026-12-14) docs: record integration contract handoff
- 760dd9185ef9 (2026-12-14) Merge pull request #9 from maurilio-vilela/docs/mundo-das-dunas-integration-model
- e01e36d8fe17 (2026-12-14) docs(runtime): define durable dispatch recovery
- edfeb495b708 (2026-12-14) docs: record durable recovery handoff
- 062cd98082a1 (2026-12-14) Merge pull request #28 from maurilio-vilela/feat/gub-005-durable-dispatch-recovery
- 5273c271ed26 (2026-12-14) feat(runtime): add durable local dispatch recovery
- 2828facff245 (2026-12-14) docs(handoff): register runtime recovery front 4
- f20794136a4e (2026-12-14) fix(test): make runtime restart fixture portable
- d33f06723f56 (2026-12-14) docs(runtime): design explicit retry after interrupted
- 594afee929b0 (2026-12-14) docs(handoff): register retry design front 5
- 6693bd5129c8 (2026-12-14) docs(handoff): record temporary Go-limit orchestration rule
- 763f697a890f (2026-12-14) feat(runtime): add explicit retry after interrupted
- eda1e83b0dd4 (2026-12-14) docs(handoff): register runtime retry front 6
- d448a02116c9 (2026-12-14) docs(runtime): design worker effect identity contract
- 7703eabf2c8a (2026-12-14) docs(handoff): register worker effect identity front 7
- 0a2e389a235a (2026-12-14) feat(runtime): add v4 effect-scope session core
- 54dae730d600 (2026-12-14) feat(runtime): add opt-in protocol v2 effect identity wire
- 79e414d10522 (2026-12-14) test(runtime): cover worker effect identity matrix E1-E12
- 0a89e3185191 (2026-12-14) docs(runtime): record worker effect identity implementation
- 672538c1b9f0 (2026-12-14) docs(handoff): register worker effect identity front 8
- c5e666ee7703 (2026-12-14) Merge pull request #29 from maurilio-vilela/feat/gub-005-runtime-session-v2-recovery
- eeec08a6dccb (2026-12-14) Merge pull request #30 from maurilio-vilela/docs/gub-005-retry-after-interrupted-design
- d5421b51dd36 (2026-12-14) Merge pull request #31 from maurilio-vilela/feat/gub-005-runtime-retry-after-interrupted
- cf09724571bf (2026-12-14) Merge pull request #32 from maurilio-vilela/docs/worker-effect-identity-design
- bc699e312985 (2026-12-14) Merge pull request #33 from maurilio-vilela/feat/gub-005-worker-effect-identity
- b2890e9ccdd3 (2026-12-14) docs(handoff): register Frente 9/13 stack integration
- f445772f3c47 (2026-12-14) Merge pull request #34 from maurilio-vilela/docs/gub-005-front9-integration-handoff
- 5630c50f5dbf (2026-12-14) docs(runtime): design automatic retry budget and backoff (Frente 10/13)
- a9b559853c4a (2026-12-14) Merge pull request #35 from maurilio-vilela/docs/gub-005-front10-automatic-retry-design
- d065cf3d8534 (2026-12-14) feat(runtime): implement automatic retry budget and backoff (Frente 11/13)
- 75f60e707e51 (2026-12-14) Merge pull request #36 from maurilio-vilela/feat/gub-005-front11-automatic-retry
- 78a925936ea6 (2026-12-14) docs(runtime): design local backoff due-time supervisor (Frente 13/13)
- dc4e8065f346 (2026-12-14) Merge pull request #37 from maurilio-vilela/docs/gub-005-front13-backoff-supervisor-design
- 5127e3c4b1ca (2026-12-15) feat(runtime): implement local backoff due-time supervisor (Frente 14/14)
- 0ccc885fa70a (2026-12-15) Merge pull request #38 from maurilio-vilela/feat/gub-005-front14-backoff-supervisor
- be977a45f39c (2026-12-15) docs(handoff): record front 15/15 integration of PR #38
- 8bda624bc740 (2026-12-15) Merge pull request #39 from maurilio-vilela/docs/gub-005-front15-integration-handoff
- 3994fcfb01fd (2026-12-15) docs(runtime): define audited real-worker proof criteria (front 16)
- e29544e71f2d (2026-12-15) Merge pull request #40 from maurilio-vilela/docs/gub-005-front16-real-worker-proof-design
- 11166707c087 (2026-12-15) docs(runtime): record front 17 class-A worker qualification attempt
- 53026c622af5 (2026-12-15) Merge pull request #41 from maurilio-vilela/docs/gub-005-front17-real-worker-qualification
- 2554d109c0f6 (2026-12-15) docs(runtime): record front 18 requalification attempt and define bridge front
- f051c478a1e2 (2026-12-15) Merge pull request #42 from maurilio-vilela/docs/gub-005-front18-requalification
- b343357940e0 (2026-12-15) feat(runtime): implement real gubern-agent-bridge worker (front 19)
- 3088830a991a (2026-12-15) Merge pull request #43 from maurilio-vilela/feat/gub-005-front19-real-bridge
- 5df7cd5ec5f7 (2026-12-15) docs(runtime): record front 20 disposable-container requalification not qualified
- 1572a293a523 (2026-12-15) Merge pull request #44 from maurilio-vilela/docs/gub-005-front20-requalification
- 7e52df247a80 (2026-12-15) docs(runtime): record front 21 persistent-container requalification not qualified
- eca1f5ed038b (2026-12-15) Merge pull request #45 from maurilio-vilela/docs/gub-005-front21-requalification-correction
- b86018d5fff9 (2026-12-15) fix(runtime): count tasks in sandbox probe baseline (front 22) (#46)
- 443399b4d936 (2026-12-15) docs(runtime): record front 23 behind-sandbox checklist demonstration (#47)
- e1a611a4e04f (2026-12-15) docs(gub-013): authorization gateway design and criteria (trilha-b human-gub013)
- 14ad61946044 (2026-12-15) docs(gub-013): hot-file pointers for authz gateway design (trilha-b human-gub013)
- fb61d3407dd4 (2026-12-15) Merge pull request #62 from maurilio-vilela/docs/human-gub013-authz-gateway-design
- 495082a61cb4 (2026-12-15) docs(runtime): record phase-2 P1-P10 execution in persistent container (trilha-b human-gub005)
- 5dd730ddc89a (2026-12-15) docs(runtime): phase-2 hot-file pointers and P8 next front (trilha-b human-gub005)
- ad0da8d8b245 (2026-12-15) Merge pull request #67 from maurilio-vilela/docs/human-gub005-phase2-p1-p10-proof
- 8744ed564017 (2026-12-15) docs(runtime): record gate P8 real automatic retry execution (trilha-b human-gub005-gate-p8)
- 7162225917f8 (2026-12-15) Merge pull request #71 from maurilio-vilela/docs/human-gub005-gate-p8
- ee864284c762 (2026-12-15) feat(auth): add fail-closed authorization gateway core (#78)
- 16808cd8e73c (2026-12-15) test: run real-sandbox suites serially after the parallel phase (#94)
- 02da6c369655 (2026-12-16) feat(vault): encrypted file vault and gubern vault commands (ADR-0046) (#158)
- d8daf40c07f5 (2026-12-16) docs(handoff): front 102 closure (C3-5 read-only cross-coherence diagnostic, PR #159)
- 7a0a7d457ad0 (2026-12-16) docs(handoff): rotate 34-agent-handoff into archive for lean cold-start (C3-6, front 103) (#161)
- e0c2f48a1d0a (2026-12-16) feat(cli): wire gubern coherence (C3-5 cross-coherence diagnostic) (#165)
- d1a042021fcf (2026-12-17) test(cli): governance option/output conformance without premature state (C4-1, front 105) (#169)
- 9fce3e917a71 (2026-12-17) test(agents): offline chaos over persisted CEO/memory state (C4-2, front 106) (#170)
- cad85571d56e (2026-12-18) feat(delegation): implement ADR-0048 §§1-7 approved delegation auto-dispatch (Frente 179) (#248)
- c830a876d140 (2026-12-18) docs(adrs): close approved ADRs status (0048/0050/0051/0052/0054) and record ADR-0053 Phase 2-3 blocks (Frente 180) (#250)
- f6b550037a12 (2026-12-23) feat(bridge): Ed25519 package signature verified strictly by key_id (AG-11, ADR-0053 Phase 2) (#308)
- 5bfb6e3cadce (2026-12-23) feat(bridge): durable producer registry as Event Ledger grant relation (AG-12, ADR-0053 Phase 2) (#310)
- 825fc9f41bc1 (2026-12-23) test(bridge): ADR-0053 Phase 2 regression, read-only revocation and v1 compatibility (AG-13) (#312)
- b92249eb390b (2026-12-23) docs(management): synchronize Rodada 2 status for AG-01..AG-19 and note AG-20 pending C9-18 (AG-21) (#323)
- 772f07f2bbc4 (2026-12-23) fix(delegation): release dispatch claims that never became a session (ADR-0048) (#331)
- 6be69697eb3c (2026-12-23) test(cli-cov): align synthetic delegation-refusal fixture with the real writer (AUTO-37) (#344)
