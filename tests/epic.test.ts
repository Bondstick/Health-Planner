import { describe, expect, it } from "vitest";
import { authorizeUrl, codeChallenge, EPIC_SANDBOX, observationsToRows, type FhirObservation } from "../src/lib/epic";
import { toImportRows, toResults } from "../src/lib/importRows";

const obs = (o: Partial<FhirObservation>): FhirObservation => ({ resourceType: "Observation", status: "final", ...o });

describe("Epic sign-in", () => {
  it("makes the RFC 7636 PKCE challenge", async () => {
    expect(await codeChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });

  it("builds the authorize address with aud, scopes and PKCE", () => {
    const u = new URL(authorizeUrl(EPIC_SANDBOX, { clientId: "abc", redirectUri: "https://x.app/epic/callback", state: "s1", challenge: "c1" }));
    expect(u.origin + u.pathname).toBe(EPIC_SANDBOX.authorize);
    expect(u.searchParams.get("aud")).toBe(EPIC_SANDBOX.fhirBase);
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("scope")).toContain("patient/Observation.read");
    expect(u.searchParams.get("redirect_uri")).toBe("https://x.app/epic/callback");
  });
});

describe("Epic lab results", () => {
  it("keeps each result's own range, unit, date and flag", () => {
    const { rows, unreadable } = observationsToRows([
      obs({
        code: { text: "LDL Cholesterol", coding: [{ system: "http://loinc.org", code: "13457-7" }] },
        effectiveDateTime: "2025-03-04T14:20:00Z",
        valueQuantity: { value: 132, unit: "mg/dL" },
        referenceRange: [{ high: { value: 99, unit: "mg/dL" } }],
        interpretation: [{ coding: [{ code: "H" }] }],
      }),
      obs({
        code: { coding: [{ display: "Glucose" }] },
        effectiveDateTime: "2025-03-04",
        valueQuantity: { value: 88, unit: "mg/dL" },
        referenceRange: [{ low: { value: 70 }, high: { value: 99 }, text: "70-99 mg/dL" }],
      }),
    ]);
    expect(unreadable).toEqual([]);
    expect(rows[0]).toMatchObject({ markerName: "LDL Cholesterol", reportDate: "2025-03-04", value: 132, unit: "mg/dL", referenceLow: null, referenceHigh: 99, rangeText: "<= 99 mg/dL", flag: "High" });
    expect(rows[1]).toMatchObject({ markerName: "Glucose", value: 88, referenceLow: 70, referenceHigh: 99, rangeText: "70-99 mg/dL", flag: undefined });
  });

  it("lists results with no plain number instead of adding them, and skips errors", () => {
    const { rows, unreadable } = observationsToRows([
      obs({ code: { text: "Hep C Ab" }, effectiveDateTime: "2024-01-01", valueString: "Negative" }),
      obs({ code: { text: "CRP" }, effectiveDateTime: "2024-01-01", valueQuantity: { value: 0.5, comparator: "<", unit: "mg/L" } }),
      obs({ status: "entered-in-error", code: { text: "Sodium" }, effectiveDateTime: "2024-01-01", valueQuantity: { value: 1 } }),
      obs({ code: { text: "Potassium" }, effectiveDateTime: "2024-01-01", valueString: "4.1" }),
    ]);
    expect(unreadable).toEqual(["Hep C Ab", "CRP"]);
    expect(rows.map((r) => [r.markerName, r.value])).toEqual([["Potassium", 4.1]]);
  });

  it("goes through the same review and save as a PDF import", () => {
    const { rows } = observationsToRows([
      obs({ code: { text: "Hemoglobin A1c" }, effectiveDateTime: "2023-06-01", valueQuantity: { value: 5.9, unit: "%" }, referenceRange: [{ high: { value: 5.6 } }], interpretation: [{ text: "High" }] }),
    ]);
    const review = toImportRows(rows, [], "epic");
    const saved = toResults(review, "MyChart");
    expect(Array.isArray(saved) && saved[0]).toMatchObject({ clinicName: "MyChart", reportDate: "2023-06-01", value: 5.9, referenceHigh: 5.6, flag: "High" });
  });
});

import { medicationRequestsToMeds, type FhirMedicationRequest } from "../src/lib/epic";

describe("Epic medications", () => {
  const req = (r: Partial<FhirMedicationRequest>): FhirMedicationRequest => ({ resourceType: "MedicationRequest", status: "active", ...r });

  it("maps name, dose, how often and the instructions", () => {
    const meds = medicationRequestsToMeds(
      [
        req({
          medicationCodeableConcept: { text: "atorvastatin 20 MG tablet" },
          dosageInstruction: [{ text: "Take 1 tablet by mouth daily", timing: { repeat: { frequency: 1, period: 1, periodUnit: "d" } }, doseAndRate: [{ doseQuantity: { value: 20, unit: "mg" } }] }],
        }),
        req({ medicationReference: { display: "Metformin 500 MG" }, dosageInstruction: [{ timing: { repeat: { frequency: 2, period: 1, periodUnit: "d" } } }] }),
        req({ medicationReference: { display: "Albuterol inhaler" }, dosageInstruction: [{ asNeededBoolean: true, timing: { code: { text: "Every 4 hours" } } }] }),
        req({ status: "stopped", medicationReference: { display: "Old drug" } }),
      ],
      [{ id: "1", name: "Metformin 500 mg", dose: "", frequency: "", notes: "" }],
    );
    expect(meds.map((m) => [m.med.name, m.med.dose, m.med.frequency, m.alreadyListed])).toEqual([
      ["Albuterol inhaler", "", "Every 4 hours, as needed", false],
      ["atorvastatin 20 MG tablet", "20 mg", "once a day", false],
      ["Metformin 500 MG", "", "twice a day", true],
    ]);
    expect(meds[1].med.notes).toBe("Take 1 tablet by mouth daily");
  });
});

import { HOSPITALS, MU_HEALTH_CARE, ORACLE_SANDBOX, redirectUri, withEndpoints } from "../src/lib/epic";

describe("Oracle Health (MU Health Care)", () => {
  it("lists MyChart and MU Health Care in the picker", () => {
    expect(HOSPITALS.map((h) => h.name)).toContain("MU Health Care");
    expect(MU_HEALTH_CARE.fhirBase).toBe("https://fhir-myrecord.cerner.com/r4/Vo3nb7XNL_9G2kQXBPPW3-r0QcpkrCy7");
  });

  it("uses the /cerner/callback address and SMART v2 scopes", () => {
    expect(redirectUri("https://x.app", MU_HEALTH_CARE)).toBe("https://x.app/cerner/callback");
    expect(redirectUri("https://x.app", EPIC_SANDBOX)).toBe("https://x.app/epic/callback");
    const u = new URL(
      authorizeUrl({ ...ORACLE_SANDBOX, authorize: "https://auth.example/authorize", token: "https://auth.example/token" }, {
        clientId: "abc", redirectUri: "https://x.app/cerner/callback", state: "s", challenge: "c",
      }),
    );
    expect(u.searchParams.get("scope")).toContain("patient/Observation.rs");
    expect(u.searchParams.get("aud")).toBe(ORACLE_SANDBOX.fhirBase);
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
  });

  it("finds the sign-in addresses from the SMART configuration", async () => {
    const realFetch = globalThis.fetch;
    let asked = "";
    globalThis.fetch = (async (url: string) => {
      asked = url;
      return new Response(JSON.stringify({ authorization_endpoint: "https://a/authorize", token_endpoint: "https://a/token" }), { status: 200 });
    }) as typeof fetch;
    try {
      const s = await withEndpoints(MU_HEALTH_CARE);
      expect(asked).toBe(MU_HEALTH_CARE.fhirBase + "/.well-known/smart-configuration");
      expect(s.authorize).toBe("https://a/authorize");
      expect(s.token).toBe("https://a/token");
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

import { tickLatest } from "../src/lib/epic";

describe("Tick the latest N medications", () => {
  const pick = (name: string, prescribed?: string, alreadyListed = false) => ({
    med: { id: "", name, dose: "", frequency: "", notes: "" }, alreadyListed, prescribed, include: !alreadyListed,
  });
  const meds = [pick("A", "2024-01-01"), pick("B", "2026-11-01"), pick("C"), pick("D", "2025-05-05", true), pick("E", "2026-01-01")];

  it("ticks only the N newest that aren't already listed, newest first", () => {
    const out = tickLatest(meds, 2);
    expect(out.map((m) => m.med.name)).toEqual(["B", "E", "D", "A", "C"]);
    expect(out.filter((m) => m.include).map((m) => m.med.name)).toEqual(["B", "E"]);
  });

  it("ticks none for 0 (the starting state) and every new one for null", () => {
    expect(tickLatest(meds, 0).some((m) => m.include)).toBe(false);
    expect(tickLatest(meds, null).filter((m) => m.include).map((m) => m.med.name)).toEqual(["B", "E", "A", "C"]);
  });

  it("keeps each medication's newest order date", () => {
    const r = (authoredOn: string) => ({ resourceType: "MedicationRequest" as const, status: "active", authoredOn, medicationReference: { display: "Lisinopril" } });
    const [m] = medicationRequestsToMeds([r("2022-03-01T10:00:00Z"), r("2026-02-02T10:00:00Z")], []);
    expect(m.prescribed).toBe("2026-02-02");
  });
});

import { clinicNamesFor } from "../src/EpicImport";
import { cleanMedication } from "../src/lib/medications";

describe("Delete results from this hospital", () => {
  it("matches the clinic names a hospital's results were saved under", () => {
    expect(clinicNamesFor(ORACLE_SANDBOX)).toEqual(["oracle health test hospital", "the oracle health test portal"]);
    expect(clinicNamesFor(EPIC_SANDBOX)).toEqual(["mychart"]);
    expect(clinicNamesFor(MU_HEALTH_CARE)).toEqual(["mu health care"]);
  });

  it("keeps the hospital a medication came from", () => {
    const c = cleanMedication({ id: "1", name: "Lisinopril", dose: "", frequency: "", notes: "", source: "oracle-sandbox" });
    expect("med" in c && c.med.source).toBe("oracle-sandbox");
  });
});
