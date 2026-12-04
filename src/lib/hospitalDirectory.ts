// The real-hospital search under "Connect hospital · Production": Oracle Health's
// public list of patient-access servers (public/hospitals/oracle.json, built by
// scripts/oracle-hospitals.mjs), plus the hospitals this person has connected.
import { MU_HEALTH_CARE, type HospitalServer } from "./epic";

export type DirectoryEntry = { id: string; name: string; city: string; state: string; fhir: string };

export const US_STATES: [string, string][] = [
  ["AL", "Alabama"], ["AK", "Alaska"], ["AZ", "Arizona"], ["AR", "Arkansas"], ["CA", "California"], ["CO", "Colorado"],
  ["CT", "Connecticut"], ["DE", "Delaware"], ["DC", "District of Columbia"], ["FL", "Florida"], ["GA", "Georgia"],
  ["HI", "Hawaii"], ["ID", "Idaho"], ["IL", "Illinois"], ["IN", "Indiana"], ["IA", "Iowa"], ["KS", "Kansas"],
  ["KY", "Kentucky"], ["LA", "Louisiana"], ["ME", "Maine"], ["MD", "Maryland"], ["MA", "Massachusetts"], ["MI", "Michigan"],
  ["MN", "Minnesota"], ["MS", "Mississippi"], ["MO", "Missouri"], ["MT", "Montana"], ["NE", "Nebraska"], ["NV", "Nevada"],
  ["NH", "New Hampshire"], ["NJ", "New Jersey"], ["NM", "New Mexico"], ["NY", "New York"], ["NC", "North Carolina"],
  ["ND", "North Dakota"], ["OH", "Ohio"], ["OK", "Oklahoma"], ["OR", "Oregon"], ["PA", "Pennsylvania"], ["RI", "Rhode Island"],
  ["SC", "South Carolina"], ["SD", "South Dakota"], ["TN", "Tennessee"], ["TX", "Texas"], ["UT", "Utah"], ["VT", "Vermont"],
  ["VA", "Virginia"], ["WA", "Washington"], ["WV", "West Virginia"], ["WI", "Wisconsin"], ["WY", "Wyoming"],
];

const MU_TENANT = MU_HEALTH_CARE.fhirBase.split("/").pop();

// A directory entry as a hospital nofr can sign in to. MU keeps its own id, so
// its "Connected" status and tagged medications carry over.
export function toServer(e: DirectoryEntry): HospitalServer {
  if (e.id === MU_TENANT) return MU_HEALTH_CARE;
  const where = [e.city, e.state].filter(Boolean).join(", ");
  return { id: `oracle:${e.id}`, name: e.name, sub: where, portal: e.name, vendor: "oracle", fhirBase: e.fhir };
}

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]+/g, " ");

// Every word typed must start a word in the name, city or state. Names that
// start with the words come first, then the rest alphabetically.
export function searchDirectory(list: DirectoryEntry[], query: string, limit = 30): DirectoryEntry[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const scored: { e: DirectoryEntry; score: number }[] = [];
  for (const e of list) {
    const stateName = US_STATES.find(([c]) => c === e.state)?.[1] ?? "";
    const hay = fold(`${e.name} ${e.city} ${e.state} ${stateName}`).split(/\s+/);
    if (!words.every((w) => hay.some((h) => h.startsWith(w)))) continue;
    const name = fold(e.name);
    scored.push({ e, score: name.startsWith(words.join(" ")) ? 0 : fold(e.name).split(/\s+/).some((h) => h.startsWith(words[0])) ? 1 : 2 });
  }
  return scored
    .sort((a, b) => a.score - b.score || a.e.name.localeCompare(b.e.name))
    .slice(0, limit)
    .map((x) => x.e);
}

// Hospitals in one state, hospitals ("Hospital", "Medical Center", "Health") before small practices.
export function nearby(list: DirectoryEntry[], state: string, limit = 8): DirectoryEntry[] {
  const big = /hospital|medical center|health|regional|university/i;
  return list
    .filter((e) => e.state === state)
    .sort((a, b) => Number(!big.test(a.name)) - Number(!big.test(b.name)) || a.name.localeCompare(b.name))
    .slice(0, limit);
}

let cache: Promise<DirectoryEntry[]> | null = null;
export function loadDirectory(): Promise<DirectoryEntry[]> {
  cache ??= fetch("/hospitals/oracle.json")
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`status ${r.status}`))))
    .catch((e) => {
      cache = null;
      throw e;
    });
  return cache;
}

const STATE_KEY = "nofr-near-state";
export function readNearState(): string {
  try {
    return localStorage.getItem(STATE_KEY) || "";
  } catch {
    return "";
  }
}
export function saveNearState(s: string): void {
  try {
    localStorage.setItem(STATE_KEY, s);
  } catch {
    // Not kept.
  }
}
