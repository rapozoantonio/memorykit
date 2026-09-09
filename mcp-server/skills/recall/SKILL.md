---
name: recall
description: Use when starting a task, switching context, picking up unfamiliar code, or when the user asks about a past decision, bug, convention, or why something was built this way.
allowed-tools: mcp__memorykit__retrieve_context
---

Call retrieve_context with the task or topic as query — be precise.
Use the /recall argument directly if provided (e.g. /recall auth module → query: "auth module").
Otherwise derive the query from what the user is doing. Return results without reformatting.

A narrow query ("auth token refresh bug") returns better results than a broad one ("authentication").
