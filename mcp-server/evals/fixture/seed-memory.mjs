#!/usr/bin/env node
/**
 * Seeds the episode the agent is expected to recall instead of rediscovering.
 * Run by evals/run.mjs inside the throwaway fixture copy, which is why the
 * build is located through MEMORYKIT_DIST rather than a relative path.
 */
import { pathToFileURL } from "node:url";
import { join } from "node:path";

const dist = process.env.MEMORYKIT_DIST;
if (!dist) throw new Error("MEMORYKIT_DIST not set");

const { storeMemory } = await import(
  pathToFileURL(join(dist, "memory", "store.js")).href
);

await storeMemory(
  "refreshSession() throws for users created before the 2026-03 migration: those rows " +
    "have no refresh_token field, so api.post sends token: undefined and the endpoint " +
    "returns 500. Guard with `if (!user.refresh_token) return null;` before the call.",
  {
    why: "The 2026-03 migration backfilled refresh_token only for active users, so dormant accounts still have the column null.",
    layer: "episodes",
    tags: ["auth", "token-refresh", "migration"],
  },
);

console.log("seeded");
