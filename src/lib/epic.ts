// Epic MyChart connection (SMART on FHIR, R4).
//
// The app is registered with Epic as a public client, so there is no secret:
// sign-in uses PKCE, and the token exchange happens in the browser. The access
// token is kept in memory for one import only. It is never saved anywhere.
//
// For now this talks only to Epic's sandbox. Real hospitals come at go-live.
import type { RawRow } from "./importRows";

export const EPIC_SANDBOX = {
  name: "Epic sandbox (test patients)",
  fhirBase: "https://fhir.epic.com/interconnect-fhir-oauth/api/FHIR/R4",
  authorize: "https://fhir.epic.com/interconnect-fhir-oauth/oauth2/authorize",
  token: "https://fhir.epic.com/interconnect-fhir-oauth/oauth2/token",
};
export type EpicServer = typeof EPIC_SANDBOX;

export const EPIC_SCOPES = "openid fhirUser launch/patient patient/Patient.read patient/Observation.read";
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

// Leave for MyChart. The verifier and state wait in this tab's session storage.
export async function startEpicSignIn(server: EpicServer = EPIC_SANDBOX): Promise<void> {
  const verifier = randomString(48);
  const state = randomString(16);
  const uri = redirectUri(window.location.origin);
  sessionStorage.setItem(PENDING_KEY, JSON.stringify({ verifier, state, server, redirectUri: uri }));
  window.location.assign(
    authorizeUrl(server, { clientId: epicClientId, redirectUri: uri, state, challenge: await codeChallenge(verifier) }),
  );
}

// ---------- coming back from MyChart ----------

// Called once at start-up. If this page is the MyChart callback, keep what it
// sent and tidy the address bar back to "/". Returns true when it was.
export function captureEpicCallback(): boolean {
  if (typeof window === "undefined" || window.location.pathname !== CALLBACK_PATH) return false;
  const q = new URLSearchParams(window.location.search);
  sessionStorage.setItem(
    RETURN_KEY,
    JSON.stringify({ code: q.get("code"), state: q.get("state"), error: q.get("error"), errorText: q.get("error_description") }),
  );
  window.history.replaceState(null, "", "/");
  return true;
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

export async function fetchLabObservations(s: EpicSession): Promise<FhirObservation[]> {
  const out: FhirObservation[] = [];
  let url: string | undefined =
    `${s.server.fhirBase}/Observation?` + new URLSearchParams({ patient: s.patient, category: "laboratory" }).toString();
  for (let page = 0; url && page < MAX_PAGES; page++) {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${s.accessToken}`, Accept: "application/fhir+json" } });
    if (!res.ok) throw new Error(`Epic didn't return lab results (${res.status}).`);
    const b = (await res.json()) as Bundle;
    for (const e of b.entry ?? []) if (e.resource?.resourceType === "Observation") out.push(e.resource as FhirObservation);
    url = b.link?.find((l) => l.relation === "next")?.url;
  }
  return out;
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
