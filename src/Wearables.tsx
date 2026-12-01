import { useCallback, useEffect, useRef, useState } from "react";
import { deleteAllCloudWearables, loadCloudWearables, saveCloudWearables } from "./lib/cloud";
import {
  connectHealthConnect,
  healthConnectStatus,
  healthSourceName,
  isIosApp,
  isPhoneApp,
  markSynced,
  openHealthConnectSettings,
  readHealthConnect,
  type ReadResult,
  setSyncOff,
  type HcStatus,
} from "./lib/healthConnect";
import { todayIso } from "./lib/lifestyle";
import { latestDay, wearableLines, type WearableDay } from "./lib/wearables";

export type WearablesState = {
  days: WearableDay[];
  status: "loading" | "ready" | "error";
  onRetry: () => void;
  // Phone app only (Android or iPhone).
  native: boolean;
  hc: HcStatus | null;
  syncing: boolean;
  syncMessage: string | null;
  lastRead: ReadResult | null; // what the last sync read, for the Details list
  onConnect: () => void;
  onSync: () => void;
  // Stops syncing on this phone; optionally deletes what was saved to the account.
  onDisconnect: (deleteSaved: boolean) => Promise<boolean>;
};

// Loads the saved daily summaries. In the phone app it also syncs from Health
// Connect (Android) or Apple Health (iPhone) once when the app opens, if already allowed.
export function useWearables(uid: string): WearablesState {
  const native = isPhoneApp();
  const [days, setDays] = useState<WearableDay[]>([]);
  const [status, setStatus] = useState<WearablesState["status"]>("loading");
  const [attempt, setAttempt] = useState(0);
  const [hc, setHc] = useState<HcStatus | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [lastRead, setLastRead] = useState<ReadResult | null>(null);
  const autoSynced = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    loadCloudWearables(uid)
      .then((list) => {
        if (cancelled) return;
        setDays(list);
        setStatus("ready");
      })
      .catch((err) => {
        console.error("Loading wearable data failed", err);
        if (!cancelled) setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [uid, attempt]);

  const sync = useCallback(
    async (current: HcStatus | null) => {
      if (!current || current.kind !== "connected") return;
      setSyncing(true);
      setSyncMessage(null);
      try {
        const result = await readHealthConnect(uid, current);
        setLastRead(result);
        const fresh = result.days;
        await saveCloudWearables(uid, fresh);
        markSynced(uid, todayIso());
        setDays((list) => {
          const byDate = new Map(list.map((d) => [d.date, d]));
          for (const d of fresh) byDate.set(d.date, d);
          return [...byDate.values()];
        });
        setSyncMessage(fresh.length ? `Synced ${fresh.length} ${fresh.length === 1 ? "day" : "days"}.` : `Synced. ${healthSourceName()} had no readings since ${result.from}.`);
      } catch (err) {
        console.error(`${healthSourceName()} sync failed`, err);
        setSyncMessage("Couldn't sync. Check your connection and try again.");
      }
      setSyncing(false);
    },
    [uid],
  );

  // Checks Health Connect when the app opens, and again whenever the person comes
  // back to it (for example after changing permissions in Health Connect).
  useEffect(() => {
    if (!native) return;
    let cancelled = false;
    const check = () =>
      healthConnectStatus(uid)
        .then((s) => {
          if (cancelled) return;
          setHc(s);
          if (s.kind === "connected" && !autoSynced.current) {
            autoSynced.current = true;
            void sync(s);
          }
          if (s.kind !== "connected") autoSynced.current = false;
        })
        .catch((err) => {
          console.error("Health Connect check failed", err);
          if (!cancelled) setHc({ kind: "unavailable" });
        });
    void check();
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [native, uid, sync]);

  return {
    days,
    status,
    onRetry: () => setAttempt((n) => n + 1),
    native,
    hc,
    syncing,
    syncMessage,
    lastRead,
    onConnect: () => {
      connectHealthConnect(uid)
        .then((s) => {
          setHc(s);
          if (s.kind === "connected") {
            autoSynced.current = true;
            void sync(s);
          }
          else setSyncMessage(`Nothing was allowed. You can try again, or change it in ${healthSourceName()} settings.`);
        })
        .catch((err) => {
          console.error("Health Connect permission failed", err);
          setSyncMessage(`Couldn't open ${healthSourceName()}.`);
        });
    },
    onSync: () => void sync(hc),
    onDisconnect: async (deleteSaved) => {
      try {
        if (deleteSaved) {
          await deleteAllCloudWearables(uid);
          setDays([]);
        }
        setSyncOff(uid, true);
        autoSynced.current = false;
        setHc({ kind: "not-connected" });
        setSyncMessage(
          deleteSaved
            ? "Disconnected and your wearable data was deleted from your account."
            : "Disconnected. Health Planner won't sync from this phone until you connect again.",
        );
        return true;
      } catch (err) {
        console.error(`Disconnecting ${healthSourceName()} failed`, err);
        return false;
      }
    },
  };
}

// Steps, sleep and heart data from the phone. Read-only on the website;
// in the phone app it also has Connect and Sync buttons.
export function WearablesCard({ state }: { state: WearablesState }) {
  const { days, status, native } = state;
  const latest = latestDay(days);
  const count = days.length;

  if (!native && status === "ready" && !latest) return null; // nothing to show on the website yet

  return (
    <div className="card wearables-card">
      <h2>Wearables</h2>
      {native && <HealthConnectControls state={state} />}
      {status === "loading" && <p className="muted">Loading your wearable data…</p>}
      {status === "error" && (
        <>
          <p className="muted">Couldn't load your wearable data.</p>
          <button className="btn secondary" onClick={state.onRetry}>Try again</button>
        </>
      )}
      {status === "ready" && latest && (
        <>
          <p className="muted small">Latest day, {latest.date}</p>
          <ul className="habit-list">{wearableLines(latest).map((l) => <li key={l}>{l}</li>)}</ul>
          <p className="muted small">{count} {count === 1 ? "day" : "days"} saved from your phone.</p>
        </>
      )}
    </div>
  );
}

function HealthConnectControls({ state }: { state: WearablesState }) {
  const { hc, syncMessage } = state;
  const name = healthSourceName();
  if (!hc) return <p className="muted">Checking {name}…</p>;
  if (hc.kind === "unavailable" && isIosApp()) {
    return <p className="muted">Apple Health isn't available on this device. It works on iPhone, not iPad.</p>;
  }
  if (hc.kind === "unavailable") {
    return (
      <>
        <p className="muted">
          Health Connect isn't ready on this phone. On Android 13 or older, install or update "Health Connect" from the Play Store, then come back.
        </p>
        <button className="btn secondary" onClick={openSettings}>Open Health Connect</button>
      </>
    );
  }
  if (hc.kind === "not-connected") {
    return (
      <>
        <p className="muted">
          Bring in steps, sleep, resting heart rate, HRV, weight, blood pressure and glucose from {name}. Health Planner only reads; it never changes your {name} data.
        </p>
        <button className="btn full" onClick={state.onConnect}>Connect {name}</button>
        {syncMessage && <p className="muted" role="status">{syncMessage}</p>}
      </>
    );
  }
  const historyNote = hc.history ? null : "Only the last 30 days can be read on this phone.";
  return <ConnectedControls state={state} historyNote={historyNote} />;
}

const openSettings = () => void openHealthConnectSettings().catch(() => {});

// iPhone has no button that opens an app's Health permissions, so say where they are.
const IOS_PERMISSIONS = "open the Health app, tap your picture at the top, then Apps, then Health Planner";

function ConnectedControls({ state, historyNote }: { state: WearablesState; historyNote: string | null }) {
  const { syncing, syncMessage, days } = state;
  const ios = isIosApp();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function disconnect(deleteSaved: boolean) {
    setBusy(true);
    setError(null);
    if (await state.onDisconnect(deleteSaved)) setConfirming(false);
    else setError("Couldn't finish. Check your connection and try again.");
    setBusy(false);
  }

  return (
    <>
      <p className="muted small">Connected to {healthSourceName()}.</p>
      <div className="row">
        <button className="btn" disabled={syncing} onClick={state.onSync}>{syncing ? "Syncing…" : "Sync now"}</button>
        {!ios && <button className="btn secondary" onClick={openSettings}>Manage permissions</button>}
      </div>
      {ios && <p className="muted small">To change what Health Planner can read, {IOS_PERMISSIONS}.</p>}
      {syncMessage && <p className="muted" role="status">{syncMessage}</p>}
      {state.lastRead && state.lastRead.days.length === 0 && (
        <p className="muted small">
          {ios
            ? `Not seeing your data? Health Planner can only read what's in the Health app, and only the items you allowed. To check, ${IOS_PERMISSIONS}.`
            : "Not seeing your data? Health Planner can only read what your watch or fitness app shares. In Health Connect, open App permissions, tap that app, and allow it to share each item."}
        </p>
      )}
      {state.lastRead && <ReadDetails read={state.lastRead} />}
      {historyNote && <p className="muted small">{historyNote}</p>}
      {!confirming ? (
        <button className="link danger-link" onClick={() => setConfirming(true)}>Disconnect</button>
      ) : (
        <div>
          <p>
            Health Planner will stop syncing from this phone. To also remove its access,{" "}
            {ios ? `${IOS_PERMISSIONS}, and turn everything off.` : `tap "Manage permissions" and choose "Remove access" for Health Planner.`}
          </p>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="row">
            <button className="btn secondary" disabled={busy} onClick={() => void disconnect(false)}>Disconnect</button>
            {days.length > 0 && (
              <button className="btn danger" disabled={busy} onClick={() => void disconnect(true)}>Disconnect and delete saved data</button>
            )}
            <button className="btn secondary" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
          </div>
        </div>
      )}
    </>
  );
}

const TYPE_LABELS: Record<string, string> = {
  steps: "Steps",
  sleep: "Sleep",
  restingHeartRate: "Resting heart rate",
  heartRateVariability: "HRV",
  weight: "Weight",
  bloodPressure: "Blood pressure",
  bloodGlucose: "Glucose",
};

// What the last sync found for each type: helps tell "nothing there" from "not allowed".
function ReadDetails({ read }: { read: ReadResult }) {
  return (
    <details className="muted small">
      <summary>Details of the last sync</summary>
      <p>Read from {read.from} to now.</p>
      <ul className="habit-list">
        {read.report.map((r) => (
          <li key={r.type}>
            {TYPE_LABELS[r.type] ?? r.type}:{" "}
            {!r.allowed ? "not allowed" : r.error ? `couldn't read (${r.error})` : `${r.count} ${r.count === 1 ? "reading" : "readings"}`}
          </li>
        ))}
      </ul>
    </details>
  );
}
