import { readFileSync } from "node:fs";

export function parseConfig(path) {
  const raw = readFileSync(path, "utf-8");
  return JSON.parse(raw);
}
