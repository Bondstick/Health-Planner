import { describe, expect, it } from "vitest";
import { EMPTY_MEDICATION, cleanMedication, isCurrent, medicationSummary, sortMedications, type Medication } from "../src/lib/medications";

const today = new Date(2026, 10, 30); // Nov 30, 2026
const med = (extra: Partial<Medication>): Medication => ({ ...EMPTY_MEDICATION, id: extra.name ?? "x", name: "Test", ...extra });

describe("cleanMedication", () => {
  it("trims fields and gives a new medication an id", () => {
    const r = cleanMedication({ ...EMPTY_MEDICATION, name: "  Metformin ", dose: " 500 mg " });
    expect("med" in r && r.med.name).toBe("Metformin");
    expect("med" in r && r.med.dose).toBe("500 mg");
    expect("med" in r && r.med.id.length).toBeGreaterThan(0);
  });
  it("keeps the id when editing", () => {
    const r = cleanMedication(med({ id: "abc", name: "A" }));
    expect("med" in r && r.med.id).toBe("abc");
  });
  it("needs a name", () => {
    expect(cleanMedication({ ...EMPTY_MEDICATION, name: "  " })).toEqual({ error: "Please enter the medication name." });
  });
  it("rejects a stop date before the start date", () => {
    expect("error" in cleanMedication(med({ startDate: "2025-05-01", stopDate: "2025-01-01" }))).toBe(true);
  });
  it("rejects text over the limit", () => {
    expect("error" in cleanMedication(med({ notes: "x".repeat(501) }))).toBe(true);
  });
});

describe("current and past", () => {
  it("is current with no stop date or a future one", () => {
    expect(isCurrent(med({}), today)).toBe(true);
    expect(isCurrent(med({ stopDate: "2026-11-30" }), today)).toBe(true);
    expect(isCurrent(med({ stopDate: "2026-11-29" }), today)).toBe(false);
  });
  it("lists current first, then past", () => {
    const list = sortMedications(
      [med({ name: "Old", stopDate: "2024-01-01" }), med({ name: "B", startDate: "2020-01-01" }), med({ name: "A", startDate: "2025-01-01" })],
      today,
    );
    expect(list.map((m) => m.name)).toEqual(["A", "B", "Old"]);
  });
  it("summarises a medication on one line", () => {
    expect(medicationSummary(med({ dose: "10 mg", frequency: "once a day", startDate: "2024-03-01", reason: "cholesterol" }), today))
      .toBe("10 mg · once a day · since 2024-03-01 · for cholesterol");
    expect(medicationSummary(med({ startDate: "2023-01-01", stopDate: "2024-01-01" }), today)).toBe("2023-01-01 to 2024-01-01");
  });
});
