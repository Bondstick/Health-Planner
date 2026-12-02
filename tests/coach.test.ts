import { afterEach, describe, expect, it, vi } from "vitest";

// Sign-in and the daily limit are tested in guard.test.ts; here every caller is signed in.
vi.mock("../api/_lib/guard.js", () => ({
  requireUser: async () => ({ uid: "u1", token: "t" }),
  takeAiCall: async () => true,
}));
// @ts-expect-error plain JS serverless function
import handler, { buildCoachPrompt, cleanLifestyle, cleanMarkers, parseBrief } from "../api/coach.js";
import { coachCacheKey, doctorNote, outOfRange, parseBrief as parseClient, spokenLines } from "../src/lib/coach";
import type { MarkerSummary } from "../src/lib/analysis";

function call(body: unknown, method = "POST") {
  let status = 0;
  let json: any = null;
  const res = { status: (c: number) => ((status = c), res), json: (j: unknown) => ((json = j), res) };
  return Promise.resolve(handler({ method, body }, res)).then(() => ({ status, json }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const a1c: MarkerSummary = { name: "HbA1c", unit: "%", latest: 6.4, date: "2026-11-15", low: 4, high: 5.6, status: "Out of range", trend: "Up from 5.6 in 2021." };
const egfr: MarkerSummary = { name: "eGFR", unit: "mL/min", latest: 92, date: "2026-11-15", low: 60, high: null, status: "In range", trend: null };

const modelReply = {
  well: [{ tag: "eGFR 92", text: "Kidney markers have stayed in range." }],
  watch: [{ tag: "HbA1c 6.4", text: "Up from 5.6 in 2021." }],
  tips: ["Take a 10-minute walk after dinner.", "Swap one red-meat meal for beans."],
};

describe("coach input checks", () => {
  it("accepts valid markers and rejects bad ones", () => {
    expect(cleanMarkers([a1c, egfr])).toHaveLength(2);
    expect(cleanMarkers([])).toBeNull();
    expect(cleanMarkers([{ ...a1c, latest: "6.4" }])).toBeNull();
    expect(cleanMarkers([{ ...a1c, status: "Bad" }])).toBeNull();
    expect(cleanMarkers(Array(13).fill(a1c))).toBeNull();
  });
  it("keeps at most 5 short habit lines", () => {
    expect(cleanLifestyle(["Sleep: 6 hours a night", 3, "", ...Array(9).fill("x".repeat(400))])).toHaveLength(5);
    expect(cleanLifestyle("nope")).toEqual([]);
  });
  it("puts values and habits in the prompt with the safety rules", () => {
    const p = buildCoachPrompt([a1c], ["Exercise: 90 min a week"]);
    expect(p).toContain("HbA1c: 6.4 % on 2026-11-15 (normal 4–5.6 %, Out of range). Up from 5.6 in 2021.");
    expect(p).toContain("- Exercise: 90 min a week");
    expect(p).toMatch(/Do not diagnose/);
    expect(p).toMatch(/medicine, supplement or dose/);
    expect(buildCoachPrompt([egfr], [])).toContain("- None listed");
  });
});

describe("parsing the brief", () => {
  it("keeps only expected fields and limits", () => {
    const raw = "```json\n" + JSON.stringify({ ...modelReply, tips: ["a", "b", "c", "d"], extra: 1 }) + "\n```";
    const b = parseBrief(raw);
    expect(b.tips).toEqual(["a", "b", "c"]);
    expect(b.well[0]).toEqual({ tag: "eGFR 92", text: "Kidney markers have stayed in range." });
    expect(Object.keys(b)).toEqual(["well", "watch", "tips"]);
    expect(parseClient(b)).toEqual(b);
  });
  it("rejects empty or broken replies", () => {
    expect(parseBrief("not json")).toBeNull();
    expect(parseBrief({ well: [], watch: [], tips: [] })).toBeNull();
    expect(parseClient(null)).toBeNull();
  });
});

describe("coach endpoint", () => {
  it("needs POST and valid markers", async () => {
    vi.stubEnv("GEMINI_API_KEY", "k");
    expect((await call({}, "GET")).status).toBe(405);
    expect((await call({ markers: [] })).status).toBe(400);
  });
  it("returns a cleaned brief from Gemini", async () => {
    vi.stubEnv("GEMINI_API_KEY", "k");
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(modelReply) }] } }] }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    const { status, json } = await call({ markers: [a1c, egfr], lifestyle: ["Sleep: 6 hours a night"] });
    expect(status).toBe(200);
    expect(json.brief.tips).toHaveLength(2);
    const sent = JSON.parse((fetchMock.mock.calls[0] as any)[1].body).contents[0].parts[0].text;
    expect(sent).toContain("Sleep: 6 hours a night");
  });
  it("reports a failed AI call", async () => {
    vi.stubEnv("GEMINI_API_KEY", "k");
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, json: async () => ({}) })));
    expect((await call({ markers: [a1c] })).status).toBe(502);
  });
});

describe("client helpers", () => {
  it("writes the doctor note from out-of-range results", () => {
    expect(outOfRange([a1c, egfr])).toEqual(["HbA1c"]);
    expect(doctorNote([])).toBeNull();
    expect(doctorNote(["HbA1c"])).toMatch(/^HbA1c is outside the normal range\. Talk with your doctor/);
    expect(doctorNote(["HbA1c", "LDL", "Vitamin D"])).toMatch(/^HbA1c, LDL and Vitamin D are outside/);
    expect(doctorNote(["a", "b", "c", "d"])).toMatch(/^4 results are outside/);
  });
  it("reads lines in screen order", () => {
    const b = parseClient(modelReply)!;
    expect(spokenLines(b, "See your doctor.")).toEqual([
      "Going well.", "Kidney markers have stayed in range.",
      "To watch.", "Up from 5.6 in 2021.",
      "Try this week.", "Take a 10-minute walk after dinner.", "Swap one red-meat meal for beans.",
      "See your doctor.",
    ]);
  });
  it("changes the cache key when results or habits change", () => {
    const k = coachCacheKey([a1c], ["Sleep: 6"]);
    expect(coachCacheKey([a1c], ["Sleep: 6"])).toBe(k);
    expect(coachCacheKey([{ ...a1c, latest: 6.1 }], ["Sleep: 6"])).not.toBe(k);
    expect(coachCacheKey([a1c], ["Sleep: 7"])).not.toBe(k);
  });
});
