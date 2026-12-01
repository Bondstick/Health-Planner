// Phone health data: Health Connect in the Android app, Apple Health in the
// iPhone app. On the website these calls are never made: isPhoneApp() is false there.
import { Capacitor } from "@capacitor/core";
import { Health, type HealthDataType } from "@capgo/capacitor-health";
import { todayIso } from "./lifestyle";
import { summarizeDays, syncStart, type RawHealthData, type WearableDay } from "./wearables";

export const isAndroidApp = (): boolean => Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
export const isIosApp = (): boolean => Capacitor.isNativePlatform() && Capacitor.getPlatform() === "ios";
export const isPhoneApp = (): boolean => isAndroidApp() || isIosApp();
// What the person sees: "Apple Health" on iPhone, "Health Connect" on Android.
export const healthSourceName = (): string => (isIosApp() ? "Apple Health" : "Health Connect");

// Read only. On Android these must match the READ_ permissions in
// android/app/src/main/AndroidManifest.xml; on iPhone they're shown in Apple's permission sheet.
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
  // Apple Health has no 30-day read limit, so the full history is always readable there.
  return { kind: "connected", allowed: s.readAuthorized, history: isIosApp() || store(HISTORY_KEY) === "yes" };
}

// Shows Health Connect's (or Apple Health's) permission sheet. On iPhone, Apple
// never tells an app which reads were allowed: "allowed" there means "asked",
// and anything turned off simply reads back empty.
export async function connectHealthConnect(uid: string): Promise<HcStatus> {
  setSyncOff(uid, false);
  const s = await Health.requestAuthorization({ read: READ_TYPES, requestHistoryAccess: true });
  store(HISTORY_KEY, s.historyAccessAuthorized ? "yes" : "no");
  if (!s.readAuthorized.length) return { kind: "not-connected" };
  return { kind: "connected", allowed: s.readAuthorized, history: isIosApp() || Boolean(s.historyAccessAuthorized) };
}

// Android only. iPhone has no way for an app to open its Health permissions page.
export const openHealthConnectSettings = () => Health.openHealthConnectSettings();

// What each read returned, shown on the card under "Details" so a sync that
// finds nothing can be told apart from one that couldn't read.
export type ReadReport = { type: HealthDataType; allowed: boolean; count: number; error?: string };

const MAX_SAMPLES = 20000;

export type ReadResult = { days: WearableDay[]; report: ReadReport[]; from: string };

// Reads Health Connect or Apple Health and returns one summary per day.
export async function readHealthConnect(uid: string, status: Extract<HcStatus, { kind: "connected" }>): Promise<ReadResult> {
  const now = new Date();
  const start = syncStart(now, lastSyncDate(uid) || null, status.history);
  const range = { startDate: start.toISOString(), endDate: now.toISOString() };
  const report: ReadReport[] = [];

  // A type that isn't allowed, or has no data, comes back empty; errors are reported, not thrown.
  async function read<T>(type: HealthDataType, run: () => Promise<T[]>): Promise<T[]> {
    if (!status.allowed.includes(type)) {
      report.push({ type, allowed: false, count: 0 });
      return [];
    }
    try {
      const out = await run();
      report.push({ type, allowed: true, count: out.length });
      return out;
    } catch (err) {
      console.warn(`${healthSourceName()}: reading ${type} failed`, err);
      report.push({ type, allowed: true, count: 0, error: err instanceof Error ? err.message : String(err) });
      return [];
    }
  }
  const samples = (dataType: HealthDataType) =>
    read(dataType, async () => (await Health.readSamples({ dataType, limit: MAX_SAMPLES, ascending: true, ...range })).samples);
  // Steps are totalled by Health Connect / Apple Health itself so two apps (or the
  // iPhone and a watch) counting the same walk aren't added up.
  const steps = read("steps", async () =>
    (await Health.queryAggregated({ dataType: "steps", bucket: "day", aggregation: "sum", ...range })).samples,
  );

  const [stepBuckets, restingHr, weight, sleep, hrv, bloodPressure, glucose] = await Promise.all([
    steps,
    samples("restingHeartRate"),
    samples("weight"),
    samples("sleep"),
    samples("heartRateVariability"),
    samples("bloodPressure"),
    samples("bloodGlucose"),
  ]);
  const raw: RawHealthData = { steps: stepBuckets, restingHr, weight, sleep, hrv, bloodPressure, glucose };
  return { days: summarizeDays(raw), report, from: todayIso(start) };
}

export function markSynced(uid: string, date: string) {
  store(lastSyncKey(uid), date);
}
