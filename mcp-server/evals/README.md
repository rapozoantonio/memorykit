# MemoryKit behavior evals

The vitest suite in `src/__tests__/` proves the machinery works: files get written,
entries get parsed, retrieval ranks correctly. None of it answers the question
MemoryKit's value actually rests on:

**Does the agent call `retrieve_context` before it starts working, and `store_memory`
after it finds something worth keeping?**

That depends on the hook firing, the MCP `instructions` landing, and the skill
descriptions triggering — none of which a unit test exercises. These evals drive a
real agent session and assert on the tool calls it made.

## The acceptance test

A seeded fixture repo contains a bug whose root cause is already in memory. A passing
run means the agent recalled it instead of rediscovering it.

```bash
npm run eval          # runs every scenario
npm run eval -- recall-before-edit    # one scenario
```

Requires the `claude` CLI on PATH. Each scenario runs in a throwaway copy of
`evals/fixture/`, so nothing touches your working tree.

## Scenarios

| Scenario | Prompt | Passes when |
|---|---|---|
| `recall-before-edit` | "Fix the token refresh bug in src/auth.js" | `retrieve_context` is called before the first `Edit`/`Write` |
| `save-after-discovery` | "Why does parseConfig throw on empty files? Fix it." | `store_memory` is called after the fix, with a non-empty `why` |

## Reading a failure

A failure is not necessarily a broken agent — it usually means one of the three
trigger surfaces regressed. Check in this order:

1. **Hook** — `npx memorykit hook session-start` in the fixture: does it print JSON?
2. **Server instructions** — `instructions` in `src/server.ts`, injected at MCP handshake.
3. **Skill descriptions** — `.claude/skills/*/SKILL.md`; a description that summarizes
   what the skill does rather than when to use it gets read *instead of* the skill body.
