# GUBERN — Product Charter

## Product definition

GUBERN is an **Engineering Execution Control Plane**: a system that governs the lifecycle
of engineering work across people, AI runtimes, repositories, tools and environments.
It accepts an objective, turns it into a dependency-aware plan, dispatches scoped tasks,
coordinates parallel work, evaluates results through quality gates and produces an
auditable delivery outcome.

## Problem to solve

Engineering work performed through multiple CLIs, models, agents and repositories is
fragmented. Context, task state, permissions, parallelism, review and evidence are often
spread across terminal sessions and informal instructions. GUBERN centralizes those
responsibilities without trying to replace the underlying tools.

## Target users

- Owner/operator responsible for the overall engineering portfolio.
- Technical leads coordinating multiple repositories and contributors.
- Engineers using several model providers and coding runtimes.
- Office/workspace operators who need bounded, auditable access to project status and
  approved work requests.

## Core jobs

1. Understand and plan a request.
2. Break it into tasks and dependencies (DAG/waves).
3. Select an approved runtime/model profile for each task.
4. Run tasks in isolated environments and track events.
5. Integrate branches and artifacts safely.
6. Execute deterministic and independent quality reviews.
7. Ask for human approval when risk or policy requires it.
8. Record what happened and explain why the result passed or failed.

## Product boundaries

GUBERN owns orchestration metadata, policies, task state, routing decisions, approvals,
run ledgers, artifact references and audit records. FIRMVS and Dialogix remain authoritative
for their own users, tenant data, business rules, administration and production state.

The Office workspace can request work from product workspaces and read specifically
published summaries. It is not a shortcut into source repositories, customer records or
product administration.

## Non-functional objectives

- Durable and restartable task execution.
- Strong workspace and project isolation.
- Idempotent dispatch and external effects where possible.
- Observable execution with correlated logs, traces and artifacts.
- Least privilege and explicit human approvals.
- Provider/runtime substitution without rewriting task orchestration.
- Local-first developer experience and a path to authenticated remote workers.

## MVP success criteria

A human can submit a task against an authorized repository; GUBERN creates a scoped plan,
opens an isolated worktree/branch, dispatches one supported runtime, streams progress,
runs configured tests, requests an independent review, collects the diff and report, and
closes the run with an auditable result. No production action happens implicitly.

## Naming and positioning

**Name:** GUBERN  
**CLI:** `gubern`  
**Category:** Engineering Execution Control Plane  
**Positioning:** Governed execution for engineering work.  
**Tone:** precise, calm, technical, disciplined; avoid generic AI branding.
