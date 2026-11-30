import { describe, expect, it } from "vitest";
import { EMPTY_MEDICATION, cleanMedication, medicationSummary, sortMedications, type Medication } from "../src/lib/medications";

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
  it("rejects text over the limit", () => {
    expect("error" in cleanMedication(med({ notes: "x".repeat(501) }))).toBe(true);
  });
});

describe("list", () => {
  it("sorts by name", () => {
    expect(sortMedications([med({ name: "B" }), med({ name: "A" })]).map((m) => m.name)).toEqual(["A", "B"]);
  });
  it("summarises a medication on one line", () => {
    expect(medicationSummary(med({ dose: "10 mg", frequency: "once a day" }))).toBe("10 mg · once a day");
    expect(medicationSummary(med({}))).toBe("");
  });
});
