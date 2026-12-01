// Epic MyChart connection (SMART on FHIR, R4).
//
// The app is registered with Epic as a public client, so there is no secret:
// sign-in uses PKCE, and the token exchange happens in the browser. The access
// token is kept in memory for one import only. It is never saved anywhere.
//
// For now this talks only to Epic's sandbox. Real hospitals come at go-live.
import type { RawRow } from "./importRows";
import { MED_LIMITS, type Medication } from "./medications";

export const EPIC_SANDBOX = {
  name: "Epic sandbox (test patients)",
  fhirBase: "https://fhir.epic.com/interconnect-fhir-oauth/api/FHIR/R4",
  authorize: "https://fhir.epic.com/interconnect-fhir-oauth/oauth2/authorize",
  token: "https://fhir.epic.com/interconnect-fhir-oauth/oauth2/token",
};
export type EpicServer = typeof EPIC_SANDBOX;

export const EPIC_SCOPES = "openid fhirUser launch/patient patient/Patient.read patient/Observation.read patient/MedicationRequest.read";
export const CALLBACK_PATH = "/epic/callback";

const PENDING_KEY = "epic-pending"; // set before leaving for MyChart
const RETURN_KEY = "epic-return"; // what MyChart sent back

export const epicClientId: string = (import.meta.env?.VITE_EPIC_CLIENT_ID as string | undefined)?.trim() ?? "";

export function redirectUri(origin: string): string {
  return origin + CALLBACK_PATH;
}

// ---------- PKCE ----------

function base64Url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function randomString(bytes = 32): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return base64Url(a);
}

export async function codeChallenge(verifier: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64Url(new Uint8Array(hash));
}

export function authorizeUrl(
  server: EpicServer,
  opts: { clientId: string; redirectUri: string; state: string; challenge: string },
): string {
  const p = new URLSearchParams({
    response_type: "code",
    client_id: opts.clientId,
    redirect_uri: opts.redirectUri,
    scope: EPIC_SCOPES,
    state: opts.state,
    aud: server.fhirBase,
    code_challenge: opts.challenge,
    code_challenge_method: "S256",
  });
  return `${server.authorize}?${p.toString()}`;
}

// Name of the channel the small sign-in window uses to hand back what MyChart sent.
const CHANNEL = "epic-signin";
const POPUP_PREFIX = "p.";
const HANDOFF_KEY = "epic-handoff"; // the small window's answer, picked up and removed by the main page

// Start the MyChart sign-in. Opens a small window when the browser allows it,
// otherwise leaves this page for MyChart. The verifier and state wait in this
// tab's session storage. Call it straight from the click, so the window isn't blocked.
// Returns the small window, or null when the whole page is going to MyChart.
export function startEpicSignIn(server: EpicServer = EPIC_SANDBOX): Window | null {
  const w = 520;
  const h = 720;
  const left = Math.max(0, window.screenX + (window.outerWidth - w) / 2);
  const top = Math.max(0, window.screenY + (window.outerHeight - h) / 2);
  // Opened empty first, while still inside the click, then pointed at MyChart.
  // Clear any answer left over from an earlier try.
  try {
    localStorage.removeItem(HANDOFF_KEY);
  } catch {
    // Storage blocked.
  }
  const popup = window.open("", "epic-signin", `popup=yes,width=${w},height=${h},left=${left},top=${top}`);
  const verifier = randomString(48);
  // The state says which way the sign-in went, so the callback page knows
  // whether it is the small window. (A window's name doesn't survive the trip.)
  const state = (popup ? POPUP_PREFIX : "") + randomString(16);
  const uri = redirectUri(window.location.origin);
  sessionStorage.setItem(PENDING_KEY, JSON.stringify({ verifier, state, server, redirectUri: uri }));
  void codeChallenge(verifier).then((challenge) => {
    const url = authorizeUrl(server, { clientId: epicClientId, redirectUri: uri, state, challenge });
    if (popup && !popup.closed) popup.location.href = url;
    else window.location.assign(url);
  });
  return popup;
}

type EpicReturn = { code: string | null; state: string | null; error: string | null; errorText: string | null };

// Called once at start-up. If this page is the MyChart callback:
// - in the small window: hand the result to the main page and close ("popup");
// - otherwise: keep the result, tidy the address bar back to "/" ("page").
export function captureEpicCallback(): "popup" | "page" | null {
  if (typeof window === "undefined" || window.location.pathname !== CALLBACK_PATH) return null;
  const q = new URLSearchParams(window.location.search);
  const ret: EpicReturn = { code: q.get("code"), state: q.get("state"), error: q.get("error"), errorText: q.get("error_description") };
  window.history.replaceState(null, "", "/");
  if (ret.state?.startsWith(POPUP_PREFIX)) {
    // Three routes back. Epic's pages cut the link to the window that opened
    // them (and make it look closed), so the opener link alone isn't enough.
    try {
      localStorage.setItem(HANDOFF_KEY, JSON.stringify(ret));
    } catch {
      // Storage blocked: the routes below may still work.
    }
    try {
      if (window.opener && window.opener.location.origin === window.location.origin) {
        window.opener.postMessage({ type: CHANNEL, ret }, window.location.origin);
      }
    } catch {
      // No access to the opener: the channel below still reaches it.
    }
    try {
      const ch = new BroadcastChannel(CHANNEL);
      ch.postMessage(ret);
      ch.close();
    } catch {
      // Old browser: the message above is the only route.
    }
    setTimeout(() => window.close(), 800);
    return "popup";
  }
  sessionStorage.setItem(RETURN_KEY, JSON.stringify(ret));
  return "page";
}

// The main page waits here for the small window. Returns a function that stops listening.
export function onEpicPopupReturn(handle: () => void): () => void {
  let done = false;
  const take = (ret: EpicReturn | null) => {
    if (done || !ret || !ret.state?.startsWith(POPUP_PREFIX)) return;
    done = true;
    try {
      localStorage.removeItem(HANDOFF_KEY);
    } catch {
      // Nothing to tidy.
    }
    sessionStorage.setItem(RETURN_KEY, JSON.stringify(ret));
    stop();
    handle();
  };
  const readHandoff = () => {
    try {
      const raw = localStorage.getItem(HANDOFF_KEY);
      if (raw) take(JSON.parse(raw));
    } catch {
      // Unreadable: wait for another route.
    }
  };
  const onMessage = (e: MessageEvent) => {
    if (e.origin === window.location.origin && e.data?.type === CHANNEL) take(e.data.ret);
  };
  const onStorage = (e: StorageEvent) => {
    if (e.key === HANDOFF_KEY) readHandoff();
  };
  window.addEventListener("message", onMessage);
  window.addEventListener("storage", onStorage);
  window.addEventListener("focus", readHandoff);
  const timer = window.setInterval(readHandoff, 1000);
  let ch: BroadcastChannel | null = null;
  try {
    ch = new BroadcastChannel(CHANNEL);
    ch.onmessage = (e) => take(e.data);
  } catch {
    ch = null;
  }
  function stop() {
    window.removeEventListener("message", onMessage);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("focus", readHandoff);
    window.clearInterval(timer);
    ch?.close();
  }
  readHandoff(); // it may already be waiting
  return () => {
    done = true;
    stop();
  };
}

// True while a small-window sign-in started in this tab hasn't come back yet,
// so the card can pick up waiting again after you leave My Data and return.
export function waitingForEpicPopup(): boolean {
  try {
    const pending = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? "null");
    return Boolean(pending?.state?.startsWith(POPUP_PREFIX));
  } catch {
    return false;
  }
}

export function forgetEpicSignIn(): void {
  try {
    sessionStorage.removeItem(PENDING_KEY);
    localStorage.removeItem(HANDOFF_KEY);
  } catch {
    // Storage blocked.
  }
}

export function hasEpicReturn(): boolean {
  try {
    return sessionStorage.getItem(RETURN_KEY) !== null;
  } catch {
    return false;
  }
}

export type EpicSession = { server: EpicServer; accessToken: string; patient: string };

// Turn the code MyChart sent back into a token. Throws a plain-language message.
export async function finishEpicSignIn(): Promise<EpicSession> {
  const ret = JSON.parse(sessionStorage.getItem(RETURN_KEY) ?? "null");
  const pending = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? "null");
  sessionStorage.removeItem(RETURN_KEY);
  sessionStorage.removeItem(PENDING_KEY);
  if (!ret) throw new Error("MyChart didn't send anything back.");
  if (ret.error) {
    throw new Error(ret.error === "access_denied" ? "Sharing wasn't approved in MyChart." : `MyChart said: ${ret.errorText || ret.error}.`);
  }
  if (!pending || !ret.code || ret.state !== pending.state) {
    throw new Error("This sign-in didn't match the one started here. Please try again.");
  }
  const res = await fetch(pending.server.token, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: ret.code,
      redirect_uri: pending.redirectUri,
      client_id: epicClientId,
      code_verifier: pending.verifier,
    }).toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token || !data.patient) {
    throw new Error(`Epic didn't accept the sign-in (${data.error_description || data.error || res.status}).`);
  }
  return { server: pending.server, accessToken: data.access_token, patient: data.patient };
}

// ---------- reading lab results ----------

type Coding = { system?: string; code?: string; display?: string };
type Quantity = { value?: number; unit?: string; code?: string; comparator?: string };
export type FhirObservation = {
  resourceType: "Observation";
  status?: string;
  code?: { text?: string; coding?: Coding[] };
  effectiveDateTime?: string;
  effectivePeriod?: { start?: string };
  issued?: string;
  valueQuantity?: Quantity;
  valueString?: string;
  referenceRange?: { low?: Quantity; high?: Quantity; text?: string }[];
  interpretation?: { text?: string; coding?: Coding[] }[];
};
type Bundle = {
  resourceType: "Bundle";
  link?: { relation: string; url: string }[];
  entry?: { resource?: { resourceType?: string } }[];
};

const MAX_PAGES = 50;

// Every page of a FHIR search, keeping only resources of the given type.
async function searchAll<T>(s: EpicSession, type: string, params: Record<string, string>, what: string): Promise<T[]> {
  const out: T[] = [];
  let url: string | undefined = `${s.server.fhirBase}/${type}?` + new URLSearchParams({ patient: s.patient, ...params }).toString();
  for (let page = 0; url && page < MAX_PAGES; page++) {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${s.accessToken}`, Accept: "application/fhir+json" } });
    if (!res.ok) throw new Error(`Epic didn't return ${what} (${res.status}).`);
    const b = (await res.json()) as Bundle;
    for (const e of b.entry ?? []) if (e.resource?.resourceType === type) out.push(e.resource as T);
    url = b.link?.find((l) => l.relation === "next")?.url;
  }
  return out;
}

export function fetchLabObservations(s: EpicSession): Promise<FhirObservation[]> {
  return searchAll<FhirObservation>(s, "Observation", { category: "laboratory" }, "lab results");
}

export function fetchActiveMedicationRequests(s: EpicSession): Promise<FhirMedicationRequest[]> {
  return searchAll<FhirMedicationRequest>(s, "MedicationRequest", { status: "active" }, "medications");
}

const FLAGS: Record<string, string> = {
  H: "High", HH: "High", HU: "High", ">": "High",
  L: "Low", LL: "Low", LU: "Low", "<": "Low",
  A: "Abnormal", AA: "Abnormal",
};

function flagOf(o: FhirObservation): string | undefined {
  for (const i of o.interpretation ?? []) {
    for (const c of i.coding ?? []) if (c.code && FLAGS[c.code.toUpperCase()]) return FLAGS[c.code.toUpperCase()];
    const t = (i.text ?? "").toLowerCase();
    if (t.startsWith("high")) return "High";
    if (t.startsWith("low")) return "Low";
    if (t.startsWith("abnormal")) return "Abnormal";
  }
  return undefined;
}

function nameOf(o: FhirObservation): string {
  return (o.code?.text || o.code?.coding?.find((c) => c.display)?.display || "").trim();
}

function rangeTextOf(low: number | null, high: number | null, unit: string): string {
  const u = unit ? ` ${unit}` : "";
  if (low !== null && high !== null) return `${low} - ${high}${u}`;
  if (low !== null) return `>= ${low}${u}`;
  if (high !== null) return `<= ${high}${u}`;
  return "";
}

// FHIR lab Observations -> rows for the same review table the PDF import uses.
// Each result keeps its own range. Results with no number are listed, not added.
export function observationsToRows(obs: FhirObservation[]): { rows: RawRow[]; unreadable: string[] } {
  const rows: RawRow[] = [];
  const unreadable: string[] = [];
  for (const o of obs) {
    if (o.status && ["entered-in-error", "cancelled", "registered"].includes(o.status)) continue;
    const name = nameOf(o);
    if (!name) continue;
    const when = o.effectiveDateTime || o.effectivePeriod?.start || o.issued || "";
    const reportDate = /^\d{4}-\d{2}-\d{2}/.test(when) ? when.slice(0, 10) : "";
    const q = o.valueQuantity;
    let value = typeof q?.value === "number" ? q.value : NaN;
    if (Number.isNaN(value) && o.valueString && /^\s*-?\d+(\.\d+)?\s*$/.test(o.valueString)) value = Number(o.valueString);
    if (!Number.isFinite(value) || q?.comparator) {
      unreadable.push(name);
      continue;
    }
    const unit = (q?.unit || q?.code || "").trim();
    const rr = o.referenceRange?.[0];
    const low = typeof rr?.low?.value === "number" ? rr.low.value : null;
    const high = typeof rr?.high?.value === "number" ? rr.high.value : null;
    rows.push({
      markerName: name,
      reportDate,
      value,
      unit,
      rangeText: rr?.text?.trim() || rangeTextOf(low, high, unit),
      referenceLow: low,
      referenceHigh: high,
      flag: flagOf(o),
    });
  }
  return { rows, unreadable: [...new Set(unreadable)] };
}

// ---------- medications ----------

export type FhirMedicationRequest = {
  resourceType: "MedicationRequest";
  status?: string;
  medicationCodeableConcept?: { text?: string; coding?: Coding[] };
  medicationReference?: { display?: string };
  dosageInstruction?: {
    text?: string;
    patientInstruction?: string;
    timing?: { code?: { text?: string }; repeat?: { frequency?: number; period?: number; periodUnit?: string } };
    asNeededBoolean?: boolean;
    doseAndRate?: { doseQuantity?: Quantity }[];
  }[];
};

const UNIT_WORD: Record<string, string> = { h: "hour", d: "day", wk: "week", mo: "month" };

function frequencyOf(t: NonNullable<FhirMedicationRequest["dosageInstruction"]>[number] | undefined): string {
  if (!t) return "";
  const r = t.timing?.repeat;
  let f = "";
  if (r?.frequency && r.periodUnit && UNIT_WORD[r.periodUnit]) {
    const period = r.period && r.period !== 1 ? `every ${r.period} ${UNIT_WORD[r.periodUnit]}s` : `a ${UNIT_WORD[r.periodUnit]}`;
    const times = r.frequency === 1 ? "once" : r.frequency === 2 ? "twice" : `${r.frequency} times`;
    f = `${times} ${period}`;
  } else if (t.timing?.code?.text) {
    f = t.timing.code.text;
  }
  if (t.asNeededBoolean) f = f ? `${f}, as needed` : "as needed";
  return f;
}

const clip = (v: string, n: number) => (v.length > n ? v.slice(0, n - 1).trimEnd() + "…" : v);

export type EpicMedication = { med: Medication; alreadyListed: boolean };

// Active MedicationRequests -> medications in the app's own shape (name, dose,
// how often, notes). One per name; names already in the list are flagged.
export function medicationRequestsToMeds(reqs: FhirMedicationRequest[], existing: Medication[]): EpicMedication[] {
  const have = new Set(existing.map((m) => m.name.trim().toLowerCase()));
  const seen = new Set<string>();
  const out: EpicMedication[] = [];
  for (const r of reqs) {
    if (r.status && r.status !== "active") continue;
    const name = (r.medicationCodeableConcept?.text || r.medicationCodeableConcept?.coding?.find((c) => c.display)?.display || r.medicationReference?.display || "").trim();
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const d = r.dosageInstruction?.[0];
    const q = d?.doseAndRate?.[0]?.doseQuantity;
    const dose = typeof q?.value === "number" ? `${q.value}${q.unit ? " " + q.unit : ""}` : "";
    const notes = (d?.patientInstruction || d?.text || "").trim();
    out.push({
      med: {
        id: "",
        name: clip(name, MED_LIMITS.name),
        dose: clip(dose, MED_LIMITS.dose),
        frequency: clip(frequencyOf(d), MED_LIMITS.frequency),
        notes: clip(notes, MED_LIMITS.notes),
      },
      alreadyListed: have.has(name.toLowerCase()),
    });
  }
  return out.sort((a, b) => a.med.name.localeCompare(b.med.name));
}
