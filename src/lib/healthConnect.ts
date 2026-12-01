// Health Connect access, only inside the Android app. On the website these
// calls are never made: isAndroidApp() is false there.
import { Capacitor } from "@capacitor/core";
import { Health, type HealthDataType } from "@capgo/capacitor-health";
import { summarizeDays, syncStart, type RawHealthData, type WearableDay } from "./wearables";

export const isAndroidApp = (): boolean => Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";

// Read only. These must match the READ_ permissions in android/app/src/main/AndroidManifest.xml.
const READ_TYPES: HealthDataType[] = [
  "steps",
  "sleep",
  "restingHeartRate",
  "heartRateVariability",
  "weight",
  "bloodPressure",
  "bloodGlucose",
];

export type HcStatus =
  | { kind: "unavailable"; reason?: string } // Health Connect missing or needs an update
  | { kind: "not-connected" } // nothing allowed yet
  | { kind: "connected"; allowed: HealthDataType[]; history: boolean };

const HISTORY_KEY = "health-planner-hc-history";
const lastSyncKey = (uid: string) => `health-planner-hc-last-sync-${uid}`;

function store(key: string, value?: string): string | null {
  try {
    if (value !== undefined) localStorage.setItem(key, value);
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export const lastSyncDate = (uid: string) => store(lastSyncKey(uid));

// "Disconnect" in Health Planner: stop syncing on this phone. Health Connect has no
// way for an app to remove its own access, so the person removes it in Health Connect.
const offKey = (uid: string) => `health-planner-hc-off-${uid}`;
export const isSyncOff = (uid: string) => store(offKey(uid)) === "yes";
export function setSyncOff(uid: string, off: boolean) {
  store(offKey(uid), off ? "yes" : "no");
  if (off) store(lastSyncKey(uid), ""); // reconnecting reads the full history again
}

export async function healthConnectStatus(uid: string): Promise<HcStatus> {
  const a = await Health.isAvailable();
  if (!a.available) return { kind: "unavailable", reason: a.reason };
  if (isSyncOff(uid)) return { kind: "not-connected" };
  const s = await Health.checkAuthorization({ read: READ_TYPES });
  if (!s.readAuthorized.length) return { kind: "not-connected" };
  return { kind: "connected", allowed: s.readAuthorized, history: store(HISTORY_KEY) === "yes" };
}

// Shows Health Connect's permission sheet.
export async function connectHealthConnect(uid: string): Promise<HcStatus> {
  setSyncOff(uid, false);
  const s = await Health.requestAuthorization({ read: READ_TYPES, requestHistoryAccess: true });
  store(HISTORY_KEY, s.historyAccessAuthorized ? "yes" : "no");
  if (!s.readAuthorized.length) return { kind: "not-connected" };
  return { kind: "connected", allowed: s.readAuthorized, history: Boolean(s.historyAccessAuthorized) };
}

export const openHealthConnectSettings = () => Health.openHealthConnectSettings();

// A type that isn't allowed, or has no data, just comes back empty.
async function safe<T>(what: string, run: () => Promise<T[]>): Promise<T[]> {
  try {
    return await run();
  } catch (err) {
    console.warn(`Health Connect: reading ${what} failed`, err);
    return [];
  }
}

const MAX_SAMPLES = 20000;

// Reads Health Connect and returns one summary per day.
export async function readHealthConnect(uid: string, status: Extract<HcStatus, { kind: "connected" }>): Promise<WearableDay[]> {
  const now = new Date();
  const range = { startDate: syncStart(now, lastSyncDate(uid) || null, status.history).toISOString(), endDate: now.toISOString() };
  const ok = (t: HealthDataType) => status.allowed.includes(t);
  const daily = (dataType: HealthDataType, aggregation: "sum" | "average") =>
    ok(dataType)
      ? safe(dataType, async () => (await Health.queryAggregated({ dataType, bucket: "day", aggregation, ...range })).samples)
      : Promise.resolve([]);
  const samples = (dataType: HealthDataType) =>
    ok(dataType)
      ? safe(dataType, async () => (await Health.readSamples({ dataType, limit: MAX_SAMPLES, ascending: true, ...range })).samples)
      : Promise.resolve([]);

  const [steps, restingHr, weight, sleep, hrv, bloodPressure, glucose] = await Promise.all([
    daily("steps", "sum"),
    daily("restingHeartRate", "average"),
    daily("weight", "average"),
    samples("sleep"),
    samples("heartRateVariability"),
    samples("bloodPressure"),
    samples("bloodGlucose"),
  ]);
  const raw: RawHealthData = { steps, restingHr, weight, sleep, hrv, bloodPressure, glucose };
  return summarizeDays(raw);
}

export function markSynced(uid: string, date: string) {
  store(lastSyncKey(uid), date);
}
