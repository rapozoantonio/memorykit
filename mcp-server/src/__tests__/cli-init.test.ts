/**
 * CLI init command tests
 * Verifies memorykit init creates both .vscode/mcp.json and .mcp.json
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, readFileSync, existsSync, mkdirSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { initCommand } from "../cli.js";

describe("CLI init command", () => {
  let testDir: string;
  const originalEnv = process.env.MEMORYKIT_PROJECT;

  beforeEach(() => {
    testDir = mkdtempSync(join(tmpdir(), "memorykit-cli-test-"));
    process.env.MEMORYKIT_PROJECT = testDir;
  });

  afterEach(() => {
    process.env.MEMORYKIT_PROJECT = originalEnv;
    try {
      rmSync(testDir, { recursive: true, force: true });
    } catch (err) {
      console.error("Failed to clean up test directory:", err);
    }
  });

  it("should create .vscode/mcp.json for GitHub Copilot", async () => {
    await initCommand({});

    const vscodeConfig = join(testDir, ".vscode", "mcp.json");
    expect(existsSync(vscodeConfig)).toBe(true);

    const content = JSON.parse(readFileSync(vscodeConfig, "utf-8"));
    expect(content.servers.memorykit).toBeDefined();
    expect(content.servers.memorykit.type).toBe("stdio");
    expect(content.servers.memorykit.command).toBe("npx");
    expect(content.servers.memorykit.args).toEqual([
      "-y",
      "memorykit-mcp-server@latest",
    ]);
    expect(content.servers.memorykit.env.MEMORYKIT_PROJECT).toBe(
      "${workspaceFolder}",
    );
  });

  it("should create .mcp.json for Claude Code", async () => {
    await initCommand({});

    const claudeConfig = join(testDir, ".mcp.json");
    expect(existsSync(claudeConfig)).toBe(true);

    const content = JSON.parse(readFileSync(claudeConfig, "utf-8"));
    expect(content.mcpServers.memorykit).toBeDefined();
    expect(content.mcpServers.memorykit.command).toBe("npx");
    expect(content.mcpServers.memorykit.args).toEqual([
      "-y",
      "memorykit-mcp-server@latest",
    ]);
    expect(content.mcpServers.memorykit.env).toEqual({});
  });

  it("should create both config files in one run", async () => {
    await initCommand({});

    expect(existsSync(join(testDir, ".vscode", "mcp.json"))).toBe(true);
    expect(existsSync(join(testDir, ".mcp.json"))).toBe(true);
  });

  it("should skip existing VS Code config", async () => {
    await initCommand({});

    const vscodeConfig = join(testDir, ".vscode", "mcp.json");
    const originalContent = readFileSync(vscodeConfig, "utf-8");

    // Run again
    await initCommand({});

    // Should not overwrite
    const newContent = readFileSync(vscodeConfig, "utf-8");
    expect(newContent).toBe(originalContent);
  });

  it("should skip existing Claude Code config", async () => {
    await initCommand({});

    const claudeConfig = join(testDir, ".mcp.json");
    const originalContent = readFileSync(claudeConfig, "utf-8");

    // Run again
    await initCommand({});

    // Should not overwrite
    const newContent = readFileSync(claudeConfig, "utf-8");
    expect(newContent).toBe(originalContent);
  });

  it("should not create MCP configs when global flag is used", async () => {
    await initCommand({ global: true });

    expect(existsSync(join(testDir, ".vscode", "mcp.json"))).toBe(false);
    expect(existsSync(join(testDir, ".mcp.json"))).toBe(false);
  });

  it("should create MCP configs even if memory directory already exists", async () => {
    // First init creates memory directory
    await initCommand({});

    // Delete the MCP configs
    rmSync(join(testDir, ".vscode"), { recursive: true, force: true });
    rmSync(join(testDir, ".mcp.json"), { force: true });

    // Second init should still create MCP configs
    await initCommand({});

    expect(existsSync(join(testDir, ".vscode", "mcp.json"))).toBe(true);
    expect(existsSync(join(testDir, ".mcp.json"))).toBe(true);
  });

  it("should create CLAUDE.md with thin @AGENTS.md import", async () => {
    await initCommand({});

    const claudeMd = join(testDir, "CLAUDE.md");
    expect(existsSync(claudeMd)).toBe(true);

    const content = readFileSync(claudeMd, "utf-8");
    expect(content).toContain("@AGENTS.md");
  });

  it("should create AGENTS.md with full MemoryKit instructions", async () => {
    await initCommand({});

    const agentsMd = join(testDir, "AGENTS.md");
    expect(existsSync(agentsMd)).toBe(true);

    const content = readFileSync(agentsMd, "utf-8");
    expect(content).toContain("## Memory System (MemoryKit)");
    expect(content).toContain("retrieve_context");
    expect(content).toContain("store_memory");
    expect(content).toContain("facts");
    expect(content).toContain("episodes");
    expect(content).toContain("acquisition_context");
    expect(content).toContain("entry_id");
  });

  it("should create .github/copilot-instructions.md with MemoryKit section", async () => {
    await initCommand({});

    const copilotInstructions = join(
      testDir,
      ".github",
      "copilot-instructions.md",
    );
    expect(existsSync(copilotInstructions)).toBe(true);

    const content = readFileSync(copilotInstructions, "utf-8");
    expect(content).toContain("## Memory System (MemoryKit)");
    expect(content).toContain("retrieve_context");
    expect(content).toContain("store_memory");
  });

  it("should append @AGENTS.md import to existing CLAUDE.md without MemoryKit section", async () => {
    const claudeMd = join(testDir, "CLAUDE.md");
    const existingContent = "# My Project\n\nExisting instructions here.\n";

    // Create pre-existing CLAUDE.md
    mkdirSync(testDir, { recursive: true });
    rmSync(claudeMd, { force: true });
    const { writeFileSync } = await import("fs");
    writeFileSync(claudeMd, existingContent, "utf-8");

    await initCommand({});

    const newContent = readFileSync(claudeMd, "utf-8");
    expect(newContent).toContain("# My Project");
    expect(newContent).toContain("Existing instructions here");
    // Should have appended the AGENTS.md import
    expect(newContent).toContain("@AGENTS.md");
  });

  it("should append to existing copilot-instructions.md without MemoryKit section", async () => {
    const githubDir = join(testDir, ".github");
    const copilotInstructions = join(githubDir, "copilot-instructions.md");
    const existingContent = "# Existing Copilot Rules\n\nSome rules here.\n";

    // Create pre-existing file
    const { mkdirSync, writeFileSync } = await import("fs");
    mkdirSync(githubDir, { recursive: true });
    writeFileSync(copilotInstructions, existingContent, "utf-8");

    await initCommand({});

    const newContent = readFileSync(copilotInstructions, "utf-8");
    expect(newContent).toContain("# Existing Copilot Rules");
    expect(newContent).toContain("Some rules here");
    expect(newContent).toContain("## Memory System (MemoryKit)");
    expect(newContent.indexOf("Some rules here")).toBeLessThan(
      newContent.indexOf("## Memory System (MemoryKit)"),
    );
  });

  it("should skip CLAUDE.md if MemoryKit section already exists", async () => {
    const claudeMd = join(testDir, "CLAUDE.md");
    const existingContent = `# My Project

@AGENTS.md

Already has MemoryKit import.
`;

    const { writeFileSync } = await import("fs");
    writeFileSync(claudeMd, existingContent, "utf-8");

    await initCommand({});

    const newContent = readFileSync(claudeMd, "utf-8");
    // Should not duplicate
    expect(newContent).toBe(existingContent);
  });

  it("should skip copilot-instructions.md if MemoryKit section already exists", async () => {
    const githubDir = join(testDir, ".github");
    const copilotInstructions = join(githubDir, "copilot-instructions.md");
    const existingContent = `# Rules

## Memory System (MemoryKit)

Already configured.
`;

    const { mkdirSync, writeFileSync } = await import("fs");
    mkdirSync(githubDir, { recursive: true });
    writeFileSync(copilotInstructions, existingContent, "utf-8");

    await initCommand({});

    const newContent = readFileSync(copilotInstructions, "utf-8");
    // Should not duplicate
    expect(newContent).toBe(existingContent);
  });

  it("should not create AI instruction files when global flag is used", async () => {
    await initCommand({ global: true });

    expect(existsSync(join(testDir, "CLAUDE.md"))).toBe(false);
    expect(
      existsSync(join(testDir, ".github", "copilot-instructions.md")),
    ).toBe(false);
  });

  it("should not write alwaysLoad to .mcp.json (stdio servers do not support it)", async () => {
    await initCommand({});

    const mcpJson = join(testDir, ".mcp.json");
    expect(existsSync(mcpJson)).toBe(true);
    const config = JSON.parse(readFileSync(mcpJson, "utf-8"));
    expect(config.mcpServers.memorykit.command).toBe("npx");
    expect(config.mcpServers.memorykit).not.toHaveProperty("alwaysLoad");
  });

  it("should create .claude/settings.local.json with SessionStart hook", async () => {
    await initCommand({});

    const settingsPath = join(testDir, ".claude", "settings.local.json");
    expect(existsSync(settingsPath)).toBe(true);

    const settings = JSON.parse(readFileSync(settingsPath, "utf-8"));
    const hooks = settings.hooks?.SessionStart;
    expect(Array.isArray(hooks)).toBe(true);

    // Must be a command hook: SessionStart fires before MCP servers connect,
    // so an mcp_tool hook against memorykit can inject nothing on first run.
    const cmdHook = hooks[0].hooks.find((h: any) => h.type === "command");
    expect(cmdHook).toBeDefined();
    expect(cmdHook.command).toContain("hook session-start");
    expect(hooks[0].hooks.some((h: any) => h.type === "mcp_tool")).toBe(false);

    // resume and fork already carry memory in context; don't pay to re-inject.
    expect(hooks[0].matcher).toBe("startup|clear|compact");
  });

  it("should replace a legacy mcp_tool SessionStart hook", async () => {
    const settingsPath = join(testDir, ".claude", "settings.local.json");
    const { mkdirSync, writeFileSync } = await import("fs");
    mkdirSync(join(testDir, ".claude"), { recursive: true });
    writeFileSync(
      settingsPath,
      JSON.stringify(
        {
          hooks: {
            SessionStart: [
              {
                matcher: ".*",
                hooks: [
                  {
                    type: "mcp_tool",
                    server: "memorykit",
                    tool: "retrieve_context",
                    input: { query: "what was I working on", scope: "all" },
                  },
                ],
              },
            ],
          },
        },
        null,
        2,
      ),
      "utf-8",
    );

    await initCommand({});

    const settings = JSON.parse(readFileSync(settingsPath, "utf-8"));
    const entries = settings.hooks.SessionStart;
    expect(entries).toHaveLength(1);
    expect(entries[0].matcher).toBe("startup|clear|compact");
    expect(entries[0].hooks[0].type).toBe("command");
    expect(
      entries.some((e: any) =>
        e.hooks.some((h: any) => h.type === "mcp_tool"),
      ),
    ).toBe(false);
  });

  it("should preserve unrelated SessionStart hooks when migrating", async () => {
    const settingsPath = join(testDir, ".claude", "settings.local.json");
    const { mkdirSync, writeFileSync } = await import("fs");
    mkdirSync(join(testDir, ".claude"), { recursive: true });
    writeFileSync(
      settingsPath,
      JSON.stringify(
        {
          hooks: {
            SessionStart: [
              {
                matcher: "startup",
                hooks: [{ type: "command", command: "echo unrelated" }],
              },
            ],
          },
        },
        null,
        2,
      ),
      "utf-8",
    );

    await initCommand({});

    const settings = JSON.parse(readFileSync(settingsPath, "utf-8"));
    const commands = settings.hooks.SessionStart.flatMap((e: any) =>
      e.hooks.map((h: any) => h.command),
    );
    expect(commands).toContain("echo unrelated");
    expect(commands.some((c: string) => c?.includes("hook session-start"))).toBe(
      true,
    );
  });

  it("should merge SessionStart hook into existing settings.local.json", async () => {
    const settingsPath = join(testDir, ".claude", "settings.local.json");
    const { mkdirSync, writeFileSync } = await import("fs");
    mkdirSync(join(testDir, ".claude"), { recursive: true });
    writeFileSync(
      settingsPath,
      JSON.stringify({ permissions: { allow: ["Bash"] } }, null, 2),
      "utf-8",
    );

    await initCommand({});

    const settings = JSON.parse(readFileSync(settingsPath, "utf-8"));
    expect(settings.permissions.allow).toContain("Bash");
    expect(Array.isArray(settings.hooks?.SessionStart)).toBe(true);
  });

  it("should not duplicate SessionStart hook if already present", async () => {
    await initCommand({});
    await initCommand({});

    const settingsPath = join(testDir, ".claude", "settings.local.json");
    const settings = JSON.parse(readFileSync(settingsPath, "utf-8"));
    expect(settings.hooks.SessionStart).toHaveLength(1);
  });

  it("should create /recall skill", async () => {
    await initCommand({});

    const skillPath = join(testDir, ".claude", "skills", "recall", "SKILL.md");
    expect(existsSync(skillPath)).toBe(true);
    const content = readFileSync(skillPath, "utf-8");
    expect(content).toContain("name: recall");
    expect(content).toContain("description: Use when");
    expect(content).toContain("allowed-tools: mcp__memorykit__retrieve_context");
    expect(content).toContain("retrieve_context");
  });

  it("should create /save skill", async () => {
    await initCommand({});

    const skillPath = join(testDir, ".claude", "skills", "save", "SKILL.md");
    expect(existsSync(skillPath)).toBe(true);
    const content = readFileSync(skillPath, "utf-8");
    expect(content).toContain("name: save");
    expect(content).toContain("description: Use when");
    expect(content).toContain("allowed-tools: mcp__memorykit__store_memory");
    expect(content).toContain("acquisition_context");
  });

  it("should create .claude/rules/memory.md with paths frontmatter", async () => {
    await initCommand({});

    const rulesPath = join(testDir, ".claude", "rules", "memory.md");
    expect(existsSync(rulesPath)).toBe(true);
    const content = readFileSync(rulesPath, "utf-8");
    expect(content).toContain("paths:");
    expect(content).toContain("src/**/*");
    expect(content).toContain("retrieve_context");
    expect(content).toContain("store_memory");
  });

  it("should not create hooks/skills/rules when global flag is used", async () => {
    await initCommand({ global: true });

    expect(existsSync(join(testDir, ".claude", "settings.local.json"))).toBe(false);
    expect(existsSync(join(testDir, ".claude", "skills", "recall", "SKILL.md"))).toBe(false);
    expect(existsSync(join(testDir, ".claude", "rules", "memory.md"))).toBe(false);
  });
});
