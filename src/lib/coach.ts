// "Coach me": a short fitness and lifestyle brief from the latest results, habits and vitals.
// The latest value, range and trend of up to 12 markers and the current habit lines
// go to the AI function; the person's name and birth date never do.

import { aiFetch } from "./aiFetch";
import type { MarkerSummary } from "./analysis";

export type CoachItem = { tag: string; text: string };
export type CoachBrief = { well: CoachItem[]; watch: CoachItem[]; tips: string[] };

const TEXT_MAX = 160;
const TAG_MAX = 18;
const clip = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");

function items(list: unknown, max: number): CoachItem[] {
  return (Array.isArray(list) ? list : [])
    .map((x) => (x && typeof x === "object" ? { tag: clip((x as CoachItem).tag, TAG_MAX), text: clip((x as CoachItem).text, TEXT_MAX) } : null))
    .filter((x): x is CoachItem => !!x && !!x.text)
    .slice(0, max);
}

// Accepts the server's brief (or the model's JSON) and keeps only the expected fields.
export function parseBrief(raw: unknown): CoachBrief | null {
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
  const well = items(o.well, 2);
  const watch = items(o.watch, 3);
  const tips = (Array.isArray(o.tips) ? o.tips : []).map((t) => clip(t, TEXT_MAX)).filter(Boolean).slice(0, 3);
  if (!tips.length && !well.length && !watch.length) return null;
  return { well, watch, tips };
}

// One brief per set of inputs: new results or a habits update make a fresh one.
export function coachCacheKey(markers: MarkerSummary[], lifestyle: string[], vitals: string[] = []): string {
  const m = markers.map((x) => `${x.name}=${x.latest}@${x.date}`).join(",");
  let h = 0;
  for (const ch of m + "|" + lifestyle.join(";") + (vitals.length ? "|" + vitals.join(";") : "")) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return `coach:v1:${(h >>> 0).toString(36)}`;
}

export function readCachedBrief(key: string): CoachBrief | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? parseBrief(raw) : null;
  } catch {
    return null;
  }
}

export async function fetchBrief(markers: MarkerSummary[], lifestyle: string[], key: string, vitals: string[] = []): Promise<CoachBrief> {
  const sorry = "Couldn't write your brief right now. Please try again in a minute.";
  let res: Response;
  try {
    res = await aiFetch("/api/coach", { markers, lifestyle, vitals });
  } catch {
    throw new Error(sorry);
  }
  const data = await res.json().catch(() => ({}));
  const brief = res.ok ? parseBrief(data.brief) : null;
  if (!brief) {
    // One clear sentence for the person. The daily-limit reply already says what to do.
    throw new Error(
      res.status === 429 && data.error ? data.error : sorry,
    );
  }
  try {
    localStorage.setItem(key, JSON.stringify(brief));
  } catch {
    // Storage blocked: the brief still shows for this visit.
  }
  return brief;
}

// Results outside the normal range, for the "talk to your doctor" note.
export function outOfRange(markers: MarkerSummary[]): string[] {
  return markers.filter((m) => m.status === "Out of range").map((m) => m.name);
}

export function doctorNote(names: string[]): string | null {
  if (!names.length) return null;
  const list = names.length <= 3 ? joinNames(names) : `${names.length} results`;
  const verb = names.length === 1 ? "is" : "are";
  return `${list} ${verb} outside the normal range. Talk with your doctor before changing diet, medicines or supplements.`;
}

function joinNames(n: string[]): string {
  return n.length === 1 ? n[0] : `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
}

// The lines read aloud, in screen order. Each index matches one highlighted line.
export function spokenLines(b: CoachBrief, doctor: string | null): string[] {
  const out: string[] = [];
  if (b.well.length) out.push("Going well.", ...b.well.map((x) => x.text));
  if (b.watch.length) out.push("To watch.", ...b.watch.map((x) => x.text));
  if (b.tips.length) out.push("Try this week.", ...b.tips);
  if (doctor) out.push(doctor);
  return out;
}
