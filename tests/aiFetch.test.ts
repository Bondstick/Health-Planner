import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

// Every AI call must go through aiFetch so it carries the sign-in token.
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(f) ? [p] : [];
  });
}

describe("AI calls", () => {
  it("never call /api directly with fetch", () => {
    const offenders = files("src").filter((f) => /fetch\(\s*["'`]\/api\//.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});
