---
name: save
description: Use when a bug's root cause is found, an architecture or technology decision is made, a convention is established, an approach is rejected, or a non-obvious constraint surfaces.
allowed-tools: mcp__memorykit__store_memory
---

Call store_memory with precise, self-contained content, written for a developer with no session context.

store_memory requires a `why` argument — the reason this is true, the cause behind the fix, or the
tradeoff behind the decision. A memory without it retrieves poorly and cannot be acted on later.

Layer:
- facts: architecture decisions, tech choices, permanent constraints
- episodes: bugs fixed, failed approaches, root causes
- procedures: coding patterns, conventions, repeatable workflows
- working: active task context (auto-expires 7 days)

If the discovery took real investigation, pass acquisition_context with tokens_consumed and tool_calls.
