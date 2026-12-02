import { afterEach, describe, expect, it, vi } from "vitest";

// Sign-in and the daily limit are tested in guard.test.ts; here every caller is signed in.
vi.mock("../api/_lib/guard.js", () => ({
  requireUser: async () => ({ uid: "u1", token: "t" }),
  takeAiCall: async () => true,
}));
// @ts-expect-error plain JS serverless function
import handler from "../api/report.js";

function call(body: unknown) {
  let status = 0;
  let json: any = null;
  const res = { status: (c: number) => ((status = c), res), json: (j: unknown) => ((json = j), res) };
  return Promise.resolve(handler({ method: "POST", body }, res)).then(() => ({ status, json }));
}
const gemini = (text: string, finishReason = "STOP") =>
  vi.fn().mockResolvedValue({ ok: true, json: async () => ({ candidates: [{ finishReason, content: { parts: [{ text }] } }] }) });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("paste report text", () => {
  const twoLines = "LDL 120 on 11/28/2026 at Ridge Clinic\nA1c 10 on 11/28/2026 at Ridge Clinic";

  it("returns every result when the text has several entries", async () => {
    vi.stubEnv("GEMINI_API_KEY", "k");
    const reply = {
      status: "ready", reportDate: "2026-11-28", clinicName: "Ridge Clinic", skipped: [],
      rows: [
        { markerName: "LDL cholesterol", value: 120, unit: "mg/dL", rangeText: "", referenceLow: null, referenceHigh: null, flag: "", reportDate: "2026-11-28" },
        { markerName: "HbA1c", value: 10, unit: "%", rangeText: "", referenceLow: null, referenceHigh: null, flag: "", reportDate: "2026-11-28" },
      ],
    };
    vi.stubGlobal("fetch", gemini(JSON.stringify(reply)));
    const { status, json } = await call({ text: twoLines, answers: [] });
    expect(status).toBe(200);
    expect(json.rows.map((r: { markerName: string }) => r.markerName)).toEqual(["LDL cholesterol", "HbA1c"]);
  });

  it("turns off Gemini thinking so the answer isn't cut short", async () => {
    vi.stubEnv("GEMINI_API_KEY", "k");
    const spy = gemini(JSON.stringify({ status: "needs_info", questions: ["Which clinic?"] }));
    vi.stubGlobal("fetch", spy);
    await call({ text: twoLines, answers: [] });
    const sent = JSON.parse(spy.mock.calls[0][1].body as string);
    expect(sent.generationConfig.thinkingConfig).toEqual({ thinkingBudget: 0 });
    expect(sent.generationConfig.maxOutputTokens).toBeGreaterThanOrEqual(4000);
  });

  it("says plainly when the reply was cut off", async () => {
    vi.stubEnv("GEMINI_API_KEY", "k");
    vi.stubGlobal("fetch", gemini('{"status":"ready","rows":[{"markerName":"LDL', "MAX_TOKENS"));
    const { status, json } = await call({ text: twoLines, answers: [] });
    expect(status).toBe(502);
    expect(json.error).toMatch(/too long/);
  });
});
