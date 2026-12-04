import { describe, expect, it } from "vitest";
import { allowedEmails, hasProduction } from "../api/flags.js";
import { HOSPITALS } from "../src/lib/epic";

describe("real hospitals only for listed accounts", () => {
  it("reads the email list", () => {
    expect(allowedEmails(" A@x.com, b@y.com ,,")).toEqual(["a@x.com", "b@y.com"]);
    expect(allowedEmails(undefined)).toEqual([]);
  });
  it("lets in listed emails, any case, and everyone with *", () => {
    expect(hasProduction("A@X.com", "a@x.com,b@y.com")).toBe(true);
    expect(hasProduction("c@z.com", "a@x.com")).toBe(false);
    expect(hasProduction("", "a@x.com")).toBe(false);
    expect(hasProduction("c@z.com", "")).toBe(false);
    expect(hasProduction("c@z.com", "*")).toBe(true);
  });
  it("splits hospitals into test and real", () => {
    expect(HOSPITALS.filter((h) => h.test).map((h) => h.id).sort()).toEqual(["epic-sandbox", "oracle-sandbox"]);
    expect(HOSPITALS.filter((h) => !h.test).map((h) => h.id)).toEqual(["mu-health-care"]);
  });
});
