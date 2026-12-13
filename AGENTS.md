# GUBERN — repository instructions

Read [CONTRIBUTING.md](CONTRIBUTING.md) for the verified local development commands and
[project management](docs/25-project-management.md) for roadmap, backlog and task sequencing.
For a clean session in another CLI or agent, follow the tool-neutral
[agent handoff](docs/34-agent-handoff.md); repository policy must not depend on ignored local files.

## Mission
Build a reliable engineering execution control plane. Do not reduce the product to a
chat UI or an LLM wrapper. Read `README.md`, the product charter, relevant architecture
documents and accepted ADRs before changing design or code.

## Instruction precedence
1. Security, authorization, autonomy and data-handling policies in this repository.
2. Accepted ADRs and architecture contracts.
3. Workspace-specific instructions (`AGENTS.md`, `CLAUDE.md`, design docs and tests).
4. Task envelope, explicit acceptance criteria and approved skills.

## Engineering rules
- Inspect existing code and tests before changing an abstraction.
- Plan before implementation; make tasks small and assign non-overlapping write sets.
- Use a dedicated branch and Git worktree for every concurrent coding task.
- Never allow two agents to write to the same worktree concurrently.
- Validate inputs/outputs at boundaries; authorization is server-side and fail-closed.
- Add or update tests with every behavior change; run the relevant gates before marking done.
- Do not invent provider model IDs, CLI flags, OAuth capabilities or API contracts; verify
  them against the installed version and current official documentation.
- Do not read, print, commit or copy `.env`, tokens, cookies, private keys or CLI session data.
- Never bypass a provider's supported authentication or billing model.
- External side effects, production deploys, destructive migrations, financial actions
  and access-control changes require an explicit human approval for the exact action.
- Agents cannot change their own permissions, budgets or governing policies.
- Every implementation step must end with a commit and a concise report of files,
  tests, decisions and residual risks. Do not commit unverified changes.

## Repository map and validation
- `src/` contains the TypeScript CLI and local control-plane modules; `test/` contains Node's built-in `node:test` suites.
- `docs/` contains product/architecture contracts, roadmap, backlog and accepted ADRs; update the relevant contract when behavior or a boundary changes.
- `config/` contains safe examples and workspace registries. `.gubern/` contains ignored local runtime state and must not be committed.
- Create all project Git worktrees under `.Codex/worktrees/`; never place them in `/tmp` or other volatile temporary storage. `.Codex/` is local and ignored; its `skills/` and `agents/` directories hold machine-local material.
- Install dependencies from the repository root with `npm install`.
- Before handoff, run `npm run check` and `bash ./scripts/validate-blueprint.sh` from the repository root. The latter is invoked through Bash because the tracked script is not executable.
- Do not claim a provider, sandbox or integration path is verified unless its relevant command was actually run in the supported environment.

## Completion report
Include summary, changed files, commit, commands/tests with results, authorization and
multi-tenant impact, artifacts, usage/cost evidence, unresolved risks and approvals needed.
