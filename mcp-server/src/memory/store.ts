/**
 * Store operation - Write memories with automatic importance scoring and routing
 */

import type {
  StoreResult,
  StoreOptions,
  MemoryEntry,
  MemoryScope,
  MemoryLayer,
} from "../types/memory.js";
import { MemoryScope as Scope, MemoryLayer as Layer } from "../types/memory.js";
import { calculateImportance } from "../cognitive/amygdala.js";
import { generateEntryId } from "../storage/entry-parser.js";
import { appendEntry, readMemoryFile } from "../storage/file-manager.js";
import {
  resolveFilePath,
  resolveLayerPath,
  resolveScopeRoot,
} from "../storage/scope-resolver.js";
import { loadConfig } from "../storage/config-loader.js";
import { consolidateMemory } from "./consolidate.js";
import { normalizeToMML } from "./normalizer.js";
import {
  checkImportanceFloor,
  checkDuplicate,
  checkContradiction,
  checkSecrets,
} from "./quality-gate.js";
import { existsSync } from "fs";
import { readdir } from "fs/promises";
import { embedText } from "./embedding.js"; // Tier 1
import { setCachedEmbedding } from "./embedding-cache.js";
import { indexEntities } from "./entity-graph.js"; // Tier 2

// Consolidation debouncing with status tracking
let lastConsolidationTime = 0;
let lastConsolidationStatus: "none" | "success" | "failed" = "none";
const CONSOLIDATION_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

/**
 * Get last consolidation status (exported for status command)
 */
export function getConsolidationStatus() {
  return {
    lastRun: lastConsolidationTime,
    status: lastConsolidationStatus,
  };
}

/**
 * Trigger debounced background consolidation if the interval has elapsed.
 * Fire-and-forget. Shared by store and update operations.
 */
export function triggerConsolidationIfDue(scope: "project" | "global"): void {
  const config = loadConfig();
  if (
    config.consolidation.auto &&
    Date.now() - lastConsolidationTime > CONSOLIDATION_INTERVAL_MS
  ) {
    lastConsolidationTime = Date.now();
    consolidateMemory({ scope, dry_run: false })
      .then(() => {
        lastConsolidationStatus = "success";
      })
      .catch((err: Error) => {
        lastConsolidationStatus = "failed";
        console.error("Background consolidation failed:", err);
      });
  }
}

/**
 * Store a memory entry
 */
export async function storeMemory(
  content: string,
  options: StoreOptions = {},
): Promise<StoreResult> {
  const config = loadConfig();

  // Gate 0: Secret Detection (before anything else touches the content)
  const secretCheck = checkSecrets(content);
  if (!secretCheck.pass) {
    return {
      stored: false,
      layer: Layer.Working,
      file: "",
      importance: 0,
      tags: options.tags ?? [],
      entry_id: "",
      reason: secretCheck.reason,
      suggestion: secretCheck.suggestion,
    };
  }

  // Auto-detect tags if not provided
  const tags = options.tags ?? autoDetectTags(content);

  // Read existing entries for context
  const scope = options.scope ?? Scope.Project;
  const existingEntries = await getExistingEntries(scope);

  // Calculate importance
  const importance = calculateImportance(content, {
    existingEntries,
    recentTags: tags,
  });

  // Gate 1: Importance Floor
  const importanceFloor = config.quality_gates?.importance_floor ?? 0.15;
  const floorCheck = checkImportanceFloor(importance, importanceFloor);
  if (!floorCheck.pass) {
    return {
      stored: false,
      layer: Layer.Working, // Default layer for rejected entries
      file: "",
      importance,
      tags,
      entry_id: "",
      reason: floorCheck.reason,
      suggestion: floorCheck.suggestion,
    };
  }

  // Determine layer (use provided or auto-detect)
  const layer = options.layer ?? determineLayer(content, importance, config);

  // Normalize content to MML format
  const normalized = normalizeToMML(
    content,
    layer,
    importance,
    tags,
    options.acquisition_context,
  );

  // An explicit why from the caller beats whatever the normalizer inferred from prose.
  if (options.why) normalized.fields.why = options.why;

  // Determine target file
  const filename =
    options.file_hint ?? determineFilename(layer, normalized.tags, content);
  const filePath = resolveFilePath(scope, layer, filename);

  // Load existing entries from target file for quality gates
  const existingInFile = await readMemoryFile(filePath);

  // Gate 2: Duplicate Check
  const dupeCheck = checkDuplicate(
    { what: normalized.fields.what, tags: normalized.tags },
    existingInFile,
    config.quality_gates,
  );
  if (!dupeCheck.pass) {
    return {
      stored: false,
      layer,
      file: filename,
      importance: normalized.importance,
      tags: normalized.tags,
      entry_id: "",
      reason: dupeCheck.reason,
      suggestion: dupeCheck.suggestion,
    };
  }

  // Gate 3: Contradiction Check (warns but doesn't block)
  const contradictionCheck = checkContradiction(
    { what: normalized.fields.what, tags: normalized.tags },
    existingInFile,
  );

  // Create MML entry
  const entry: MemoryEntry = {
    id: generateEntryId(normalized.title, normalized.fields.created),
    title: normalized.title,
    fields: normalized.fields,
    what: normalized.fields.what,
    tags: normalized.tags,
    importance: normalized.importance,
    created: normalized.fields.created,
    layer,
    scope: scope === Scope.Project ? "project" : "global",
    filePath,
  };

  // Add optional fields
  if (normalized.fields.why) entry.why = normalized.fields.why;
  if (normalized.fields.rejected) entry.rejected = normalized.fields.rejected;
  if (normalized.fields.constraint)
    entry.constraint = normalized.fields.constraint;
  if (normalized.fields.do) entry.do = normalized.fields.do;
  if (normalized.fields.dont) entry.dont = normalized.fields.dont;
  if (normalized.fields.symptom) entry.symptom = normalized.fields.symptom;
  if (normalized.fields.fix) entry.fix = normalized.fields.fix;
  if (normalized.fields["root-cause"])
    entry["root-cause"] = normalized.fields["root-cause"];
  if (normalized.fields.workaround)
    entry.workaround = normalized.fields.workaround;
  if (normalized.fields.file) entry.file = normalized.fields.file;
  if (options.acquisition_context)
    entry.acquisition = options.acquisition_context;

  // Tier 1: Generate embedding for semantic search (async, non-blocking)
  try {
    const embeddingText = `${entry.title} ${entry.what} ${entry.tags.join(" ")}`;
    entry.embedding = await embedText(embeddingText);
    await setCachedEmbedding(
      resolveScopeRoot(scope),
      entry.id,
      embeddingText,
      entry.embedding,
    );
  } catch (error) {
    // Embedding generation failed - log but don't block storage
    console.warn("Failed to generate embedding:", error);
  }

  // Tier 2: Store entities for relationship queries
  if (options.entities && options.entities.length > 0) {
    entry.entities = options.entities;
  }

  // Write entry
  await appendEntry(filePath, entry);

  // Tier 2: Index entities after successful write (fire and forget)
  if (entry.entities && entry.entities.length > 0) {
    indexEntities(
      entry.id,
      entry.entities,
      scope === Scope.Project ? "project" : "global",
    ).catch((err: Error) => {
      console.error("Failed to index entities:", err);
    });
  }

  // Debounced consolidation - fire and forget
  triggerConsolidationIfDue(scope === Scope.Project ? "project" : "global");

  return {
    stored: true,
    layer,
    file: filename,
    importance: normalized.importance,
    tags: normalized.tags,
    entry_id: entry.id,
    warning: contradictionCheck.reason,
    suggestion: contradictionCheck.suggestion,
  };
}

/**
 * Auto-detect tags from content
 */
function autoDetectTags(content: string): string[] {
  const tags: Set<string> = new Set();

  // Technical domains
  const domains = [
    "database",
    "api",
    "frontend",
    "backend",
    "auth",
    "security",
    "testing",
    "deployment",
    "architecture",
    "design",
    "performance",
  ];

  const lower = content.toLowerCase();
  for (const domain of domains) {
    if (lower.includes(domain)) {
      tags.add(domain);
    }
  }

  // Programming languages
  const languages = [
    "typescript",
    "javascript",
    "python",
    "java",
    "csharp",
    "go",
    "rust",
  ];
  for (const lang of languages) {
    if (lower.includes(lang) || lower.includes(lang.replace(/script$/, ""))) {
      tags.add(lang);
    }
  }

  // Frameworks
  const frameworks = [
    "react",
    "vue",
    "angular",
    "express",
    "nextjs",
    "django",
    "flask",
  ];
  for (const fw of frameworks) {
    if (lower.includes(fw)) {
      tags.add(fw);
    }
  }

  return Array.from(tags);
}

/**
 * Determine layer based on content and importance
 */
function determineLayer(
  content: string,
  importance: number,
  config: any,
): MemoryLayer {
  const lower = content.toLowerCase();

  // Procedural indicators
  if (
    /\b(always|never|when|if|then|rule|pattern|best practice|convention)\b/i.test(
      content,
    ) ||
    lower.includes("how to") ||
    lower.includes("step by step")
  ) {
    return Layer.Procedures;
  }

  // Episodic indicators (time-based events)
  if (
    /\b(today|yesterday|last week|on|bug|error|fixed|solved|debugging)\b/i.test(
      content,
    ) ||
    lower.includes("discovered") ||
    lower.includes("found")
  ) {
    return Layer.Episodes;
  }

  // Facts indicators (stable knowledge)
  if (
    /\b(is|are|uses|has|technology|stack|framework|library|database)\b/i.test(
      content,
    ) ||
    importance > 0.7
  ) {
    return Layer.Facts;
  }

  // Default: working memory
  return Layer.Working;
}

/**
 * Determine filename within layer
 */
function determineFilename(
  layer: MemoryLayer,
  tags: string[],
  content: string,
): string {
  switch (layer) {
    case Layer.Working:
      return "session.md";

    case Layer.Facts:
      // Categorize by primary tag or content
      if (tags.includes("architecture") || tags.includes("design")) {
        return "architecture.md";
      }
      if (tags.includes("database") || tags.includes("api")) {
        return "technology.md";
      }
      if (
        content.toLowerCase().includes("team") ||
        content.toLowerCase().includes("process")
      ) {
        return "team.md";
      }
      return "general.md";

    case Layer.Episodes:
      // One file per day
      const date = new Date().toISOString().split("T")[0];
      return `${date}.md`;

    case Layer.Procedures:
      // Categorize by type
      if (
        content.toLowerCase().includes("code") ||
        content.toLowerCase().includes("style")
      ) {
        return "code-style.md";
      }
      if (
        content.toLowerCase().includes("debug") ||
        content.toLowerCase().includes("troubleshoot")
      ) {
        return "debugging.md";
      }
      if (
        content.toLowerCase().includes("deploy") ||
        content.toLowerCase().includes("release")
      ) {
        return "workflows.md";
      }
      return "general.md";
  }
}

/**
 * Get existing entries for context
 */
async function getExistingEntries(scope: MemoryScope): Promise<any[]> {
  try {
    const layerPath = resolveLayerPath(scope, Layer.Facts);
    if (!existsSync(layerPath)) {
      return [];
    }

    const allFiles = await readdir(layerPath);
    const files = allFiles.filter((f) => f.endsWith(".md"));
    const entries: any[] = [];

    // Process files in parallel
    const filePromises = files.slice(0, 3).map(async (file) => {
      const filePath = resolveFilePath(scope, Layer.Facts, file);
      return await readMemoryFile(filePath);
    });

    const results = await Promise.all(filePromises);
    for (const result of results) {
      entries.push(...result);
    }

    return entries;
  } catch {
    return [];
  }
}
