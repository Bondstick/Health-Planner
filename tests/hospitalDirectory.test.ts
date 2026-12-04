import { describe, expect, it } from "vitest";
import { nearby, searchDirectory, toServer, type DirectoryEntry } from "../src/lib/hospitalDirectory";
import { MU_HEALTH_CARE } from "../src/lib/epic";
import { initials } from "../src/HospitalDirectory";
// @ts-expect-error plain JS build script
import { buildList, tidyName } from "../scripts/oracle-hospitals.mjs";
import list from "../public/hospitals/oracle.json";

const dir = list as DirectoryEntry[];

describe("hospital directory", () => {
  it("has MU Health Care with its real server", () => {
    const mu = dir.find((e) => e.name === "MU Health Care")!;
    expect(mu.fhir).toBe(MU_HEALTH_CARE.fhirBase);
    expect(toServer(mu)).toBe(MU_HEALTH_CARE);
    expect(dir.length).toBeGreaterThan(1000);
    expect(dir.some((e) => /domain|production|cphy/i.test(e.name))).toBe(false);
  });
  it("searches by name, city or state, name matches first", () => {
    expect(searchDirectory(dir, "mu health")[0].name).toBe("MU Health Care");
    expect(searchDirectory(dir, "columbia mo").some((e) => e.name === "MU Health Care")).toBe(true);
    expect(searchDirectory(dir, "children's mercy").map((e) => e.name)).toContain("The Children's Mercy Hospital");
    expect(searchDirectory(dir, "")).toEqual([]);
    expect(searchDirectory(dir, "zzzz nothing")).toEqual([]);
  });
  it("lists nearby hospitals before small practices", () => {
    const mo = nearby(dir, "MO", 50);
    expect(mo.every((e) => e.state === "MO")).toBe(true);
    expect(mo[0].name).toMatch(/hospital|medical center|health|regional|university/i);
  });
  it("makes other Oracle hospitals into servers", () => {
    const s = toServer({ id: "abc", name: "Test Clinic", city: "Austin", state: "TX", fhir: "https://fhir-myrecord.cerner.com/r4/abc" });
    expect(s).toMatchObject({ id: "oracle:abc", vendor: "oracle", sub: "Austin, TX" });
  });
  it("tidies legal names and drops internal domains", () => {
    expect(tidyName("The Curators of X on behalf of University Health")).toBe("University Health");
    expect(tidyName("A Corp d/b/a St. Luke's Hospital")).toBe("St. Luke's Hospital");
    expect(tidyName("NORTH KANSAS CITY HOSPITAL")).toBe("North Kansas City Hospital");
    const bundle = { entry: [
      { resource: { resourceType: "Endpoint", id: "e1", status: "active", address: "https://x/r4/t1/" } },
      { resource: { resourceType: "Organization", name: "Domain K Test", endpoint: [{ reference: "Endpoint/e1" }] } },
    ] };
    expect(buildList(bundle)).toEqual([]);
    expect(initials("The Children's Mercy Hospital")).toBe("CM");
  });
});
