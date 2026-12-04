import { useEffect, useMemo, useRef, useState } from "react";
import { aiFetch } from "./lib/aiFetch";
import { EmailAuthProvider, deleteUser, reauthenticateWithCredential, type User } from "firebase/auth";
import { MARKERS, allMarkers, findMarker, markerFor, rangeLabel } from "./lib/markers";
import { isOnlySample, mergeResults } from "./lib/storage";
import {
  deleteAllCloudData,
  deleteCloudMedication,
  deleteCloudVital,
  loadCloudHabits,
  loadCloudHeight,
  loadCloudMedications,
  loadCloudVitals,
  saveCloudHabits,
  saveCloudHeight,
  saveCloudMedication,
  saveCloudVital,
  saveCloudProfile,
  syncCloudResults,
} from "./lib/cloud";
import { profileLabel, type Profile } from "./lib/profile";
import { friendlyDate } from "./lib/dates";
import { ProfileFields, authErrorText, cleanProfile } from "./Account";
import type { Marker, Result } from "./lib/types";
import {
  formatValue,
  historyFor,
  latest,
  optimalLabel,
  markerSummaries,
  radarFlags,
  resultStatus,
  trendArrow,
  visitPrepItems,
  trendQuality,
} from "./lib/analysis";
import { answer, DISCLAIMER } from "./lib/chat";
import { chartReadings, trajectory } from "./lib/trends";
import { chartPosition, habitChanges, habitCorrelations, habitLines, latestSnapshot, todayIso, type HabitSnapshot } from "./lib/lifestyle";
import { LifestyleCard, type HabitsState } from "./Lifestyle";
import type { Medication } from "./lib/medications";
import type { WearableDay } from "./lib/wearables";
import { MedicationsCard, type MedicationsState } from "./Medications";
import { WearablesCard, useWearables, type WearablesState } from "./Wearables";
import { WearableTrends } from "./WearableTrends";
import { VisitVitalsCard, VitalsCard, type VitalsState } from "./Vitals";
import { bpVisit, hasVitals, kgToLb, mergeVitals, vitalLines, vitalsSummary, type VitalReading, type VitalsSummary } from "./lib/vitals";

// Key metrics whose trend charts show habit-change markers.
const HABIT_MARKER_METRICS = new Set(MARKERS.map((m) => m.name));
import { PdfImport } from "./PdfImport";
import { NavIcon, type NavIconName } from "./NavIcon";
import { Chart } from "./Chart";
import { scrubText } from "./lib/scrub";
import { ImportReview } from "./ImportReview";
import { EpicImport, connectedAtFor } from "./EpicImport";
import { useProductionAccess } from "./lib/flags";
import { MarkerExplain } from "./MarkerExplain";
import { hasEpicReturn, pendingServer } from "./lib/epic";
import { toImportRows, type ImportRow, type RawRow } from "./lib/importRows";
import { Logo } from "./Logo";
import { CoachButton } from "./Coach";

type Tab = "home" | "add" | "visit" | "ask" | "settings";

// Name of the page where results are imported and medications are edited.
const ADD_PAGE = "My Data";

export default function App({
  user,
  initialProfile,
  initialResults,
  onSignOut,
}: {
  user: User;
  initialProfile: Profile;
  initialResults: Result[];
  onSignOut: () => Promise<void>;
}) {
  const [results, setResults] = useState<Result[]>(initialResults);
  // Coming back from MyChart: open My Data, where the import finishes.
  const [tab, setTab] = useState<Tab>(() => (hasEpicReturn() ? "add" : "home"));
  const [openMarker, setOpenMarker] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile>(initialProfile);
  const name = profile.name;
  const [notice, setNotice] = useState<string | null>(null);
  // Home's "Import a PDF" opens My Data with the PDF picker.
  const [pickPdf, setPickPdf] = useState(false);

  // Medications load separately from results, so a problem here never blocks the rest of the app.
  const [meds, setMeds] = useState<Medication[]>([]);
  const [medsStatus, setMedsStatus] = useState<MedicationsState["status"]>("loading");
  const [medsAttempt, setMedsAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setMedsStatus("loading");
    loadCloudMedications(user.uid)
      .then((list) => {
        if (cancelled) return;
        setMeds(list);
        setMedsStatus("ready");
      })
      .catch((err) => {
        console.error("Loading medications failed", err);
        if (!cancelled) setMedsStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [user.uid, medsAttempt]);

  // Habit snapshots load the same way as medications.
  const [habitSnaps, setHabitSnaps] = useState<HabitSnapshot[]>([]);
  const [habitsStatus, setHabitsStatus] = useState<HabitsState["status"]>("loading");
  const [habitsAttempt, setHabitsAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setHabitsStatus("loading");
    loadCloudHabits(user.uid)
      .then((list) => {
        if (cancelled) return;
        setHabitSnaps(list);
        setHabitsStatus("ready");
      })
      .catch((err) => {
        console.error("Loading habits failed", err);
        if (!cancelled) setHabitsStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [user.uid, habitsAttempt]);

  const habits: HabitsState = {
    snapshots: habitSnaps,
    status: habitsStatus,
    onSave: async (h) => {
      const date = todayIso();
      try {
        await saveCloudHabits(user.uid, date, h);
        setHabitSnaps((list) => [...list.filter((x) => x.date !== date), { ...h, date }]);
        return true;
      } catch (err) {
        console.error("Saving habits failed", err);
        return false;
      }
    },
    onRetry: () => setHabitsAttempt((n) => n + 1),
  };

  // Wearable summaries; in the phone app this also syncs Health Connect / Apple Health on open.
  const wearables = useWearables(user.uid);

  // Vitals typed in by the person, and their height. Loaded like medications.
  const [vitalReadings, setVitalReadings] = useState<VitalReading[]>([]);
  const [heightCm, setHeightCm] = useState<number | null>(null);
  const [vitalsStatus, setVitalsStatus] = useState<VitalsState["status"]>("loading");
  const [vitalsAttempt, setVitalsAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setVitalsStatus("loading");
    Promise.all([loadCloudVitals(user.uid), loadCloudHeight(user.uid)])
      .then(([list, h]) => {
        if (cancelled) return;
        setVitalReadings(list);
        setHeightCm(h);
        setVitalsStatus("ready");
      })
      .catch((err) => {
        console.error("Loading vitals failed", err);
        if (!cancelled) setVitalsStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [user.uid, vitalsAttempt]);

  const vitals: VitalsState = {
    readings: vitalReadings,
    heightCm,
    status: vitalsStatus,
    onSave: async (r) => {
      try {
        await saveCloudVital(user.uid, r);
        setVitalReadings((list) => [...list.filter((x) => x.id !== r.id), r]);
        return true;
      } catch (err) {
        console.error("Saving a vital reading failed", err);
        return false;
      }
    },
    onRemove: async (id) => {
      try {
        await deleteCloudVital(user.uid, id);
        setVitalReadings((list) => list.filter((x) => x.id !== id));
        return true;
      } catch (err) {
        console.error("Removing a vital reading failed", err);
        return false;
      }
    },
    onSaveHeight: async (cm) => {
      try {
        await saveCloudHeight(user.uid, cm);
        setHeightCm(cm);
        return true;
      } catch (err) {
        console.error("Saving height failed", err);
        return false;
      }
    },
    onRetry: () => setVitalsAttempt((n) => n + 1),
  };
  // Phone days with typed readings mixed in, for Home, Visit prep and the coach.
  const vitalDays = useMemo(() => mergeVitals(wearables.days, vitalReadings), [wearables.days, vitalReadings]);
  const vitalSummary = useMemo(() => vitalsSummary(vitalDays, heightCm), [vitalDays, heightCm]);

  const medications: MedicationsState = {
    meds,
    status: medsStatus,
    onSave: async (m) => {
      try {
        await saveCloudMedication(user.uid, m);
        setMeds((list) => [...list.filter((x) => x.id !== m.id), m]);
        return true;
      } catch (err) {
        console.error("Saving a medication failed", err);
        return false;
      }
    },
    onRemove: async (id) => {
      try {
        await deleteCloudMedication(user.uid, id);
        setMeds((list) => list.filter((x) => x.id !== id));
        return true;
      } catch (err) {
        console.error("Removing a medication failed", err);
        return false;
      }
    },
    onRetry: () => setMedsAttempt((n) => n + 1),
  };

  // Switching tabs clears the banner, so it can't shift the buttons under a tap.
  function go(next: Tab) {
    setNotice(null);
    setPickPdf(false);
    setTab(next);
    window.scrollTo(0, 0);
  }

  // Save every change to the user's account. Writes run one after another; if one
  // fails, the next change retries everything not yet saved.
  const saved = useRef<Result[]>(initialResults);
  const queue = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    if (results === saved.current) return;
    const next = results;
    queue.current = queue.current.then(async () => {
      try {
        await syncCloudResults(user.uid, saved.current, next);
        saved.current = next;
      } catch {
        setNotice("Couldn't save to your account. Check your connection; your next change will try again.");
      }
    });
  }, [results, user.uid]);

  return (
    <div className="app home-dark">
      <header className="top">
        <button className="brand" onClick={() => { go("home"); setOpenMarker(null); }} aria-label="Home"><Logo light /></button>
        <button className="avatar" onClick={() => go("settings")} aria-label="Settings and profile" title={profile.name.trim() || "Settings"}>
          {initials(profile.name)}
        </button>
      </header>

      <main className="content">
        {notice && (
          <p className="notice" role="status" onClick={() => setNotice(null)}>
            {notice} <span className="dismiss">Tap to dismiss</span>
          </p>
        )}
        {tab === "home" &&
          (openMarker ? (
            <MarkerDetail
              name={openMarker}
              results={results}
              habitSnapshots={habitSnaps}
              onBack={() => setOpenMarker(null)}
            />
          ) : (
            <Home results={results} name={name} profile={profile} medications={medications} onOpen={setOpenMarker} onGoAdd={() => { go("add"); setPickPdf(true); }} habits={habits} wearableDays={vitalDays} heightCm={heightCm} hasTyped={vitalReadings.length > 0} />
          ))}
        {tab === "add" && (
          <AddResults
            uid={user.uid}
            existing={results}
            personName={profile.name}
            medications={medications}
            habits={habits}
            wearables={wearables}
            vitals={vitals}
            weightChangeKg={vitalSummary.weight?.changeKg ?? null}
            vitalSummary={vitalSummary}
            pickPdf={pickPdf}
            onDeleteClinic={(names) => {
              // "Delete results from this hospital": only results saved under these clinic names.
              const keep = results.filter((r) => !names.includes(r.clinicName.trim().toLowerCase()));
              setResults(keep);
            }}
            onShowResults={() => {
              setPickPdf(false);
              setOpenMarker(null);
              setTab("home");
              window.scrollTo(0, 0);
            }}
            onSave={(rows, stay) => {
              // Accounts that only hold the old demo sample get it replaced by the first real import.
              const replaceSample = isOnlySample(results);
              // Merge by marker and date; results already saved are skipped.
              const merged = mergeResults(replaceSample ? [] : results, rows);
              setResults(merged.results);
              setNotice(
                `Saved ${merged.added} ${merged.added === 1 ? "result" : "results"}` +
                  (merged.skipped ? `, skipped ${merged.skipped} already saved.` : ".") +
                  (replaceSample ? " The sample data was removed." : ""),
              );
              // Imports with a review stay on My Data and show their own summary.
              if (stay) return;
              setPickPdf(false);
              setOpenMarker(null);
              setTab("home");
              // Open Home at the top, where the new results show.
              window.scrollTo(0, 0);
            }}
          />
        )}
        {tab === "visit" && <VisitPrep results={results} medications={medications} habits={habits} vitals={vitalSummary} heightCm={heightCm} />}
        {tab === "ask" && <Ask results={results} />}
        {tab === "settings" && (
          <Settings
            profile={profile}
            user={user}
            onSignOut={onSignOut}
            onSaveProfile={async (p) => {
              const clean = cleanProfile(p);
              if (!clean.name || !clean.dob) {
                setNotice("Please enter your name and date of birth.");
                return;
              }
              try {
                await saveCloudProfile(user.uid, clean);
                setProfile(clean);
                setNotice(`Saved: ${profileLabel(clean)}.`);
              } catch {
                setNotice("Couldn't save your profile. Check your connection and try again.");
              }
            }}
            resultCount={results.length}
            onDeleteResults={() => {
              setResults([]);
              setNotice("All your saved results were deleted.");
            }}
          />
        )}
      </main>

      {tab === "home" && !openMarker && (
        <CoachButton results={results} habitSnapshots={habitSnaps} vitals={vitalLines(vitalSummary)} onVisitPrep={() => go("visit")} />
      )}

      <nav className="bottom-nav" aria-label="Main">
        <NavButton label="Home" icon="home" active={tab === "home"} onClick={() => { go("home"); setOpenMarker(null); }} />
        <NavButton label={ADD_PAGE} icon="data" active={tab === "add"} onClick={() => go("add")} />
        <NavButton label="Brief" icon="visit" active={tab === "visit"} onClick={() => go("visit")} />
        <NavButton label="Ask" icon="ask" active={tab === "ask"} onClick={() => go("ask")} />
        <NavButton label="Settings" icon="settings" active={tab === "settings"} onClick={() => go("settings")} />
      </nav>
    </div>
  );
}

// Navy header at the top of each page, matching Home.
function PageHero({ title, accent, sub, children }: { title: string; accent?: string; sub?: string; children?: React.ReactNode }) {
  return (
    <div className="page-hero">
      <h1 className="home-headline page-title">
        {title}
        {accent && <> <em>{accent}</em></>}
      </h1>
      {sub && <p className="page-sub">{sub}</p>}
      {children}
    </div>
  );
}

function WatchStrip({ flags, onOpen }: { flags: { markerName: string; reason: string }[]; onOpen: (name: string) => void }) {
  return (
    <p className="wl-caption">
      <span>Heading toward a limit</span>
      {flags.map((f) => (
        <button key={f.markerName} onClick={() => onOpen(f.markerName)}>
          {f.markerName} <em aria-label={f.reason.includes(": rising") ? "rising" : "falling"}>{f.reason.includes(": rising") ? "↑" : "↓"}</em>
        </button>
      ))}
    </p>
  );
}

function NavButton({ label, icon, active, onClick }: { label: string; icon: NavIconName; active: boolean; onClick: () => void }) {
  return (
    <button className={active ? "nav-btn active" : "nav-btn"} onClick={onClick} aria-current={active ? "page" : undefined}>
      <span className="nav-pill"><NavIcon name={icon} /></span>
      <span className="nav-label">{label}</span>
    </button>
  );
}

// "Alex Sample" -> "AS"; one name -> its first letter.
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0][0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1][0] ?? "" : "";
  return (first + last).toUpperCase();
}

function greeting(): string {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

// Short status for the marker header: the lab's own flag ("High") when it printed one.
function statusWord(r: Result, s: string): string {
  if (r.flag) return r.flag;
  return s === "Near edge" ? "Near the limit" : s;
}

function normalText(r: Result, history: Result[]): string {
  const f = (v: number | null) => (v === null ? null : formatValue(v, history));
  const lo = f(r.referenceLow), hi = f(r.referenceHigh);
  const t = lo !== null && hi !== null ? `${lo}–${hi}` : hi !== null ? `≤${hi}` : lo !== null ? `≥${lo}` : "";
  return t ? `Normal ${t}` : "";
}

function badgeClass(s: string) {
  return s === "In range" ? "ok" : s === "Near edge" ? "watch" : "out";
}

function Home({
  results,
  name,
  profile,
  medications,
  onOpen,
  onGoAdd,
  habits,
  wearableDays,
  heightCm,
  hasTyped,
}: {
  results: Result[];
  name: string;
  profile: Profile;
  medications: MedicationsState;
  onOpen: (name: string) => void;
  onGoAdd: () => void;
  habits: HabitsState;
  wearableDays: WearableDay[];
  heightCm: number | null;
  hasTyped: boolean;
}) {
  const [query, setQuery] = useState("");

  if (results.length === 0) {
    return (
      <section>
        <div className="home-hero page-hero">
          <p className="home-hi">{name ? `Welcome, ${name}` : "Welcome"}</p>
          <h1 className="home-headline">Your lab results,<br /><em>finally in one place.</em></h1>
          <ol className="home-steps">
            <li><b>Bring in your labs</b><span>Upload a lab PDF or connect MyChart</span></li>
            <li><b>See the trend</b><span>Five-year charts with normal ranges</span></li>
            <li><b>Know what to ask</b><span>A watch list and AI notes for your visit</span></li>
          </ol>
        </div>
        <div className="card home-empty">
          <div className="home-empty-icon" aria-hidden="true">📄</div>
          <h2>No results yet</h2>
          <p className="muted">Import your first lab report to see your numbers and trends.</p>
          <button className="btn full" onClick={onGoAdd}>Import a PDF</button>
        </div>
        <WearableTrends days={wearableDays} heightCm={heightCm} hasTyped={hasTyped} />
        <MedicationsCard state={medications} readOnly />
        <LifestyleCard state={habits} readOnly />
      </section>
    );
  }

  const flags = radarFlags(results);
  const reports = new Set(results.map((r) => r.reportDate + r.clinicName)).size;
  const clinics = new Set(results.map((r) => r.clinicName.trim().toLowerCase()).filter(Boolean)).size;
  const markerCount = allMarkers(results).length;
  const years = new Set(results.map((r) => r.reportDate.slice(0, 4))).size;
  // A result dated after today is almost always a typo or test data: don't let it set "Updated", and point it out.
  const today = todayIso();
  const future = results.filter((r) => r.reportDate.slice(0, 10) > today);
  const lastUpdated = results.map((r) => r.reportDate).filter((d) => d.slice(0, 10) <= today).sort().slice(-1)[0] ?? "";
  const shown = allMarkers(results).filter((m) => m.name.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <section>
      <div className="home-hero page-hero">
        <p className="home-hi">{greeting()}{name ? `, ${name}` : ""}</p>
        <h1 className="home-headline">
          {years} {years === 1 ? "year" : "years"} of labs.<br /><em>One clear picture.</em>
        </h1>
        <div className="home-stats">
          <div><b>{reports}</b><span>{reports === 1 ? "report" : "reports"}</span></div>
          <div><b>{clinics}</b><span>{clinics === 1 ? "clinic" : "clinics"}</span></div>
          <div><b>{markerCount}</b><span>{markerCount === 1 ? "marker" : "markers"}</span></div>
        </div>
        {flags.length > 0 ? (
          <WatchStrip flags={flags} onOpen={onOpen} />
        ) : (
          <p className="home-alert ok">
            <i aria-hidden="true">✓</i>
            <span><b>Nothing to watch</b> right now.</span>
          </p>
        )}
      </div>

      <div className="home-cols">
      <div className="home-main">
      <input
        className="search"
        placeholder="Search your markers"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        aria-label="Search key metrics"
      />

      <div className="section-head">
        <h2 className="section-title">Key metrics</h2>
        {lastUpdated && <span className="muted">Updated {formatDay(lastUpdated)}</span>}
      </div>
      {future.length > 0 && (
        <p className="future-note">
          {future.length === 1 ? "1 result has" : `${future.length} results have`} a date after today:{" "}
          {future.slice(0, 3).map((r) => `${r.markerName} on ${friendlyDate(r.reportDate)}`).join(", ")}
          {future.length > 3 ? "…" : ""}. Tap the metric and check its Table.
        </p>
      )}
      <div className="metric-grid">
        {shown.map((m) => {
          const h = historyFor(results, m.name);
          if (h.length === 0) return null;
          const last = h[h.length - 1];
          const first = h[0];
          const s = resultStatus(last);
          const dir = last.value > first.value ? "Rising" : last.value < first.value ? "Falling" : "Stable";
          return (
            <button key={m.name} className="metric-card" onClick={() => onOpen(m.name)}>
              <span className="metric-text">
                <span className="metric-name">
                  {m.name}
                  <i className={`status-dot ${badgeClass(s)}`} aria-label={s} />
                </span>
                <span className="metric-mid">
                  <span className="metric-value">
                    {formatValue(last.value, h)} <small>{last.unit}</small>
                  </span>
                  <Sparkline points={h} tone={badgeClass(s)} w={64} h={30} className="spark-mini" />
                </span>
                <Sparkline points={h} tone={badgeClass(s)} className="spark-wide" />
                {(() => {
                  const q = trendQuality(h);
                  const arrow = dir === "Rising" ? "↑" : "↓";
                  const since = first.reportDate.slice(0, 4);
                  if (q === "improving" || q === "worsening")
                    return (
                      <span className="metric-meta">
                        <span className={`trend-chip ${q}`} title={`${dir} since ${since}`}>
                          {arrow} {q === "improving" ? "Improving" : "Worsening"}
                        </span>
                        <span className="metric-since">since {since}</span>
                      </span>
                    );
                  return (
                    <span className="metric-trend">
                      {dir === "Stable" ? "→ Stable" : `${arrow} ${dir} since ${since}`}
                    </span>
                  );
                })()}
              </span>
            </button>
          );
        })}
      </div>

      </div>
      <aside className="home-side">
      <WearableTrends days={wearableDays} heightCm={heightCm} hasTyped={hasTyped} />

      <FiveYearStory results={results} />

      <MedicationsCard state={medications} readOnly />
      <LifestyleCard state={habits} readOnly />
      </aside>
      </div>

      <p className="note">Optimal ranges are general guides, not from your lab.</p>
    </section>
  );
}

function formatDay(iso: string): string {
  return friendlyDate(iso);
}

// Small trend line for a metric card, with the latest normal range as a band behind it.
function Sparkline({ points, tone, w = 150, h = 34, className = "" }: { points: Result[]; tone: string; w?: number; h?: number; className?: string }) {
  const W = w, H = h, pad = 4;
  const last = points[points.length - 1];
  const vals = points.map((p) => p.value);
  const lo = Math.min(...vals, last.referenceLow ?? Infinity);
  const hi = Math.max(...vals, last.referenceHigh ?? -Infinity);
  const span = hi - lo || 1;
  const y = (v: number) => H - pad - ((v - lo) / span) * (H - pad * 2);
  const x = (i: number) => (points.length === 1 ? W - pad : pad + (i / (points.length - 1)) * (W - pad * 2));
  const bandTop = y(last.referenceHigh ?? hi);
  const bandBottom = y(last.referenceLow ?? lo);
  const line = points.map((p, i) => `${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
  return (
    <svg className={`sparkline ${tone} ${className}`.trim()} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      {(last.referenceLow !== null || last.referenceHigh !== null) && (
        <rect className="spark-band" x="0" y={bandTop} width={W} height={Math.max(bandBottom - bandTop, 2)} rx="4" />
      )}
      {points.length > 1 && <polyline className="spark-line" points={line} />}
      <circle className="spark-dot" cx={x(points.length - 1)} cy={y(last.value)} r="3.6" />
    </svg>
  );
}

function Actionable({ m, points, facts }: { m: Marker; points: Result[]; facts: string[] }) {
  const latestRow = points[points.length - 1];
  const cacheKey = latestRow ? `actionable:${m.name}:${latestRow.reportDate}:${latestRow.value}` : "";
  const [text, setText] = useState<string | null>(() => {
    try {
      return cacheKey ? localStorage.getItem(cacheKey) : null;
    } catch {
      return null;
    }
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function generate() {
    setBusy(true);
    setErr(null);
    try {
      const res = await aiFetch("/api/trends", {
        marker: m.name,
        unit: latestRow?.unit ?? m.unit,
        low: latestRow?.referenceLow ?? null,
        high: latestRow?.referenceHigh ?? null,
        readings: points.map((p) => ({ date: p.reportDate, value: p.value })),
        facts,
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) throw new Error("Your sign-in has expired. Sign out, sign back in, then try again.");
      if (res.status === 429 && data.error) throw new Error(data.error);
      if (!res.ok || !data.actionable) throw new Error("");
      setText(data.actionable);
      try {
        if (cacheKey) localStorage.setItem(cacheKey, data.actionable);
      } catch {
        // Storage blocked: the text still shows for this visit.
      }
    } catch (e) {
      setErr((e as Error).message || "Couldn't generate advice right now. Please try again in a minute.");
    } finally {
      setBusy(false);
    }
  }

  if (text) return <span>{text}</span>;
  // Advice compares readings over time, so one result isn't enough. Say so instead of showing a dead button.
  if (points.length < 2) return <span className="muted">Advice needs at least 2 results from the last 5 years.</span>;
  return (
    <span>
      <button className="link" onClick={generate} disabled={busy}>
        {busy ? "Generating…" : "Generate advice"}
      </button>
      {err && <span className="muted"> {err}</span>}
    </span>
  );
}

function MarkerDetail({
  name,
  results,
  habitSnapshots,
  onBack,
}: {
  name: string;
  results: Result[];
  habitSnapshots: HabitSnapshot[];
  onBack: () => void;
}) {
  const [view, setView] = useState<"graph" | "table">("graph");
  const m = markerFor(name, results);
  const history = historyFor(results, name);
  const last = latest(results, name);
  // Chart: every reading from the last five years, by date, so two tests in one year both show.
  const chartHistory = chartReadings(history);
  // Habit changes inside the charted years, shown on key metrics only.
  const chartDates = chartHistory.map((h) => h.reportDate);
  const changes = m && HABIT_MARKER_METRICS.has(m.name)
    ? habitChanges(habitSnapshots).filter((c) => chartPosition(chartDates, c.date) !== null)
    : [];

  if (!m || !last) {
    return (
      <section>
        <button className="link" onClick={onBack}>← Back</button>
        <p>No results for {name}.</p>
      </section>
    );
  }

  const s = resultStatus(last);
  const tabs: { id: "graph" | "table"; label: string }[] = [
    { id: "graph", label: "Graph" },
    { id: "table", label: "Table" },
  ];

  return (
    <section>
      <div className="page-hero marker-hero">
        <button className="hero-back" onClick={onBack}>‹ Home</button>
        <div className="marker-line">
          <h1 className="marker-name">{m.name}</h1>
          <p className="marker-value">{formatValue(last.value, history)} <small>{last.unit}</small></p>
          <span className={`marker-status ${badgeClass(s)}`}>{statusWord(last, s)}</span>
        </div>
        <p className="page-sub">
          {[formatDay(last.reportDate), last.clinicName, normalText(last, history)].filter(Boolean).join(" · ")}
        </p>
        <div className="tabs" role="tablist">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={view === t.id} className={view === t.id ? "tab active" : "tab"} onClick={() => setView(t.id)}>
            {t.label}
          </button>
        ))}
        </div>
      </div>

      {view === "graph" && (
        <div className="marker-cols">
        <div className="chart-wrap">
          <p className="chart-sub">
            {chartHistory.length} {chartHistory.length === 1 ? "reading" : "readings"}
            {chartHistory.length > 1 && ` since ${chartHistory[0].reportDate.slice(0, 4)}`}
          </p>
          <Chart history={chartHistory} changes={changes} optLow={m.optimalLow ?? null} optHigh={m.optimalHigh ?? null} unit={last.unit} />
        </div>
        {(() => {
        const traj = trajectory(history, m);
        const changeFacts = changes.map((c) => `Habit change: ${c.label}`);
        // Correlations use every result, not only the charted ones, and only key metrics.
        const keyMetric = HABIT_MARKER_METRICS.has(m.name);
        const links = keyMetric ? habitCorrelations(history, m.name, last.unit, habitSnapshots) : [];
        return (
          <div className="marker-side">
          <div className="trend-card ai-card">
            <h2>AI Information: {m.name}</h2>
            <MarkerExplain key={m.name} name={m.name} unit={last.unit} />
          </div>
          <div className="trend-card ai-card">
            <h2>What's changing</h2>
            <ul>
              <li><strong>Direction:</strong> {traj ?? "Not enough readings in the last three years."}</li>
              {keyMetric && (
                <li>
                  <strong>Habits:</strong>{" "}
                  {links.length === 0 ? (
                    <span className="muted">
                      Not enough data yet. This needs a habit change in My Data with a lab result before and after it.
                    </span>
                  ) : (
                    <>
                      <ul className="habit-changes">{links.map((l) => <li key={l}>{l}</li>)}</ul>
                      <span className="muted small">This shows things that happened around the same time, not that one caused the other. Not medical advice.</span>
                    </>
                  )}
                </li>
              )}
              {changes.length > 0 && (
                <li>
                  <strong>Habit changes:</strong>
                  <ol className="habit-changes">{changes.map((c) => <li key={c.date}>{c.label}</li>)}</ol>
                  <span className="muted small">These show timing, not cause.</span>
                </li>
              )}
              <li><strong>What to try:</strong> <Actionable key={m.name} m={m} points={chartHistory.slice(-20)} facts={[traj, ...changeFacts, ...links].filter((f): f is string => Boolean(f))} /></li>
            </ul>
          </div>
          </div>
        );
      })()}
        </div>
      )}

      {view === "table" && (
        <div className="card">
          <table>
            <thead>
              <tr><th>Date</th><th>Value</th><th>Normal range</th><th>Clinic</th></tr>
            </thead>
            <tbody>
              {[...history].reverse().map((h) => (
                <tr key={h.reportDate + h.clinicName + h.value}>
                  <td>{friendlyDate(h.reportDate)}</td>
                  <td>
                    {formatValue(h.value, history)} {h.unit}
                    {resultStatus(h) === "Out of range" && <span className="badge out">{h.flag || "Out of range"}</span>}
                  </td>
                  <td className="muted">{h.rangeText || rangeLabel(h.referenceLow, h.referenceHigh)}</td>
                  <td>{h.clinicName}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

    </section>
  );
}

function ReportImport({ existing, onSave, onShowResults, personName }: { existing: Result[]; onSave: (rows: Result[]) => void; onShowResults: () => void; personName: string }) {
  const [text, setText] = useState("");
  const [answers, setAnswers] = useState<{ question: string; answer: string }[]>([]);
  const [questions, setQuestions] = useState<string[]>([]);
  const [draft, setDraft] = useState<string[]>([]);
  const [ready, setReady] = useState<{ clinicName: string; rows: ImportRow[]; skipped: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function call(nextAnswers: { question: string; answer: string }[]) {
    setBusy(true);
    setErr(null);
    try {
      // Personal details are taken out before the text leaves this device.
      const res = await aiFetch("/api/report", { text: scrubText(text, personName), answers: nextAnswers });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) throw new Error("Your sign-in has expired. Sign out, sign back in, then try again.");
      if (res.status === 429 && data.error) throw new Error(data.error);
      if (!res.ok) throw new Error("");
      setAnswers(nextAnswers);
      if (data.status === "needs_info") {
        setQuestions(data.questions);
        setDraft(data.questions.map(() => ""));
        setReady(null);
      } else {
        setQuestions([]);
        const raw: RawRow[] = data.rows.map((r: RawRow & { reportDate: string | null }) => ({
          ...r,
          reportDate: r.reportDate ?? data.reportDate ?? "",
        }));
        setReady({
          clinicName: data.clinicName ?? "",
          rows: toImportRows(raw, existing, "ai"),
          skipped: data.skipped ?? [],
        });
      }
    } catch (e) {
      setErr((e as Error).message && !(e instanceof TypeError) ? (e as Error).message : "Couldn't read the report right now. Please try again in a minute.");
    } finally {
      setBusy(false);
    }
  }

  function continueWithAnswers() {
    const added = questions.map((q, i) => ({ question: q, answer: draft[i].trim() }));
    call([...answers, ...added]);
  }

  function reset() {
    setReady(null);
    setQuestions([]);
    setAnswers([]);
  }

  return (
    <div className="card report-card ai-card">
      <h2>Import a lab report from text</h2>
      {questions.length === 0 && !ready && (
        <>
          <p className="muted">Paste the text of a lab report, for example: "LDL 120 on 11/28/2026 at Ridge Clinic". The app asks about anything missing before it builds the table. The text is sent to Google Gemini to read it, so remove your name and date of birth first.</p>
          <textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste report text here" aria-label="Report text" />
          <button className="btn" disabled={busy || !text.trim()} onClick={() => call([])}>
            {busy ? "Reading…" : "Read report"}
          </button>
        </>
      )}
      {questions.length > 0 && (
        <>
          <p>Before I build the table, please answer:</p>
          {questions.map((q, i) => (
            <label key={i}>
              {q}
              <input value={draft[i]} onChange={(e) => setDraft(draft.map((d, j) => (j === i ? e.target.value : d)))} />
            </label>
          ))}
          <button className="btn" disabled={busy || draft.some((d) => !d.trim())} onClick={continueWithAnswers}>
            {busy ? "Working…" : "Continue"}
          </button>
        </>
      )}
      {ready && (
        ready.rows.length === 0 ? (
          <>
            <p className="muted">No results with a number were found in that text.</p>
            <button className="btn secondary" onClick={reset}>Try again</button>
          </>
        ) : (
          <ImportReview
            rows={ready.rows}
            setRows={(rows) => setReady({ ...ready, rows })}
            initialClinic={ready.clinicName}
            note={ready.skipped.length > 0 ? `Not added (no number): ${ready.skipped.join(", ")}` : undefined}
            onSave={onSave}
            onCancel={() => { reset(); setText(""); }}
            onShowResults={onShowResults}
            againLabel="Paste another report"
          />
        )
      )}
      {err && <p className="muted">{err}</p>}
    </div>
  );
}

type DataSheet = "mychart" | "hospital" | "pdf" | "text" | "hand" | "vitals" | "meds" | "habits" | "phone";

const SHEET_TITLES: Record<DataSheet, string> = {
  mychart: "Connect hospital · Testing",
  hospital: "Connect hospital · Production",
  pdf: "Import a lab report PDF",
  text: "Smart paste",
  hand: "Quick add",
  vitals: "Vitals",
  meds: "Medications",
  habits: "Current habits",
  phone: "Phone health data",
};

// My Data: one short list. Each row shows what's saved and opens its form in a sheet.
// All editing still happens here.
function AddResults({
  uid,
  existing,
  personName,
  medications,
  habits,
  wearables,
  vitals,
  vitalSummary,
  weightChangeKg,
  onSave,
  onShowResults,
  onDeleteClinic,
  pickPdf = false,
}: {
  pickPdf?: boolean;
  uid: string;
  existing: Result[];
  personName: string;
  medications: MedicationsState;
  habits: HabitsState;
  wearables: WearablesState;
  vitals: VitalsState;
  vitalSummary: VitalsSummary;
  weightChangeKg: number | null;
  onSave: (rows: Result[], stay?: boolean) => void;
  onShowResults: () => void;
  onDeleteClinic: (clinicNames: string[]) => void;
}) {
  // Coming back from MyChart, or Home's "Import a PDF", opens that sheet straight away.
  const [open, setOpen] = useState<DataSheet | null>(() =>
    hasEpicReturn() ? (pendingServer()?.test === false ? "hospital" : "mychart") : pickPdf ? "pdf" : null,
  );
  const production = useProductionAccess(uid);
  const save = (rows: Result[]) => {
    setOpen(null);
    onSave(rows);
  };
  // Imports with a review stay open after saving and show what was saved.
  const saveAndStay = (rows: Result[]) => onSave(rows, true);
  const showResults = () => {
    setOpen(null);
    onShowResults();
  };

  const testConnected = connectedAtFor(uid, "test");
  const realConnected = connectedAtFor(uid, "production");
  const meds = medications.meds;
  const lastHabit = latestSnapshot(habits.snapshots);
  const vitalBits = [
    vitalSummary.bp && `BP ${vitalSummary.bp.systolic}/${vitalSummary.bp.diastolic}`,
    vitalSummary.weight && `${kgToLb(vitalSummary.weight.kg).toFixed(0)} lb`,
    vitalSummary.bmi !== null && `BMI ${vitalSummary.bmi}`,
    vitalSummary.rhr && `HR ${vitalSummary.rhr.bpm}`,
  ].filter(Boolean) as string[];

  const addRows: DataRowProps[] = [
    { id: "mychart", icon: "link", tone: "g", title: "Connect hospital · Testing", tag: "TEST", sub: "MyChart and Oracle Health test hospitals", status: testConnected ? "Connected" : undefined },
    // Real hospitals only for accounts on the server's list (or for everyone once it says "*").
    ...(production || open === "hospital"
      ? [{ id: "hospital" as const, icon: "link" as const, tone: "g", title: "Connect hospital · Production", sub: "MU Health Care", status: realConnected ? "Connected" : undefined }]
      : []),
    { id: "pdf", icon: "pdf", tone: "", title: "Import a PDF", sub: "Clinic \"Result Trends\" or Labcorp" },
    { id: "text", icon: "text", tone: "p", title: "Smart paste", ai: true, sub: "Drop in text, AI sorts it out" },
    { id: "hand", icon: "pen", tone: "", title: "Quick add", sub: "Enter a single result" },
  ];
  const detailRows: DataRowProps[] = [
    { id: "vitals", icon: "heart", tone: "o", title: "Vitals", sub: vitalBits.length ? vitalBits.join(" · ") : "Blood pressure, weight, heart rate" },
    {
      id: "meds", icon: "pill", tone: "", title: "Medications",
      sub: medications.status === "loading" ? "Loading…" : meds.length === 0 ? "None added yet" : meds.length === 1 ? `${meds[0].name}${meds[0].dose ? ` ${meds[0].dose}` : ""}` : `${meds.length} medications`,
    },
    { id: "habits", icon: "leaf", tone: "g", title: "Current habits", sub: lastHabit ? `Updated ${friendlyDate(lastHabit.date)}` : "Exercise, sleep, smoking, alcohol, diet" },
    {
      id: "phone", icon: "phone", tone: "", title: wearables.native ? "Apple Health / Health Connect" : "Phone health data",
      sub: wearables.days.length ? `${wearables.days.length} days saved` : wearables.native ? "Steps, sleep, heart rate and more" : "From the nofr phone app",
    },
  ];

  return (
    <section>
      <PageHero title={ADD_PAGE} sub="Bring in your labs and keep your details current." />
      <p className="data-group">Add results</p>
      <div className="data-list">{addRows.map((r) => <DataRow key={r.id} {...r} picked={open === r.id} onOpen={() => setOpen(r.id)} />)}</div>
      <p className="data-group">Your details</p>
      <div className="data-list">{detailRows.map((r) => <DataRow key={r.id} {...r} picked={open === r.id} onOpen={() => setOpen(r.id)} />)}</div>

      {open && (
        <DataSheetView title={SHEET_TITLES[open]} onClose={() => setOpen(null)}>
          {open === "mychart" && (
            <EpicImport mode="test" uid={uid} existing={existing} medications={medications} onSave={saveAndStay} onShowResults={showResults} onDeleteResults={onDeleteClinic} />
          )}
          {open === "hospital" && (
            <EpicImport mode="production" uid={uid} existing={existing} medications={medications} onSave={saveAndStay} onShowResults={showResults} onDeleteResults={onDeleteClinic} />
          )}
          {open === "pdf" && <PdfImport existing={existing} onSave={saveAndStay} onShowResults={showResults} personName={personName} autoPick={pickPdf} />}
          {open === "text" && <ReportImport existing={existing} onSave={saveAndStay} onShowResults={showResults} personName={personName} />}
          {open === "hand" && <HandEntry onSave={save} />}
          {open === "vitals" && <VitalsCard state={vitals} days={wearables.days} weightChangeKg={weightChangeKg} />}
          {open === "meds" && <MedicationsCard state={medications} />}
          {open === "habits" && <LifestyleCard state={habits} />}
          {open === "phone" && <WearablesCard state={wearables} />}
        </DataSheetView>
      )}
    </section>
  );
}

type DataRowProps = { id: DataSheet; icon: DataIconName; tone: string; title: string; sub: string; ai?: boolean; tag?: string; status?: string };

function DataRow({ icon, tone, title, sub, ai, tag, status, picked, onOpen }: DataRowProps & { picked?: boolean; onOpen: () => void }) {
  return (
    <button className={`data-row${picked ? " picked" : ""}`} aria-current={picked || undefined} onClick={onOpen}>
      <span className={`data-ico ${tone}`}><DataIcon name={icon} /></span>
      <span className="data-text">
        <b>{title}{ai && <span className="data-ai">AI</span>}{tag && <span className="test-tag">{tag}</span>}</b>
        <span>{sub}</span>
      </span>
      {status ? <span className="data-status">{status}</span> : <span className="data-chev" aria-hidden="true">›</span>}
    </button>
  );
}

function DataSheetView({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    document.body.classList.add("sheet-open");
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.classList.remove("sheet-open");
    };
  }, [onClose]);
  return (
    <div className="sheet-backdrop data-backdrop" onClick={onClose}>
      <div className="sheet data-sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="coach-grab" aria-hidden="true" />
        <div className="sheet-head">
          <h2>{title}</h2>
          <button ref={closeRef} type="button" className="coach-close" onClick={onClose} aria-label="Close">×</button>
        </div>
        {children}
      </div>
    </div>
  );
}

type DataIconName = "link" | "pdf" | "text" | "pen" | "heart" | "pill" | "leaf" | "phone";
const DATA_ICONS: Record<DataIconName, JSX.Element> = {
  link: <><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></>,
  pdf: <><path d="M7 3h7l5 5v13H7z" /><path d="M14 3v5h5M10 13h6M10 17h4" /></>,
  text: <path d="M5 5h14M5 10h14M5 15h9M5 20h6" />,
  pen: <><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="M13 7l4 4" /></>,
  heart: <><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" /><path d="M8 12h2l1.5-2 2 4 1.5-2h2" /></>,
  pill: <><rect x="3" y="9" width="18" height="7" rx="3.5" transform="rotate(-35 12 12.5)" /><path d="M9.5 8.5l5 7" /></>,
  leaf: <><path d="M5 19c0-8 5-13 14-14-1 9-6 14-14 14z" /><path d="M5 19l7-7" /></>,
  phone: <><rect x="7" y="3" width="10" height="18" rx="2" /><path d="M11 18h2" /></>,
};
function DataIcon({ name }: { name: DataIconName }) {
  return <svg className="nav-icon" viewBox="0 0 24 24" aria-hidden="true">{DATA_ICONS[name]}</svg>;
}

// Typing results in: date, clinic, and one or more of the key markers.
function HandEntry({ onSave }: { onSave: (rows: Result[]) => void }) {
  const [reportDate, setReportDate] = useState("");
  const [clinicName, setClinicName] = useState("");
  const [rows, setRows] = useState<{ markerName: string; value: string }[]>([
    { markerName: MARKERS[0].name, value: "" },
  ]);

  const hasValue = rows.some((r) => r.value !== "");
  const today = todayIso();
  const future = Boolean(reportDate) && reportDate > today;
  const valid = Boolean(reportDate && clinicName && hasValue) && !future;
  const missing = [
    !reportDate && "a report date",
    !clinicName && "a clinic or lab name",
    !hasValue && "at least one value",
  ].filter(Boolean) as string[];

  function save() {
    const out: Result[] = rows
      .filter((r) => r.value !== "" && !Number.isNaN(Number(r.value)))
      .map((r) => {
        const m = findMarker(r.markerName)!;
        return {
          reportDate,
          clinicName,
          markerName: m.name,
          value: Number(r.value),
          unit: m.unit,
          referenceLow: m.referenceLow,
          referenceHigh: m.referenceHigh,
        };
      });
    onSave(out);
  }

  return (
    <div className="card">
      <label>Report date
        <input type="date" value={reportDate} max={today} onChange={(e) => setReportDate(e.target.value)} />
      </label>
      {future && <p className="note error">The report date can't be after today.</p>}
      <label>Clinic or lab
        <input value={clinicName} onChange={(e) => setClinicName(e.target.value)} placeholder="e.g. Maple Ridge Clinic" />
      </label>

      {rows.map((r, i) => (
        <div className="row" key={i}>
          <select
            value={r.markerName}
            onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, markerName: e.target.value } : x)))}
          >
            {MARKERS.map((m) => <option key={m.name}>{m.name}</option>)}
          </select>
          <input
            inputMode="decimal"
            placeholder="value"
            value={r.value}
            onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
          />
        </div>
      ))}

      <div className="row">
        <button className="btn secondary" onClick={() => setRows([...rows, { markerName: MARKERS[0].name, value: "" }])}>
          Add another marker
        </button>
        <button className="btn" disabled={!valid} onClick={save}>Save report</button>
      </div>
      {!valid && missing.length > 0 && (
        <p className="note">To save, add {missing.join(", ")}.</p>
      )}
    </div>
  );
}

function FiveYearStory({ results }: { results: Result[] }) {
  const cacheKey = (() => {
    const dates = results.map((r) => r.reportDate).sort();
    return `story:${results.length}:${dates[dates.length - 1] ?? ""}`;
  })();
  const [story, setStory] = useState<string | null>(() => {
    try {
      return localStorage.getItem(cacheKey);
    } catch {
      return null;
    }
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function build() {
    setBusy(true);
    setErr(null);
    try {
      const markers = markerSummaries(results).map((m) => ({ ...m, trend: m.trend ?? "Not enough reports to show a trend." }));
      const res = await aiFetch("/api/story", { markers });
      const data = await res.json();
      if (!res.ok || !data.story) throw new Error(data.error || "Could not build the story");
      setStory(data.story);
      try {
        localStorage.setItem(cacheKey, data.story);
      } catch {
        // Storage blocked: the story still shows for this visit.
      }
    } catch (e) {
      setErr(`Could not build the story right now (${(e as Error).message}).`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card story-card ai-card">
      <h2>Five-year story</h2>
      {story ? (
        <>
          <p className="summary-text">{story}</p>
          <div className="row">
            <button className="btn secondary" disabled={busy} onClick={build}>
              {busy ? "Building…" : "Build again"}
            </button>
            <button className="btn secondary" disabled={busy} onClick={() => { try { localStorage.removeItem(cacheKey); } catch { /* storage blocked */ } setStory(null); }}>
              Remove story
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="muted">A short plain-language paragraph on how your numbers changed across all markers over five years.</p>
          <button className="btn" disabled={busy} onClick={build}>
            {busy ? "Building…" : "Build five-year story"}
          </button>
        </>
      )}
      {err && <p className="notice">{err}</p>}
    </div>
  );
}

function VisitSummary({
  results,
  meds,
  habitSnapshots,
  questions,
  vitals,
}: {
  results: Result[];
  meds: Medication[];
  habitSnapshots: HabitSnapshot[];
  questions: string[];
  vitals: string[];
}) {
  const current = latestSnapshot(habitSnapshots);
  const lifestyle = current ? habitLines(current) : [];
  const cacheKey = (() => {
    const dates = results.map((r) => r.reportDate).sort();
    // A change to the medication list makes a fresh summary.
    const medKey = meds.map((d) => `${d.name}|${d.dose}|${d.frequency}`).sort().join(";");
    return `visit-summary:${results.length}:${dates[dates.length - 1] ?? ""}:${medKey}:${lifestyle.join(";")}:${vitals.join(";")}`;
  })();
  const [text, setText] = useState<string | null>(() => {
    try {
      return localStorage.getItem(cacheKey);
    } catch {
      return null;
    }
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function generate() {
    setBusy(true);
    setErr(null);
    try {
      const markers = markerSummaries(results).map((m) => ({ ...m, trend: m.trend ?? "Not enough reports to show a trend." }));
      const res = await aiFetch("/api/visit", {
        markers,
        medications: meds
          .map((d) => ({ name: d.name, dose: [d.dose, d.frequency].filter(Boolean).join(", "), startDate: "" })),
        lifestyle,
        vitals,
        questions: questions.slice(0, 20),
      });
      const data = await res.json();
      if (!res.ok || !data.summary) throw new Error(data.error || "Could not generate");
      setText(data.summary);
      try {
        localStorage.setItem(cacheKey, data.summary);
      } catch {
        // Storage blocked: the summary still shows for this visit.
      }
    } catch (e) {
      setErr((e as Error).message || "Couldn't generate advice right now. Please try again in a minute.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card visit-summary ai-card">
      <h2>AI visit summary</h2>
      {text ? (
        <p className="summary-text">{text}</p>
      ) : (
        <>
          <p className="muted">Turns your results, vitals, medications and questions into one page to bring to the appointment.</p>
          <button className="btn" onClick={generate} disabled={busy}>
            {busy ? "Drafting…" : "Draft visit summary"}
          </button>
          {err && <p className="muted">{err}</p>}
        </>
      )}
      <p className="muted small">AI-written from your data. Check every point with your doctor.</p>
    </div>
  );
}

const VISIT_SUB = "Walk in ready. Walk out with answers.";

function VisitPrep({
  results,
  medications,
  habits,
  vitals,
  heightCm,
}: {
  results: Result[];
  medications: MedicationsState;
  habits: HabitsState;
  vitals: VitalsSummary;
  heightCm: number | null;
}) {
  // Blood pressure is listed like a flagged lab when the home average is above normal.
  const bp = bpVisit(vitals);
  const items: { name: string; value: string; unit: string; reason: { label: string; detail: string; tone: string }; questions: string[] }[] = [
    ...(bp ? [{ name: "Blood pressure", value: bp.value, unit: "avg 30 days", reason: bp, questions: bp.questions }] : []),
    ...visitPrepItems(results).map((i) => ({
      name: i.marker.name,
      value: formatValue(i.latest.value, historyFor(results, i.marker.name)),
      unit: i.latest.unit,
      reason: i.reason,
      questions: i.questions,
    })),
  ];
  const vitalCount = [vitals.bp, vitals.weight, vitals.bmi, vitals.rhr].filter((v) => v !== null).length;
  const questionCount = items.reduce((n, i) => n + i.questions.length, 0);
  const reasonText = (r: { label: string; detail: string }) => (r.detail ? `${r.label}, ${r.detail}` : r.label);
  const text = items
    .map((i) => `${i.name} (${i.value} ${i.unit}; ${reasonText(i.reason)}):\n${i.questions.map((q) => `- ${q}`).join("\n")}`)
    .join("\n\n");
  const [copied, setCopied] = useState(false);
  // Printing shows every question, including the folded ones.
  useEffect(() => {
    const open = () => document.querySelectorAll<HTMLDetailsElement>(".visit-more").forEach((d) => (d.open = true));
    window.addEventListener("beforeprint", open);
    return () => window.removeEventListener("beforeprint", open);
  }, []);

  if (results.length === 0) {
    return (
      <section>
        <PageHero title="Doctor visit preparation" sub={VISIT_SUB} />
        {hasVitals(vitals) && <VisitVitalsCard summary={vitals} heightCm={heightCm} />}
        <div className="card"><p className="muted">No lab results yet. Import a lab report in {ADD_PAGE} to get questions for your doctor.</p></div>
      </section>
    );
  }

  return (
    <section>
      <PageHero title="Doctor visit preparation" sub={VISIT_SUB}>
        <div className="hero-pills">
          <span className="hero-pill glass">{questionCount} {questionCount === 1 ? "question" : "questions"}</span>
          <span className="hero-pill glass">{medications.meds.length} {medications.meds.length === 1 ? "medication" : "medications"}</span>
          {vitalCount > 0 && <span className="hero-pill glass">{vitalCount} {vitalCount === 1 ? "vital" : "vitals"}</span>}
        </div>
      </PageHero>
      {hasVitals(vitals) && <VisitVitalsCard summary={vitals} heightCm={heightCm} />}
      <MedicationsCard state={medications} readOnly />
      <LifestyleCard state={habits} readOnly />
      <VisitSummary
        key={medications.status + habits.status}
        results={results}
        meds={medications.meds}
        habitSnapshots={habits.snapshots}
        vitals={vitalLines(vitals)}
        questions={items.flatMap((i) => i.questions)} />
      <div className="section-head visit-head">
        <h2 className="section-title">Questions for your doctor</h2>
        {items.length > 0 && <span className="muted">{items.length} {items.length === 1 ? "topic" : "topics"}</span>}
      </div>
      {items.length === 0 && <p>Nothing is flagged right now. Everything is in range.</p>}
      {items.map((i) => (
        <div className="card visit-item" key={i.name}>
          <div className="visit-top">
            <h2>{i.name}</h2>
            <span className="visit-val">{i.value}<small>{i.unit}</small></span>
          </div>
          <p className={`visit-reason ${i.reason.tone}`}>
            <i aria-hidden="true" />
            <b>{i.reason.label}</b>
            {i.reason.detail && <span> · {i.reason.detail}</span>}
          </p>
          <p className="visit-q">{i.questions[0]}</p>
          {i.questions.length > 1 && (
            <details className="visit-more">
              <summary>{i.questions.length - 1} more {i.questions.length - 1 === 1 ? "question" : "questions"}</summary>
              <ol start={2}>{i.questions.slice(1).map((q) => <li key={q}>{q}</li>)}</ol>
            </details>
          )}
        </div>
      ))}
      <div className="visit-actions no-print">
        {items.length > 0 && (
          <button
            className="btn"
            onClick={async () => {
              await navigator.clipboard.writeText(text);
              setCopied(true);
            }}
          >
            {copied ? "Copied" : "Copy questions"}
          </button>
        )}
        <button className="btn" onClick={() => window.print()}>Print or PDF</button>
      </div>
      <p className="disclaimer">{DISCLAIMER}</p>
    </section>
  );
}

function Ask({ results }: { results: Result[] }) {
  const [input, setInput] = useState("");
  const [log, setLog] = useState<{ q: string; a: string }[]>([]);

  function send() {
    if (!input.trim()) return;
    setLog([...log, { q: input, a: answer(input, results) }]);
    setInput("");
  }

  return (
    <section>
      <PageHero title="Ask about" accent="your results" sub="Answers use only your own numbers." />
      <div className="ask-chips">
        {["Latest LDL", "What does HbA1c mean?", "What's on my watch list?"].map((q) => (
          <button key={q} className="ask-chip" onClick={() => setLog((l) => [...l, { q, a: answer(q, results) }])}>{q}</button>
        ))}
      </div>
      <div className="chat">
        {log.length === 0 && <p className="muted chat-empty">Tap a question above or type your own.</p>}
        {log.map((entry, i) => (
          <div key={i} className="chat-turn">
            <p className="q">{entry.q}</p>
            <p className="a">{entry.a}</p>
          </div>
        ))}
        <div className="ask-form">
          <textarea
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            placeholder="Ask a question"
            aria-label="Ask a question"
          />
          <button className="btn" onClick={send}>Send</button>
        </div>
      </div>
      <p className="disclaimer">{DISCLAIMER}</p>
    </section>
  );
}

function Settings({
  profile,
  user,
  onSignOut,
  onSaveProfile,
  resultCount,
  onDeleteResults,
}: {
  profile: Profile;
  user: User;
  onSignOut: () => Promise<void>;
  onSaveProfile: (p: Profile) => Promise<void>;
  resultCount: number;
  onDeleteResults: () => void;
}) {
  const [draft, setDraft] = useState<Profile>(profile);
  return (
    <section>
      <div className="page-hero settings-hero">
        <div className="settings-avatar" aria-hidden="true">{(profile.name.trim()[0] || "?").toUpperCase()}</div>
        <div>
          <p className="settings-name">{profile.name || "Your profile"}</p>
          <p className="page-sub">{user.email}</p>
        </div>
      </div>
      <div className="card">
        <h2>Profile</h2>
        <ProfileFields value={draft} onChange={setDraft} />
        <button className="btn secondary" onClick={() => onSaveProfile(draft)}>Save profile</button>
      </div>
      <AccountCard user={user} onSignOut={onSignOut} />
      <DataCard user={user} resultCount={resultCount} onDeleteResults={onDeleteResults} />
      <div className="card how-card">
        <h2>About</h2>
        <ul>
          <li><strong>What it does:</strong> brings lab results from several clinics into one view, shows trends for each marker, flags markers near or beyond a limit, and prepares questions for a visit.</li>
          <li><strong>Your data:</strong> your profile, height, vitals, medications, habits and the results read from your reports are saved to your account. The PDF files themselves are not kept. Your name and date of birth are never sent to the AI.</li>
          <li><strong>AI note:</strong> trend notes are written by Google Gemini from the numbers shown in the app. Habit-change markers on the charts show timing, not cause.</li>
          <li><strong>Not medical advice:</strong> optimal ranges are general guides. Check results with your doctor or lab report.</li>
        </ul>
        <p className="settings-legal"><a href="/privacy">Privacy Policy</a> · <a href="/terms">Terms of Use</a></p>
      </div>
    </section>
  );
}

function AccountCard({ user, onSignOut }: { user: User; onSignOut: () => Promise<void> }) {
  return (
    <div className="card">
      <h2>Account</h2>
      <p className="muted">Logged in as {user.email}</p>
      <button className="btn secondary" onClick={() => onSignOut()}>Log out</button>
    </div>
  );
}

function DataCard({ user, resultCount, onDeleteResults }: { user: User; resultCount: number; onDeleteResults: () => void }) {
  const [confirmingResults, setConfirmingResults] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function deleteAccount() {
    setBusy(true);
    setError(null);
    try {
      // Confirm it's really them before anything is removed.
      await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email ?? "", password));
      await deleteAllCloudData(user.uid);
      await deleteUser(user);
    } catch (err) {
      setError(authErrorText(err));
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <h2>Your data</h2>
      <p className="muted">{resultCount} {resultCount === 1 ? "result" : "results"} saved to your account.</p>
      {!confirmingResults ? (
        <button className="btn secondary" disabled={resultCount === 0} onClick={() => setConfirmingResults(true)}>Delete all my results</button>
      ) : (
        <div>
          <p>This permanently deletes every saved result from your account. Your profile and login stay. It can't be undone.</p>
          <div className="row">
            <button className="btn danger" onClick={() => { onDeleteResults(); setConfirmingResults(false); }}>Yes, delete my results</button>
            <button className="btn secondary" onClick={() => setConfirmingResults(false)}>Cancel</button>
          </div>
        </div>
      )}
      {!deleting ? (
        <button className="link danger-link" onClick={() => setDeleting(true)}>Delete my account</button>
      ) : (
        <div>
          <p>This permanently deletes your account, profile, vitals, medications, habits, wearable data and every saved result. It can't be undone.</p>
          <label>Enter your password to confirm
            <input type="password" value={password} autoComplete="current-password" onChange={(e) => setPassword(e.target.value)} />
          </label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="row">
            <button className="btn danger" disabled={busy || !password} onClick={deleteAccount}>{busy ? "Deleting…" : "Delete everything"}</button>
            <button className="btn secondary" disabled={busy} onClick={() => { setDeleting(false); setPassword(""); setError(null); }}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
