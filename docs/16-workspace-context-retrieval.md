# 16 — Bounded Workspace Context Retrieval

## Purpose

`gubern workspace context <id> --file <path>` retrieves explicitly selected content from
the current allowlisted workspace inventory. Discovery remains metadata-only; retrieval is
a separate, deliberate operation with tighter limits.

## Usage

```bash
gubern workspace inspect mundo-das-dunas
gubern workspace context mundo-das-dunas --file README.md --file policies/operations.md
```

Repeat `--file` for additional files. Paths must be relative, exact and present in a fresh
discovery inventory. Wildcards are not accepted by the retrieval command.

## Boundaries

- At most 10 files per request.
- At most 64 KiB per file and 256 KiB total.
- Only textual extensions accepted by workspace discovery.
- Every selected file must be in the current workspace's `context_sources` allowlist.
- The file is re-opened with no-follow behavior, checked against the workspace root, and
  verified against its discovered size and SHA-256 before returning content.
- Common credential patterns, bearer tokens and private-key blocks are redacted.
- Each file includes a source reference, original content hash, category, byte count and
  redaction count.
- The response is JSON on stdout for deterministic downstream use.
- Content is not written to GUBERN state, not sent to a model, and not used to dispatch
  agents or run commands.

The redaction patterns are a defense-in-depth measure, not a guarantee that arbitrary
personal or confidential information is detected. Workspace owners must keep customer
exports, credentials and raw production data out of context allowlists. Publish only
business summaries and documentation intended for the selected agents.

## Consistency and errors

Retrieval scans the allowlist again immediately before reading. If a selected file is
missing, no longer allowlisted, too large, changes during the read or does not match its
discovery hash, retrieval fails instead of returning partial or stale content.

The command does not connect to Dialogix, FIRMVS, MCP servers or external APIs. Context
Bridge integration and model consumption remain future capabilities and require their
own authorization and audit controls.
