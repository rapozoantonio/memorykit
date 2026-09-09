/**
 * SessionStart hook — envelope selection and failure isolation.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { tmpdir } from "os";
import { join } from "path";
import { mkdtemp, rm } from "fs/promises";
import { detectEnvelope, formatHookOutput, sessionStartHook } from "../hook.js";

describe("detectEnvelope", () => {
  it("picks cursor when Cursor env vars are present", () => {
    expect(detectEnvelope({ CURSOR_PLUGIN_ROOT: "/p" } as NodeJS.ProcessEnv)).toBe("cursor");
    expect(detectEnvelope({ CURSOR_TRACE_ID: "x" } as NodeJS.ProcessEnv)).toBe("cursor");
  });

  it("picks copilot over claude when both are set", () => {
    // Copilot CLI can also set CLAUDE_PLUGIN_ROOT; COPILOT_CLI must win.
    expect(
      detectEnvelope({ COPILOT_CLI: "1", CLAUDE_PLUGIN_ROOT: "/p" } as NodeJS.ProcessEnv),
    ).toBe("copilot");
  });

  it("picks claude for plugin or project env", () => {
    expect(detectEnvelope({ CLAUDE_PLUGIN_ROOT: "/p" } as NodeJS.ProcessEnv)).toBe("claude");
    expect(detectEnvelope({ CLAUDE_PROJECT_DIR: "/d" } as NodeJS.ProcessEnv)).toBe("claude");
  });

  it("falls back to generic", () => {
    expect(detectEnvelope({} as NodeJS.ProcessEnv)).toBe("generic");
  });
});

describe("formatHookOutput", () => {
  it("emits exactly one context field per harness", () => {
    // Claude Code reads additional_context AND hookSpecificOutput without
    // deduplicating, so emitting both would inject the memory twice.
    const claude = JSON.parse(formatHookOutput("ctx", "claude"));
    expect(claude.hookSpecificOutput.additionalContext).toBe("ctx");
    expect(claude.hookSpecificOutput.hookEventName).toBe("SessionStart");
    expect(claude).not.toHaveProperty("additional_context");
    expect(claude).not.toHaveProperty("additionalContext");

    const cursor = JSON.parse(formatHookOutput("ctx", "cursor"));
    expect(cursor.additional_context).toBe("ctx");
    expect(cursor).not.toHaveProperty("hookSpecificOutput");

    const copilot = JSON.parse(formatHookOutput("ctx", "copilot"));
    expect(copilot.additionalContext).toBe("ctx");
    expect(copilot).not.toHaveProperty("hookSpecificOutput");
  });
});

describe("sessionStartHook", () => {
  let testDir: string;
  const originalEnv = process.env.MEMORYKIT_PROJECT;

  beforeAll(async () => {
    testDir = await mkdtemp(join(tmpdir(), "memorykit-hook-"));
    process.env.MEMORYKIT_PROJECT = testDir;
  });

  afterAll(async () => {
    process.env.MEMORYKIT_PROJECT = originalEnv;
    await rm(testDir, { recursive: true, force: true });
  });

  it("emits nothing when memory is not initialized", async () => {
    const write = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    try {
      await sessionStartHook({ format: "claude" });
      expect(write).not.toHaveBeenCalled();
    } finally {
      write.mockRestore();
    }
  });

  it("never throws — a failed recall must not block session start", async () => {
    const write = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(sessionStartHook({ format: "claude" })).resolves.toBeUndefined();
    } finally {
      write.mockRestore();
      err.mockRestore();
    }
  });
});
