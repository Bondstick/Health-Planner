import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error plain JS serverless helper
import { DAILY_AI_LIMIT, bearerToken, requireUser, takeAiCall, todayUtc } from "../api/_lib/guard.js";
// @ts-expect-error plain JS serverless function
import explain from "../api/explain.js";

function fakeRes() {
  const out = { status: 0, json: null as any };
  const res = { status: (c: number) => ((out.status = c), res), json: (j: unknown) => ((out.json = j), res) };
  return { res, out };
}

function firestoreReturns(count: number) {
  return vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ writeResults: [{ transformResults: [{ integerValue: String(count) }] }] }),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("sign-in check", () => {
  it("reads only a Bearer token", () => {
    expect(bearerToken({ headers: { authorization: "Bearer abc.def" } })).toBe("abc.def");
    expect(bearerToken({ headers: { authorization: "abc" } })).toBeNull();
    expect(bearerToken({ headers: {} })).toBeNull();
  });

  it("turns away callers with no token or a fake one, before any AI call", async () => {
    vi.stubEnv("VITE_FIREBASE_PROJECT_ID", "demo-proj");
    vi.stubEnv("GEMINI_API_KEY", "k");
    for (const headers of [{}, { authorization: "Bearer not-a-real-token" }]) {
      const { res, out } = fakeRes();
      expect(await requireUser({ headers }, res)).toBeNull();
      expect(out.status).toBe(401);
    }
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const { res, out } = fakeRes();
    await explain({ method: "POST", headers: {}, body: { marker: "MCV" } }, res);
    expect(out.status).toBe(401);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("daily limit", () => {
  const user = { uid: "u1", token: "tok" };

  it("adds one to today's count as the signed-in user", async () => {
    vi.stubEnv("VITE_FIREBASE_PROJECT_ID", "demo-proj");
    const fetchSpy = firestoreReturns(3);
    vi.stubGlobal("fetch", fetchSpy);
    const { res } = fakeRes();
    expect(await takeAiCall(user, res)).toBe(true);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toContain("projects/demo-proj/databases/(default)/documents:commit");
    expect(init.headers.Authorization).toBe("Bearer tok");
    const write = JSON.parse(init.body).writes[0].transform;
    expect(write.document).toMatch(new RegExp(`/users/u1/aiUsage/${todayUtc()}$`));
    expect(write.fieldTransforms[0]).toEqual({ fieldPath: "count", increment: { integerValue: "1" } });
  });

  it(`allows ${DAILY_AI_LIMIT} calls a day, then says to try tomorrow`, async () => {
    vi.stubGlobal("fetch", firestoreReturns(DAILY_AI_LIMIT));
    expect(await takeAiCall(user, fakeRes().res)).toBe(true);
    vi.stubGlobal("fetch", firestoreReturns(DAILY_AI_LIMIT + 1));
    const { res, out } = fakeRes();
    expect(await takeAiCall(user, res)).toBe(false);
    expect(out.status).toBe(429);
  });

  it("refuses when the count can't be saved", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) }));
    const { res, out } = fakeRes();
    expect(await takeAiCall(user, res)).toBe(false);
    expect(out.status).toBe(503);
  });
});
