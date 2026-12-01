// "Explain with AI": a short, generic explanation of what a lab marker is.
// Only the marker name and unit leave the device, never the person's values or name.

export type MarkerExplanation = {
  what: string;
  high: string;
  low: string;
  factors: string[];
};

const MAX_TEXT = 400;

const clip = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, MAX_TEXT) : "");

// Accepts the model's JSON (possibly wrapped in a code fence) and keeps only the expected fields.
export function parseExplanation(raw: unknown): MarkerExplanation | null {
  let obj: unknown = raw;
  if (typeof raw === "string") {
    const text = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/, "").trim();
    try {
      obj = JSON.parse(text);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== "object") return null;
  const o = obj as Record<string, unknown>;
  const what = clip(o.what);
  if (!what) return null;
  const factors = (Array.isArray(o.factors) ? o.factors : [])
    .map(clip)
    .filter(Boolean)
    .slice(0, 5)
    .map((f) => f.slice(0, 120));
  return { what, high: clip(o.high), low: clip(o.low), factors };
}

// Explanations are generic, so one per marker name is enough. Bump the version to refresh them.
export function explainCacheKey(name: string): string {
  return `explain:v1:${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()}`;
}

export function readCachedExplanation(name: string): MarkerExplanation | null {
  try {
    const raw = localStorage.getItem(explainCacheKey(name));
    return raw ? parseExplanation(raw) : null;
  } catch {
    return null;
  }
}

export async function fetchExplanation(name: string, unit: string): Promise<MarkerExplanation> {
  const res = await fetch("/api/explain", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ marker: name, unit }),
  });
  const data = await res.json().catch(() => ({}));
  const exp = res.ok ? parseExplanation(data.explanation) : null;
  if (!exp) throw new Error(data.error || "Could not explain");
  try {
    localStorage.setItem(explainCacheKey(name), JSON.stringify(exp));
  } catch {
    // Storage blocked: the text still shows for this visit.
  }
  return exp;
}
