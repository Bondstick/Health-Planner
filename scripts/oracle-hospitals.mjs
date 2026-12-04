// Builds public/hospitals/oracle.json, the hospitals and clinics people can
// search under "Connect hospital · Production", from Oracle Health's public list
// of patient-access FHIR servers:
//   git clone --depth 1 https://github.com/oracle-samples/ignite-endpoints
//   node scripts/oracle-hospitals.mjs ignite-endpoints/oracle_health_fhir_endpoints/millennium_patient_r4_endpoints.json
// Each entry: { id, name, city, state, fhir }. Internal or test domains are left out.
import { readFileSync, writeFileSync } from "node:fs";

const SKIP = /\b(domain|production|prod|test|testing|train|training|sandbox|cphy|demo|cert)\b|continuum of care/i;

const SMALL = new Set(["of", "and", "the", "for", "at", "in", "on", "de", "la"]);
export function tidyName(raw) {
  let n = String(raw || "").replace(/\s+/g, " ").trim().replace(/[’]/g, "'");
  // "The Curators ... on behalf of X" -> X; "A d/b/a B" or "A DBA B" -> B.
  n = n.replace(/^.* on behalf of /i, "");
  n = n.replace(/^.*\b(d\/b\/a|dba)\b\s*/i, "");
  // ALL CAPS -> Title Case (keep short acronyms like "MD", "PC", "LLC").
  if (n === n.toUpperCase() && /[A-Z]{4,}/.test(n)) {
    n = n.toLowerCase().replace(/\b[\p{L}']+/gu, (w, i) =>
      i > 0 && SMALL.has(w) ? w : /^(md|pc|llc|pa|do|dds|np)$/.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1),
    );
  }
  return n;
}

function titleCity(c) {
  const t = String(c).replace(/\s+/g, " ").trim();
  return t === t.toUpperCase() ? t.toLowerCase().replace(/\b\p{L}/gu, (x) => x.toUpperCase()) : t;
}

// Friendlier names where the legal name isn't what patients call it.
const RENAME = {
  Vo3nb7XNL_9G2kQXBPPW3: "MU Health Care",
};

export function buildList(bundle) {
  const endpoints = new Map();
  const orgs = [];
  for (const { resource: r } of bundle.entry || []) {
    if (r?.resourceType === "Endpoint" && r.status === "active") endpoints.set(r.id, r.address);
    else if (r?.resourceType === "Organization") orgs.push(r);
  }
  const out = [];
  const seen = new Set();
  for (const o of orgs) {
    const ref = o.endpoint?.[0]?.reference?.replace(/^Endpoint\//, "");
    const fhir = ref && endpoints.get(ref);
    if (!fhir || seen.has(ref) || SKIP.test(o.name || "")) continue;
    seen.add(ref);
    const a = o.address?.[0] || {};
    const base = fhir.replace(/\/$/, "");
    const tenant = base.split("/").pop();
    const rename = Object.entries(RENAME).find(([k]) => tenant.startsWith(k));
    out.push({
      id: tenant,
      name: rename ? rename[1] : tidyName(o.name),
      city: titleCity(a.city || ""),
      state: (a.state || "").toUpperCase().slice(0, 2),
      fhir: base,
    });
  }
  return out.filter((h) => h.name).sort((x, y) => x.name.localeCompare(y.name));
}

if (process.argv[2]) {
  const list = buildList(JSON.parse(readFileSync(process.argv[2], "utf8")));
  writeFileSync(new URL("../public/hospitals/oracle.json", import.meta.url), JSON.stringify(list) + "\n");
  console.log(`${list.length} hospitals and clinics written`);
}
