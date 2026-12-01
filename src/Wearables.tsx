import { useCallback, useEffect, useRef, useState } from "react";
import { loadCloudWearables, saveCloudWearables } from "./lib/cloud";
import {
  connectHealthConnect,
  healthConnectStatus,
  isAndroidApp,
  markSynced,
  openHealthConnectSettings,
  readHealthConnect,
  type HcStatus,
} from "./lib/healthConnect";
import { todayIso } from "./lib/lifestyle";
import { latestDay, wearableLines, type WearableDay } from "./lib/wearables";

export type WearablesState = {
  days: WearableDay[];
  status: "loading" | "ready" | "error";
  onRetry: () => void;
  // Android app only.
  native: boolean;
  hc: HcStatus | null;
  syncing: boolean;
  syncMessage: string | null;
  onConnect: () => void;
  onSync: () => void;
};

// Loads the saved daily summaries. In the Android app it also syncs from
// Health Connect once when the app opens, if Health Connect is already allowed.
export function useWearables(uid: string): WearablesState {
  const native = isAndroidApp();
  const [days, setDays] = useState<WearableDay[]>([]);
  const [status, setStatus] = useState<WearablesState["status"]>("loading");
  const [attempt, setAttempt] = useState(0);
  const [hc, setHc] = useState<HcStatus | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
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
        const fresh = await readHealthConnect(uid, current);
        await saveCloudWearables(uid, fresh);
        markSynced(uid, todayIso());
        setDays((list) => {
          const byDate = new Map(list.map((d) => [d.date, d]));
          for (const d of fresh) byDate.set(d.date, d);
          return [...byDate.values()];
        });
        setSyncMessage(fresh.length ? `Synced ${fresh.length} ${fresh.length === 1 ? "day" : "days"}.` : "Synced. No new data found in Health Connect.");
      } catch (err) {
        console.error("Health Connect sync failed", err);
        setSyncMessage("Couldn't sync. Check your connection and try again.");
      }
      setSyncing(false);
    },
    [uid],
  );

  useEffect(() => {
    if (!native) return;
    let cancelled = false;
    healthConnectStatus()
      .then((s) => {
        if (cancelled) return;
        setHc(s);
        if (s.kind === "connected" && !autoSynced.current) {
          autoSynced.current = true;
          void sync(s);
        }
      })
      .catch((err) => {
        console.error("Health Connect check failed", err);
        if (!cancelled) setHc({ kind: "unavailable" });
      });
    return () => {
      cancelled = true;
    };
  }, [native, sync]);

  return {
    days,
    status,
    onRetry: () => setAttempt((n) => n + 1),
    native,
    hc,
    syncing,
    syncMessage,
    onConnect: () => {
      connectHealthConnect()
        .then((s) => {
          setHc(s);
          if (s.kind === "connected") void sync(s);
          else setSyncMessage("Nothing was allowed. You can try again, or change it in Health Connect settings.");
        })
        .catch((err) => {
          console.error("Health Connect permission failed", err);
          setSyncMessage("Couldn't open Health Connect.");
        });
    },
    onSync: () => void sync(hc),
  };
}

// Steps, sleep and heart data from the phone. Read-only on the website;
// in the Android app it also has Connect and Sync buttons.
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
          <p className="muted small">{count} {count === 1 ? "day" : "days"} saved from Health Connect.</p>
        </>
      )}
    </div>
  );
}

function HealthConnectControls({ state }: { state: WearablesState }) {
  const { hc, syncing, syncMessage } = state;
  if (!hc) return <p className="muted">Checking Health Connect…</p>;
  if (hc.kind === "unavailable") {
    return (
      <>
        <p className="muted">
          Health Connect isn't ready on this phone. On Android 13 or older, install or update "Health Connect" from the Play Store, then come back.
        </p>
        <button className="btn secondary" onClick={() => void openHealthConnectSettings().catch(() => {})}>Open Health Connect</button>
      </>
    );
  }
  if (hc.kind === "not-connected") {
    return (
      <>
        <p className="muted">
          Bring in steps, sleep, resting heart rate, HRV, weight, blood pressure and glucose from Health Connect. Health Planner only reads; it never changes your Health Connect data.
        </p>
        <button className="btn full" onClick={state.onConnect}>Connect Health Connect</button>
        {syncMessage && <p className="muted" role="status">{syncMessage}</p>}
      </>
    );
  }
  const historyNote = hc.history ? null : "Only the last 30 days can be read on this phone.";
  return (
    <>
      <div className="row">
        <button className="btn" disabled={syncing} onClick={state.onSync}>{syncing ? "Syncing…" : "Sync now"}</button>
        <button className="btn secondary" onClick={() => void openHealthConnectSettings().catch(() => {})}>Health Connect settings</button>
      </div>
      {syncMessage && <p className="muted" role="status">{syncMessage}</p>}
      {historyNote && <p className="muted small">{historyNote}</p>}
    </>
  );
}

