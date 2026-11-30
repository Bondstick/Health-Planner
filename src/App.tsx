import { useEffect, useMemo, useRef, useState } from "react";
import { EmailAuthProvider, deleteUser, reauthenticateWithCredential, type User } from "firebase/auth";
import { MARKERS, allMarkers, findMarker, markerFor, rangeLabel } from "./lib/markers";
import { isOnlySample, loadSample, mergeResults } from "./lib/storage";
import {
  deleteAllCloudData,
  deleteAllCloudMedications,
  deleteCloudMedication,
  loadCloudMedications,
  saveCloudMedication,
  saveCloudProfile,
  syncCloudResults,
} from "./lib/cloud";
import { profileLabel, type Profile } from "./lib/profile";
import { ProfileFields, authErrorText, cleanProfile } from "./Account";
import type { Marker, Result } from "./lib/types";
import {
  explain,
  historyFor,
  latest,
  optimalLabel,
  markerSummaries,
  radarFlags,
  resultStatus,
  trendArrow,
  visitPrepItems,
  doctorQuestions,
} from "./lib/analysis";
import { answer, DISCLAIMER } from "./lib/chat";
import { correlation, parseLifestyle, trajectory } from "./lib/trends";
import lifestyleCsv from "./data/lifestyle_sample.csv?raw";
import { isCurrent, type Medication } from "./lib/medications";
import { MedicationsCard, type MedicationsState } from "./Medications";

const LIFESTYLE = parseLifestyle(lifestyleCsv);
import { PdfImport } from "./PdfImport";
import { ImportReview } from "./ImportReview";
import { toImportRows, type ImportRow, type RawRow } from "./lib/importRows";

type Tab = "home" | "add" | "visit" | "ask" | "demo";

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
  const [tab, setTab] = useState<Tab>("home");
  const [openMarker, setOpenMarker] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile>(initialProfile);
  const name = profile.name;
  const [notice, setNotice] = useState<string | null>(null);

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

  function loadSampleData() {
    try {
      const sample = loadSample();
      if (sample.length === 0) throw new Error("the sample file is empty");
      setResults(sample);
      const reports = new Set(sample.map((r) => r.reportDate + r.clinicName)).size;
      setNotice(`Sample data loaded: ${reports} reports, ${sample.length} results.`);
      setOpenMarker(null);
      setTab("home");
    } catch (err) {
      setNotice(`Could not load the sample data: ${(err as Error).message}`);
    }
  }

  // Switching tabs clears the banner, so it can't shift the buttons under a tap.
  function go(next: Tab) {
    setNotice(null);
    setTab(next);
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
    <div className="app">
      <header className="top">
        <button className="brand" onClick={() => { go("home"); setOpenMarker(null); }}>Health Planner</button>
        {profileLabel(profile) && <span className="profile-pill">{profileLabel(profile)}</span>}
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
              onBack={() => setOpenMarker(null)}
            />
          ) : (
            <Home results={results} name={name} profile={profile} medications={medications} onOpen={setOpenMarker} onGoAdd={() => go("add")} onLoadSample={loadSampleData} />
          ))}
        {tab === "add" && (
          <AddResults
            existing={results}
            onSave={(rows) => {
              // The first real import replaces the demo sample instead of mixing with it.
              const replaceSample = isOnlySample(results);
              // Merge by marker and date; results already saved are skipped.
              const merged = mergeResults(replaceSample ? [] : results, rows);
              setResults(merged.results);
              setNotice(
                `Saved ${merged.added} ${merged.added === 1 ? "result" : "results"}` +
                  (merged.skipped ? `, skipped ${merged.skipped} already saved.` : ".") +
                  (replaceSample ? " The sample data was removed. You can load it again under Settings." : ""),
              );
              setTab("home");
            }}
          />
        )}
        {tab === "visit" && <VisitPrep results={results} medications={medications} />}
        {tab === "ask" && <Ask results={results} />}
        {tab === "demo" && (
          <Demo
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
            onLoad={loadSampleData}
            onClear={async () => {
              setResults([]);
              try {
                await deleteAllCloudMedications(user.uid);
                setMeds([]);
                setNotice("All data cleared.");
              } catch {
                setNotice("Results cleared, but your medications couldn't be removed. Check your connection and try again.");
              }
            }}
          />
        )}
      </main>

      <nav className="bottom-nav" aria-label="Main">
        <NavButton label="Home" active={tab === "home"} onClick={() => { go("home"); setOpenMarker(null); }} />
        <NavButton label="Add results" active={tab === "add"} onClick={() => go("add")} />
        <NavButton label="Visit prep" active={tab === "visit"} onClick={() => go("visit")} />
        <NavButton label="Ask" active={tab === "ask"} onClick={() => go("ask")} />
        <NavButton label="Settings" active={tab === "demo"} onClick={() => go("demo")} />
      </nav>
    </div>
  );
}

function NavButton({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button className={active ? "nav-btn active" : "nav-btn"} onClick={onClick}>
      {label}
    </button>
  );
}

function greeting(): string {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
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
  onLoadSample,
}: {
  results: Result[];
  name: string;
  profile: Profile;
  medications: MedicationsState;
  onOpen: (name: string) => void;
  onGoAdd: () => void;
  onLoadSample: () => void;
}) {
  const [query, setQuery] = useState("");

  if (results.length === 0) {
    return (
      <section>
        <p className="greeting">{greeting()}{name ? `, ${name}` : ""}</p>
        <h1>Your health numbers</h1>
        <div className="card">
          <p>No results yet. Import a lab report PDF to see your numbers and trends.</p>
          <div className="row">
            <button className="btn" onClick={onGoAdd}>Import a PDF</button>
            <button className="btn secondary" onClick={onLoadSample}>Load sample data</button>
          </div>
          <p className="muted small">Sample data is made up, for trying the app.</p>
        </div>
        <MedicationsCard state={medications} />
      </section>
    );
  }

  const flags = radarFlags(results);
  const reports = new Set(results.map((r) => r.reportDate + r.clinicName)).size;
  const years = new Set(results.map((r) => r.reportDate.slice(0, 4))).size;
  const shown = allMarkers(results).filter((m) => m.name.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <section>

      <input
        className="search"
        placeholder="Search key metrics"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        aria-label="Search key metrics"
      />

      <div className="synced">
        <strong>All {reports} reports unified.</strong>
        <span>{years} years of data synced, last updated {results.map((r) => r.reportDate).sort().slice(-1)[0]}</span>
      </div>

      <h2 className="section-title">Key metrics</h2>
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
                <span className="metric-name">{m.name}</span>
                <span className={`metric-value ${badgeClass(s)}`}>
                  {last.value} <small>{last.unit}</small>
                </span>
                <span className="metric-trend">
                  {dir === "Stable" ? "Stable" : `${dir} since ${first.reportDate.slice(0, 4)}`}
                </span>
              </span>
              <RangeBar value={last.value} low={last.referenceLow} high={last.referenceHigh} tone={badgeClass(s)} />
            </button>
          );
        })}
      </div>

      {flags.length > 0 && (
        <div className="card watch">
          <h2>Watch list</h2>
          {flags.map((f) => (
            <button key={f.markerName} className="watch-item" onClick={() => onOpen(f.markerName)}>
              {f.reason}
            </button>
          ))}
        </div>
      )}

      <FiveYearStory results={results} />

      <MedicationsCard state={medications} />

      <h2 className="section-title">Timeline</h2>
      <TimelineList results={results} />

      <p className="note">Optimal ranges are placeholders. Verify against your lab's report and a clinical source before real use.</p>
    </section>
  );
}

function RangeBar({ value, low, high, tone }: { value: number; low: number | null; high: number | null; tone: string }) {
  // A range with one open side ("<200") runs to the end of the bar on that side.
  const lo = Math.min(low ?? value, value, high ?? value) - (low === null ? Math.abs(high ?? value) * 0.3 : 0);
  const hi = Math.max(high ?? value, value, low ?? value) + (high === null ? Math.abs(low ?? value) * 0.3 : 0);
  const span = hi - lo || 1;
  const pct = (x: number) => ((x - lo) / span) * 100;
  const bandLow = low ?? lo;
  const bandHigh = high ?? hi;
  return (
    <span className="range-bar" aria-hidden="true">
      {(low !== null || high !== null) && (
        <span className="range-normal" style={{ bottom: `${pct(bandLow)}%`, height: `${pct(bandHigh) - pct(bandLow)}%` }} />
      )}
      <span className={`range-dot ${tone}`} style={{ bottom: `${pct(value)}%` }} />
    </span>
  );
}

function TimelineList({ results }: { results: Result[] }) {
  const [showAll, setShowAll] = useState(false);
  const groups = new Map<string, { date: string; clinic: string; count: number }>();
  results.forEach((r) => {
    const key = r.reportDate + "|" + r.clinicName;
    const g = groups.get(key) ?? { date: r.reportDate, clinic: r.clinicName, count: 0 };
    g.count += 1;
    groups.set(key, g);
  });
  const allRows = [...groups.values()].sort((a, b) => b.date.localeCompare(a.date));
  const rows = showAll ? allRows : allRows.slice(0, 5);
  return (
    <div className="card">
      {rows.map((g) => (
        <div className="timeline-row" key={g.date + g.clinic}>
          <span>
            <strong>{g.date}</strong>
            <small>{g.clinic}</small>
          </span>
          <span className="muted">{g.count} markers</span>
        </div>
      ))}
      {allRows.length > 5 && (
        <button className="link more-link" onClick={() => setShowAll((v) => !v)}>
          {showAll ? "Show less" : `More (${allRows.length - 5} more)`}
        </button>
      )}
    </div>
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
      const res = await fetch("/api/trends", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          marker: m.name,
          unit: latestRow?.unit ?? m.unit,
          low: latestRow?.referenceLow ?? null,
          high: latestRow?.referenceHigh ?? null,
          readings: points.map((p) => ({ date: p.reportDate, value: p.value })),
          facts,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.actionable) throw new Error(data.error || "Could not generate");
      setText(data.actionable);
      try {
        if (cacheKey) localStorage.setItem(cacheKey, data.actionable);
      } catch {
        // Storage blocked: the text still shows for this visit.
      }
    } catch (e) {
      setErr(`Could not generate right now (${(e as Error).message}).`);
    } finally {
      setBusy(false);
    }
  }

  if (text) return <span>{text}</span>;
  return (
    <span>
      <button className="link" onClick={generate} disabled={busy || points.length < 2}>
        {busy ? "Generating…" : "Generate advice"}
      </button>
      {err && <span className="muted"> {err}</span>}
    </span>
  );
}

function MarkerDetail({ name, results, onBack }: { name: string; results: Result[]; onBack: () => void }) {
  const [view, setView] = useState<"graph" | "table" | "explain">("graph");
  const m = markerFor(name, results);
  const history = historyFor(results, name);
  const last = latest(results, name);
  const questions = useMemo(() => (m ? doctorQuestions(results, m) : []), [results, m]);
  // Chart: the latest reading of each year, for the last five years. The Table tab keeps every result.
  const byYear = new Map<string, Result>();
  history.forEach((h) => byYear.set(h.reportDate.slice(0, 4), h));
  const chartHistory = [...byYear.keys()].sort().slice(-5).map((y) => byYear.get(y)!);

  if (!m || !last) {
    return (
      <section>
        <button className="link" onClick={onBack}>← Back</button>
        <p>No results for {name}.</p>
      </section>
    );
  }

  const s = resultStatus(last);
  // The chart's normal band is the latest result's own range; each dot is coloured by its own range.
  const low = last.referenceLow;
  const high = last.referenceHigh;
  const range = last.rangeText || rangeLabel(low, high);
  const hasOptimal = m.optimalLow !== undefined && m.optimalHigh !== undefined;
  const tabs: { id: "graph" | "table" | "explain"; label: string }[] = [
    { id: "graph", label: "Graph View" },
    { id: "table", label: "Table" },
    { id: "explain", label: "AI Analysis" },
  ];

  return (
    <section>
      <div className="marker-head">
        <h1>{m.name}</h1>
        <p className="muted">{last.value} {last.unit} · {last.reportDate}</p>
      </div>

      <div className="tabs" role="tablist">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={view === t.id} className={view === t.id ? "tab active" : "tab"} onClick={() => setView(t.id)}>
            {t.label}
          </button>
        ))}
      </div>

      {view === "graph" && (
        <div className="chart-wrap">
          <p className="chart-sub">{chartHistory.length}-year multi-point chart</p>
          <Chart history={chartHistory} low={low} high={high} optLow={m.optimalLow ?? null} optHigh={m.optimalHigh ?? null} unit={last.unit} />
        </div>
      )}
      {view === "graph" && (
        <p className="range-line">
          {range ? `Normal ${range}` : "No normal range on the report"}
          {!last.rangeText && range ? ` ${last.unit}` : ""}
          {hasOptimal && ` · Optimal ${m.optimalLow}–${m.optimalHigh} ${m.unit} (demo value)`}
        </p>
      )}

      {view === "graph" && (() => {
        const traj = trajectory(history, m);
        const zone = correlation(history, m, LIFESTYLE, "zone2", "low-intensity cardio minutes per week");
        const fib = correlation(history, m, LIFESTYLE, "fiber", "fiber grams per day");
        return (
          <div className="trend-card">
            <h2>AI Trend Intelligence</h2>
            <ul>
              <li><strong>Trajectory:</strong> {traj ?? "Not enough readings in the last three years."}</li>
              <li><strong>Correlations:</strong> {zone ?? "Not enough matching data."} {fib ?? ""}</li>
              <li><strong>Actionable:</strong> <Actionable key={m.name} m={m} points={chartHistory} facts={[traj, zone, fib].filter((f): f is string => Boolean(f))} /></li>
            </ul>
          </div>
        );
      })()}

      {view === "table" && (
        <div className="card">
          <table>
            <thead>
              <tr><th>Date</th><th>Value</th><th>Normal range</th><th>Clinic</th></tr>
            </thead>
            <tbody>
              {[...history].reverse().map((h) => (
                <tr key={h.reportDate + h.clinicName + h.value}>
                  <td>{h.reportDate}</td>
                  <td>
                    {h.value} {h.unit}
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

      {view === "explain" && (
        <>
          <div className="card">
            <h2>What this means</h2>
            <p>{explain(results, m)}</p>
            <p className="disclaimer">{DISCLAIMER}</p>
          </div>
          <div className="card">
            <h2>Questions for your doctor</h2>
            <ol>
              {questions.map((q) => <li key={q}>{q}</li>)}
            </ol>
          </div>
        </>
      )}
    </section>
  );
}

function Chart({
  history,
  low,
  high,
  optLow,
  optHigh,
  unit,
}: {
  history: Result[];
  low: number | null;
  high: number | null;
  optLow: number | null;
  optHigh: number | null;
  unit: string;
}) {
  // Fixed drawing area; the SVG scales to the card's full width.
  const W = 340;
  const H = 340;
  const PX = 18; // left/right inset inside the frame
  const TOP = 26; // room for value labels above the top dot
  const BOT = 30; // room for year labels below the frame
  const values = history.map((h) => h.value);
  const limits = [low, high, optLow, optHigh].filter((v): v is number => v !== null);
  const yMin = Math.min(...limits, ...values) * 0.9;
  const yMax = Math.max(...limits, ...values) * 1.05 || 1;
  const plotW = W - 2 * PX;
  const plotH = H - TOP - BOT;
  const x = (i: number) => PX + (i * plotW) / Math.max(1, history.length - 1);
  const y = (v: number) => TOP + plotH - ((v - yMin) / (yMax - yMin)) * plotH;
  const points = history.map((h, i) => `${x(i)},${y(h.value)}`).join(" ");
  // First index of the trailing run of readings outside the lab range (-1 if none).
  let outStart = -1;
  for (let i = history.length - 1; i >= 0; i--) {
    if (resultStatus(history[i]) === "Out of range") outStart = i;
    else break;
  }

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`Trend chart in ${unit}`}>
      {outStart >= 0 && (
        <rect x={x(outStart) - 10} y={TOP} width={PX + plotW - (x(outStart) - 10)} height={plotH} className="out-zone" />
      )}
      {(low !== null || high !== null) && (
        <rect x={PX} y={y(high ?? yMax)} width={plotW} height={Math.max(0, y(low ?? yMin) - y(high ?? yMax))} className="ref-band" />
      )}
      {optLow !== null && optHigh !== null && (
        <rect x={PX} y={y(optHigh)} width={plotW} height={Math.max(0, y(optLow) - y(optHigh))} className="opt-band" />
      )}
      {(low !== null || high !== null) && (
        <text x={PX + 6} y={(low !== null ? y(low) : TOP + plotH) - 6} className="zone-label">Normal range {rangeLabel(low, high)}</text>
      )}
      <polyline points={points} className="line" fill="none" />
      {history.map((h, i) => {
        const s = resultStatus(h);
        const cls = s === "In range" ? "dot ok" : s === "Near edge" ? "dot watch" : "dot out";
        return <circle key={h.reportDate + h.clinicName} cx={x(i)} cy={y(h.value)} r={4.5} className={cls} />;
      })}
      {history.map((h, i) => (
        <text key={"v" + h.reportDate + h.clinicName} x={x(i)} y={y(h.value) - 9} textAnchor="middle" className="point-label">
          {h.value}
        </text>
      ))}
      {history.map((h, i) => {
        return (
          <text key={"y" + h.reportDate} x={x(i)} y={H - 10} textAnchor="middle" className="axis">
            {h.reportDate.slice(0, 4)}
          </text>
        );
      })}
    </svg>
  );
}

function ReportImport({ existing, onSave }: { existing: Result[]; onSave: (rows: Result[]) => void }) {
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
      const res = await fetch("/api/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, answers: nextAnswers }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not read the report");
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
      setErr(`Could not read the report right now (${(e as Error).message}).`);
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
    <div className="card report-card">
      <h2>Import a lab report from text</h2>
      {questions.length === 0 && !ready && (
        <>
          <p className="muted">Paste the text of a lab report, for example: "LDL 120 on 11/28/2026 at Ridge Clinic". The app asks about anything missing before it builds the table. Use fictional text only in this demo: the text is sent to the AI service.</p>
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
            onSave={(rows) => { onSave(rows); reset(); setText(""); }}
            onCancel={reset}
          />
        )
      )}
      {err && <p className="muted">{err}</p>}
    </div>
  );
}

function AddResults({ existing, onSave }: { existing: Result[]; onSave: (rows: Result[]) => void }) {
  const [reportDate, setReportDate] = useState("");
  const [clinicName, setClinicName] = useState("");
  const [rows, setRows] = useState<{ markerName: string; value: string }[]>([
    { markerName: MARKERS[0].name, value: "" },
  ]);

  const hasValue = rows.some((r) => r.value !== "");
  const valid = Boolean(reportDate && clinicName && hasValue);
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
    <section>
      <h1>Add results</h1>
      <PdfImport existing={existing} onSave={onSave} />
      <ReportImport existing={existing} onSave={onSave} />
      <div className="card">
        <h2>Enter results by hand</h2>
        <label>Report date
          <input type="date" value={reportDate} onChange={(e) => setReportDate(e.target.value)} />
        </label>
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
        {!valid && (
          <p className="note">To save, add {missing.join(", ")}.</p>
        )}
      </div>
    </section>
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
      const res = await fetch("/api/story", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ markers }),
      });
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
    <div className="card story-card">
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

function VisitSummary({ results, meds, questions }: { results: Result[]; meds: Medication[]; questions: string[] }) {
  const cacheKey = (() => {
    const dates = results.map((r) => r.reportDate).sort();
    // A change to the medication list makes a fresh summary.
    const medKey = meds.filter((d) => isCurrent(d)).map((d) => `${d.name}|${d.dose}|${d.frequency}|${d.startDate}`).sort().join(";");
    return `visit-summary:${results.length}:${dates[dates.length - 1] ?? ""}:${medKey}`;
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
      const res = await fetch("/api/visit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          markers,
          medications: meds
            .filter((d) => isCurrent(d))
            .map((d) => ({ name: d.name, dose: [d.dose, d.frequency].filter(Boolean).join(", "), startDate: d.startDate })),
          questions: questions.slice(0, 20),
        }),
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
      setErr(`Could not generate right now (${(e as Error).message}).`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card visit-summary">
      <h2>AI visit summary</h2>
      {text ? (
        <p className="summary-text">{text}</p>
      ) : (
        <>
          <p className="muted">Turns your results, medications and questions into one page to bring to the appointment.</p>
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

function VisitPrep({ results, medications }: { results: Result[]; medications: MedicationsState }) {
  const items = visitPrepItems(results);
  const text = items
    .map((i) => `${i.marker.name}:\n${i.questions.map((q) => `- ${q}`).join("\n")}`)
    .join("\n\n");
  const [copied, setCopied] = useState(false);

  if (results.length === 0) return <section><h1>Visit prep</h1><p>No results yet.</p></section>;

  return (
    <section>
      <h1>Visit prep</h1>
      <MedicationsCard state={medications} />
      <VisitSummary key={medications.status} results={results} meds={medications.meds} questions={items.flatMap((i) => i.questions)} />
      {items.length === 0 && <p>Nothing is flagged right now. Everything is in range.</p>}
      {items.map((i) => (
        <div className="card" key={i.marker.name}>
          <h2>{i.marker.name}</h2>
          <ol>{i.questions.map((q) => <li key={q}>{q}</li>)}</ol>
        </div>
      ))}
      {items.length > 0 && (
        <button
          className="btn"
          onClick={async () => {
            await navigator.clipboard.writeText(text);
            setCopied(true);
          }}
        >
          {copied ? "Copied" : "Copy all"}
        </button>
      )}
      <button className="btn secondary no-print" onClick={() => window.print()}>Print or save as PDF</button>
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
      <h1>Ask about your results</h1>
      <p className="muted">Try: "latest LDL", "what does HbA1c mean", "what's on my watch list".</p>
      <div className="card">
        {log.length === 0 && <p className="muted">No questions yet.</p>}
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

function Demo({
  profile,
  user,
  onSignOut,
  onSaveProfile,
  onLoad,
  onClear,
}: {
  profile: Profile;
  user: User;
  onSignOut: () => Promise<void>;
  onSaveProfile: (p: Profile) => Promise<void>;
  onLoad: () => void;
  onClear: () => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [draft, setDraft] = useState<Profile>(profile);
  return (
    <section>
      <h1>Settings</h1>
      <div className="card how-card">
        <h2>How this works</h2>
        <ul>
          <li><strong>What it does:</strong> brings lab results from several clinics into one view, shows trends for each marker, flags markers near or beyond a limit, and prepares questions for a visit.</li>
          <li><strong>AI note:</strong> the trend note is written by Google Gemini from the numbers shown in the app. Lifestyle links are based on fictional sample data and show patterns, not causes.</li>
          <li><strong>Your data:</strong> your profile, your medications and the results read from your reports are saved to your account. The PDF files themselves are not kept. Your name and date of birth are never sent to the AI.</li>
          <li><strong>Sample data:</strong> the sample results and lifestyle values are made up.</li>
          <li><strong>Not medical advice:</strong> optimal ranges are placeholders. Check results with your doctor or lab report.</li>
          <li><strong>Next:</strong> add lifestyle in the app, and sync records from a patient portal.</li>
        </ul>
      </div>
      <div className="card">
        <h2>Profile</h2>
        <ProfileFields value={draft} onChange={setDraft} />
        <button className="btn secondary" onClick={() => onSaveProfile(draft)}>Save profile</button>
      </div>
      <div className="card">
        <p><strong>Sample data. Fictional values.</strong></p>
        <p className="muted">16 reports from 2016 to 2026, from three clinics.</p>
        <button className="btn" onClick={onLoad}>Load sample data</button>
      </div>
      <div className="card">
        {!confirming ? (
          <button className="btn secondary" onClick={() => setConfirming(true)}>Clear all data</button>
        ) : (
          <div className="row">
            <button className="btn danger" onClick={() => { onClear(); setConfirming(false); }}>Yes, clear everything</button>
            <button className="btn secondary" onClick={() => setConfirming(false)}>Cancel</button>
          </div>
        )}
      </div>
      <AccountCard user={user} onSignOut={onSignOut} />
    </section>
  );
}

function AccountCard({ user, onSignOut }: { user: User; onSignOut: () => Promise<void> }) {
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
      <h2>Account</h2>
      <p className="muted">Logged in as {user.email}</p>
      <button className="btn secondary" onClick={() => onSignOut()}>Log out</button>
      {!deleting ? (
        <button className="link danger-link" onClick={() => setDeleting(true)}>Delete my account</button>
      ) : (
        <div>
          <p>This permanently deletes your account, profile, medications and every saved result. It can't be undone.</p>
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
