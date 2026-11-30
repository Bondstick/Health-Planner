import { describe, expect, it } from "vitest";
import { ageFromDob, profileLabel } from "../src/lib/profile";
import { diffResults, resultDocId } from "../src/lib/cloud";
import type { Result } from "../src/lib/types";

const r = (markerName: string, reportDate: string, value: number, extra: Partial<Result> = {}): Result => ({
  reportDate,
  clinicName: "Test Clinic",
  markerName,
  value,
  unit: "mg/dL",
  referenceLow: null,
  referenceHigh: 200,
  ...extra,
});

describe("ageFromDob", () => {
  const today = new Date(2026, 10, 30); // Nov 30, 2026
  it("counts whole years", () => {
    expect(ageFromDob("1990-11-30", today)).toBe(36);
    expect(ageFromDob("1990-12-01", today)).toBe(35);
  });
  it("returns null for missing or bad dates", () => {
    expect(ageFromDob("", today)).toBeNull();
    expect(ageFromDob("30/11/1990", today)).toBeNull();
    expect(ageFromDob("2030-01-01", today)).toBeNull();
  });
  it("builds the top bar label", () => {
    expect(profileLabel({ name: "Sam", dob: "1990-01-01", gender: "Female" }, today)).toBe("Sam, 36, Female");
    expect(profileLabel({ name: "Sam", dob: "", gender: "" }, today)).toBe("Sam");
  });
});

describe("resultDocId", () => {
  it("is stable and has no slashes", () => {
    const id = resultDocId(r("HDL/LDL ratio", "2024-01-02", 3.1));
    expect(id).not.toContain("/");
    expect(id).toBe(resultDocId(r("hdl/ldl ratio", "2024-01-02", 3.1)));
  });
});

describe("diffResults", () => {
  it("writes only new or changed results and deletes removed ones", () => {
    const a = r("LDL", "2024-01-02", 120);
    const b = r("HDL", "2024-01-02", 50);
    const c = r("ALT", "2024-01-02", 30);
    const bFlagged = { ...b, flag: "Low" };
    const { put, remove } = diffResults([a, b], [bFlagged, c]);
    expect(put).toEqual([bFlagged, c]);
    expect(remove).toEqual([resultDocId(a)]);
  });
  it("does nothing when nothing changed", () => {
    const a = r("LDL", "2024-01-02", 120);
    expect(diffResults([a], [{ ...a }])).toEqual({ put: [], remove: [] });
  });
});

describe("withoutSample", () => {
  it("drops demo sample rows and keeps real ones", async () => {
    const { loadSample, withoutSample } = await import("../src/lib/storage");
    const sample = loadSample();
    const real = r("LDL cholesterol", "2025-03-01", 131);
    expect(withoutSample([...sample, real])).toEqual([real]);
  });
});
