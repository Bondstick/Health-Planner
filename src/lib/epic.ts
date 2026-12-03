// Epic MyChart connection (SMART on FHIR, R4).
//
// The app is registered with Epic as a public client, so there is no secret:
// sign-in uses PKCE, and the token exchange happens in the browser. The access
// token is kept in memory for one import only. It is never saved anywhere.
//
// For now this talks only to Epic's sandbox. Real hospitals come at go-live.
import type { RawRow } from "./importRows";
import { MED_LIMITS, type Medication } from "./medications";

// A hospital system nofr can sign in to. Epic (MyChart) servers list their
// sign-in addresses here. Oracle Health (Cerner) servers find theirs from the
// server's /.well-known/smart-configuration when you click Connect.
export type HospitalServer = {
  id: string;
  name: string; // what the picker shows
  sub: string; // the line under the name
  portal: string; // the patient portal's name, used in messages ("Sign in to MyChart…")
  vendor: "epic" | "oracle";
  test?: boolean; // a sandbox with test patients, not a real hospital
  fhirBase: string;
  authorize?: string;
  token?: string;
};
export type EpicServer = HospitalServer;

export const EPIC_SANDBOX: HospitalServer = {
  id: "epic-sandbox",
  name: "MyChart",
  sub: "Test patients (Epic sandbox)",
  portal: "MyChart",
  vendor: "epic",
  test: true,
  fhirBase: "https://fhir.epic.com/interconnect-fhir-oauth/api/FHIR/R4",
  authorize: "https://fhir.epic.com/interconnect-fhir-oauth/oauth2/authorize",
  token: "https://fhir.epic.com/interconnect-fhir-oauth/oauth2/token",
};

// MU Health Care, from Oracle's list of patient-access servers
// (oracle-samples/ignite-endpoints, millennium_patient_r4_endpoints.json).
export const MU_HEALTH_CARE: HospitalServer = {
  id: "mu-health-care",
  name: "MU Health Care",
  sub: "University of Missouri Health Care, Columbia",
  portal: "MU Health Care",
  vendor: "oracle",
  fhirBase: "https://fhir-myrecord.cerner.com/r4/Vo3nb7XNL_9G2kQXBPPW3-r0QcpkrCy7",
};

export const ORACLE_SANDBOX: HospitalServer = {
  id: "oracle-sandbox",
  name: "Oracle Health test hospital",
  sub: "Test patients (Oracle Health sandbox)",
  portal: "the Oracle Health test portal",
  vendor: "oracle",
  test: true,
  fhirBase: "https://fhir-myrecord.cerner.com/r4/ec2458f2-1e24-41c8-b71b-0e701af7583d",
};

export const HOSPITALS: HospitalServer[] = [EPIC_SANDBOX, MU_HEALTH_CARE, ORACLE_SANDBOX];

// The picker groups hospitals by the system behind them. More Oracle Health
// hospitals only need adding to HOSPITALS.
export const SYSTEM_NAMES: Record<HospitalServer["vendor"], string> = { epic: "Epic", oracle: "Oracle Health (Cerner)" };

// Epic is registered with SMART v1 scopes; Oracle Health with SMART v2 (read + search).
export const EPIC_SCOPES = "openid fhirUser launch/patient patient/Patient.read patient/Observation.read patient/MedicationRequest.read";
export const ORACLE_SCOPES = "openid fhirUser launch/patient patient/Patient.rs patient/Observation.rs patient/MedicationRequest.rs";
export const CALLBACK_PATH = "/epic/callback";
export const ORACLE_CALLBACK_PATH = "/cerner/callback";

const PENDING_KEY = "epic-pending"; // set before leaving for the portal
const RETURN_KEY = "epic-return"; // what the portal sent back

export const epicClientId: string = (import.meta.env?.VITE_EPIC_CLIENT_ID as string | undefined)?.trim() ?? "";
export const oracleClientId: string = (import.meta.env?.VITE_CERNER_CLIENT_ID as string | undefined)?.trim() ?? "";

export function clientIdFor(server: HospitalServer): string {
  return server.vendor === "oracle" ? oracleClientId : epicClientId;
}

export function scopesFor(server: HospitalServer): string {
  return server.vendor === "oracle" ? ORACLE_SCOPES : EPIC_SCOPES;
}

export function redirectUri(origin: string, server: HospitalServer = EPIC_SANDBOX): string {
  return origin + (server.vendor === "oracle" ? ORACLE_CALLBACK_PATH : CALLBACK_PATH);
}

// Fill in the sign-in addresses from the server's SMART configuration when they aren't listed.
export async function withEndpoints(server: HospitalServer): Promise<HospitalServer> {
  if (server.authorize && server.token) return server;
  const res = await fetch(`${server.fhirBase}/.well-known/smart-configuration`, { headers: { Accept: "application/json" } });
  const conf = await res.json().catch(() => ({}));
  if (!res.ok || !conf.authorization_endpoint || !conf.token_endpoint) {
    throw new Error(`${server.name} didn't say where to sign in (${res.status})`);
  }
  return { ...server, authorize: conf.authorization_endpoint, token: conf.token_endpoint };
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
  server: HospitalServer,
  opts: { clientId: string; redirectUri: string; state: string; challenge: string },
): string {
  const p = new URLSearchParams({
    response_type: "code",
    client_id: opts.clientId,
    redirect_uri: opts.redirectUri,
    scope: scopesFor(server),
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
// Resolves to the small window, or null when the whole page is going to the portal.
export function startEpicSignIn(server: HospitalServer = EPIC_SANDBOX): Promise<Window | null> {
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
  const uri = redirectUri(window.location.origin, server);
  const go = async () => {
    const full = await withEndpoints(server);
    sessionStorage.setItem(PENDING_KEY, JSON.stringify({ verifier, state, server: full, redirectUri: uri }));
    const challenge = await codeChallenge(verifier);
    const url = authorizeUrl(full, { clientId: clientIdFor(full), redirectUri: uri, state, challenge });
    if (popup && !popup.closed) popup.location.href = url;
    else window.location.assign(url);
  };
  // Saved now too, so the card knows a sign-in is under way.
  sessionStorage.setItem(PENDING_KEY, JSON.stringify({ verifier, state, server, redirectUri: uri }));
  return go().then(
    () => popup,
    (e: Error) => {
      if (popup && !popup.closed) popup.close();
      sessionStorage.removeItem(PENDING_KEY);
      throw e;
    },
  );
}

type EpicReturn = { code: string | null; state: string | null; error: string | null; errorText: string | null };

// Called once at start-up. If this page is the MyChart callback:
// - in the small window: hand the result to the main page and close ("popup");
// - otherwise: keep the result, tidy the address bar back to "/" ("page").
export function captureEpicCallback(): "popup" | "page" | null {
  if (typeof window === "undefined" || ![CALLBACK_PATH, ORACLE_CALLBACK_PATH].includes(window.location.pathname)) return null;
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

export type EpicSession = { server: HospitalServer; accessToken: string; patient: string };

// Which hospital the sign-in under way in this tab is for, if any.
export function pendingServer(): HospitalServer | null {
  try {
    return JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? "null")?.server ?? null;
  } catch {
    return null;
  }
}

// Turn the code MyChart sent back into a token. Throws a plain-language message.
export async function finishEpicSignIn(): Promise<EpicSession> {
  const ret = JSON.parse(sessionStorage.getItem(RETURN_KEY) ?? "null");
  const pending = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? "null");
  sessionStorage.removeItem(RETURN_KEY);
  sessionStorage.removeItem(PENDING_KEY);
  const portal: string = pending?.server?.portal ?? "MyChart";
  if (!ret) throw new Error(`${portal} didn't send anything back.`);
  if (ret.error) {
    throw new Error(ret.error === "access_denied" ? `Sharing wasn't approved in ${portal}.` : `${portal} said: ${ret.errorText || ret.error}.`);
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
      client_id: clientIdFor(pending.server),
      code_verifier: pending.verifier,
    }).toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token || !data.patient) {
    throw new Error(`${pending.server.name} didn't accept the sign-in (${data.error_description || data.error || res.status}).`);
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
// signal stops it (Cancel); onPage hears how many have come in so far.
export type FetchOpts = { signal?: AbortSignal; onPage?: (soFar: number) => void };

async function searchAll<T>(s: EpicSession, type: string, params: Record<string, string>, what: string, opts: FetchOpts = {}): Promise<T[]> {
  const out: T[] = [];
  let url: string | undefined = `${s.server.fhirBase}/${type}?` + new URLSearchParams({ patient: s.patient, ...params }).toString();
  for (let page = 0; url && page < MAX_PAGES; page++) {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${s.accessToken}`, Accept: "application/fhir+json" },
      signal: opts.signal,
    });
    if (!res.ok) throw new Error(`${s.server.name} didn't return ${what} (${res.status}).`);
    const b = (await res.json()) as Bundle;
    for (const e of b.entry ?? []) if (e.resource?.resourceType === type) out.push(e.resource as T);
    opts.onPage?.(out.length);
    url = b.link?.find((l) => l.relation === "next")?.url;
  }
  return out;
}

export function fetchLabObservations(s: EpicSession, opts: FetchOpts = {}): Promise<FhirObservation[]> {
  // Oracle Health sends 10 a page unless asked, which makes a long history slow: ask for 100.
  const params: Record<string, string> = s.server.vendor === "oracle" ? { category: "laboratory", _count: "100" } : { category: "laboratory" };
  return searchAll<FhirObservation>(s, "Observation", params, "lab results", opts);
}

export function fetchActiveMedicationRequests(s: EpicSession, opts: FetchOpts = {}): Promise<FhirMedicationRequest[]> {
  // Oracle Health is asked for all of them; only active ones are kept further on.
  const params: Record<string, string> = s.server.vendor === "oracle" ? { _count: "100" } : { status: "active" };
  return searchAll<FhirMedicationRequest>(s, "MedicationRequest", params, "medications", opts);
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
  authoredOn?: string;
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

// prescribed: when it was ordered (YYYY-MM-DD), when the hospital says.
export type EpicMedication = { med: Medication; alreadyListed: boolean; prescribed?: string };

// Active MedicationRequests -> medications in the app's own shape (name, dose,
// how often, notes). One per name; names already in the list are flagged.
export function medicationRequestsToMeds(reqs: FhirMedicationRequest[], existing: Medication[]): EpicMedication[] {
  const have = new Set(existing.map((m) => m.name.trim().toLowerCase()));
  const seen = new Set<string>();
  const out: EpicMedication[] = [];
  // Newest order first, so a medication ordered several times keeps its latest date.
  const byDate = [...reqs].sort((a, b) => (b.authoredOn ?? "").localeCompare(a.authoredOn ?? ""));
  for (const r of byDate) {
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
      prescribed: /^\d{4}-\d{2}-\d{2}/.test(r.authoredOn ?? "") ? r.authoredOn!.slice(0, 10) : undefined,
    });
  }
  return out.sort((a, b) => a.med.name.localeCompare(b.med.name));
}

// "Tick the latest N": newest first (undated last), and only the N newest that
// aren't already in your list are ticked. 0 ticks none; null ticks every new one.
export function tickLatest<T extends EpicMedication & { include: boolean }>(meds: T[], n: number | null): T[] {
  const sorted = [...meds].sort(
    (a, b) => (b.prescribed ?? "").localeCompare(a.prescribed ?? "") || a.med.name.localeCompare(b.med.name),
  );
  let left = n ?? Infinity;
  return sorted.map((m) => {
    const include = !m.alreadyListed && left > 0;
    if (include) left--;
    return { ...m, include };
  });
}
