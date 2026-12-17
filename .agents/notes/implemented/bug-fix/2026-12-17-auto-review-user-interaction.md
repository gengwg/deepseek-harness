# Agent Note: Interaction-only tools bypass Auto review

Status: implemented

English | [中文](2026-12-17-auto-review-user-interaction.zh.md)

## Problem

Auto reviewed the call that opens a question or plan review as though it performed the action described in that interaction. A question about a private or production read could therefore be denied before the user could answer, even though the call itself only elicits input. The original [review-every-call decision](../feature/2026-08-28-auto-review.md) supplied no distinction between an interaction and the action its text proposes.

## Decision

`ToolDefinition` and `DefineToolOptions` accept `userInteraction?: true`. `defineTool` retains the declaration on the resolved definition, while model-facing schema projection omits it. Both legacy and timed `ask_user_question` definitions and `exit_plan_mode` declare it.

After Auto and lifecycle eligibility checks, the pre-execute listener resolves the actual executable with the call's name, Agent scope, and admitted tool set. An exact `userInteraction === true` bypasses only `classifyRisk` and returns `next()`. Argument validation, downstream allow/deny/ask policy, guards, cancellation, and the tool's own user response remain in the execution path. Native and PTC inner calls share this rule; unscoped calls and the outer `run_code` transport retain their existing behavior.

This partially supersedes the [original no-exemption decision](../feature/2026-08-28-auto-review.md). The declaration belongs to trusted Host code, not tool-name matching or model-visible data. An unmarked scoped shadow of a marked global tool remains reviewed.

## Alternatives considered

**Prompt-only guidance** cannot guarantee that the reviewer will distinguish mentioning an action from performing it. The execution pipeline needs the tool author's declaration.

**A raw tool-name allowlist** exempts a different definition when an Agent-scoped registration shadows a global name. Resolving the executable preserves scope and step admission.

**Review every call** preserves the original conservative ceiling but blocks the user interaction that could authorize or reject the proposed work. Interaction-only declarations keep that review for the subsequent action-bearing call.

## Consequences

Interaction-only calls spend no reviewer request and cannot produce `AUTO_REVIEW_DENIED` merely because their question or plan mentions sensitive work. A false declaration in trusted Host code would bypass review for its actual effects, so only tools without independent effects may carry the marker. Tool schemas and their snapshot sidecars remain unchanged.

Core tests pin retention and schema absence. Package tests pin all three declarations. Auto tests cover native and PTC execution with zero reviewer requests, downstream denial, an unmarked scoped shadow, and the existing unscoped and outer-transport paths. The keyless `auto-review-user-interaction` SDK snapshot answers a private-production-read question and approves a plan with a deny-always scripted reviewer, while asserting no reviewer request or Auto denial.
