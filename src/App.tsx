import { useEffect, useMemo, useState } from "react";
import { MARKERS, findMarker } from "./lib/markers";
import { hasSavedResults, loadName, loadResults, loadSample, saveName, saveResults } from "./lib/storage";
import type { Result } from "./lib/types";
import {
  explain,
  historyFor,
  latest,
  optimalLabel,
  radarFlags,
  statusOf,
  trendArrow,
  visitPrepItems,
  doctorQuestions,
} from "./lib/analysis";
import { answer, DISCLAIMER } from "./lib/chat";

type Tab = "home" | "add" | "visit" | "ask" | "demo";

export default function App() {
  // First visit on this device: load the sample data so the demo is ready at once.
  const [autoLoaded] = useState(() => !hasSavedResults());
  const [results, setResults] = useState<Result[]>(() =>
    hasSavedResults() ? loadResults() : loadSample(),
  );
  const [tab, setTab] = useState<Tab>("home");
  const [openMarker, setOpenMarker] = useState<string | null>(null);
  const [name, setName] = useState<string>(() => loadName());
  const [notice, setNotice] = useState<string | null>(() =>
    autoLoaded ? "Sample data loaded automatically. You can clear it under Demo data." : null,
  );

  // Switching tabs clears the banner, so it can't shift the buttons under a tap.
  function go(next: Tab) {
    setNotice(null);
    setTab(next);
  }

  useEffect(() => {
    saveResults(results);
  }, [results]);

  return (
    <div className="app">
      <header className="top">
        <span className="brand">Personal Health Planner</span>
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
            <Home results={results} name={name} onOpen={setOpenMarker} onGoAdd={() => setTab("add")} onGoDemo={() => setTab("demo")} />
          ))}
        {tab === "add" && (
          <AddResults
            onSave={(rows) => {
              setResults((prev) => [...prev, ...rows]);
              setTab("home");
            }}
          />
        )}
        {tab === "visit" && <VisitPrep results={results} />}
        {tab === "ask" && <Ask results={results} />}
        {tab === "demo" && (
          <Demo
            name={name}
            onSaveName={(n) => {
              saveName(n);
              setName(n.trim());
              setNotice(n.trim() ? `Name saved: ${n.trim()}.` : "Name cleared.");
            }}
            onLoad={() => {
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
            }}
            onClear={() => {
              setResults([]);
              setNotice("All data cleared.");
            }}
          />
        )}
      </main>

      <nav className="bottom-nav" aria-label="Main">
        <NavButton label="Home" active={tab === "home"} onClick={() => { go("home"); setOpenMarker(null); }} />
        <NavButton label="Add results" active={tab === "add"} onClick={() => go("add")} />
        <NavButton label="Visit prep" active={tab === "visit"} onClick={() => go("visit")} />
        <NavButton label="Ask" active={tab === "ask"} onClick={() => go("ask")} />
        <NavButton label="Demo data" active={tab === "demo"} onClick={() => go("demo")} />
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

function Home({
  results,
  name,
  onOpen,
  onGoAdd,
  onGoDemo,
}: {
  results: Result[];
  name: string;
  onOpen: (name: string) => void;
  onGoAdd: () => void;
  onGoDemo: () => void;
}) {
  if (results.length === 0) {
    return (
      <section>
        <h1>Your health numbers</h1>
        <div className="card">
          <p>No results yet.</p>
          <div className="row">
            <button className="btn" onClick={onGoDemo}>Load sample data</button>
            <button className="btn secondary" onClick={onGoAdd}>Add results</button>
          </div>
        </div>
      </section>
    );
  }

  const flags = radarFlags(results);

  return (
    <section>
      <p className="greeting">{greeting()}{name ? `, ${name}` : ""}</p>
      <h1>Your health numbers</h1>
      <p className="muted">{name ? `${name}'s` : "Your"} results from {new Set(results.map((r) => r.clinicName)).size} clinics</p>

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

      {MARKERS.map((m) => {
        const last = latest(results, m.name);
        if (!last) return null;
        const s = statusOf(last.value, m.referenceLow, m.referenceHigh);
        const arrow = trendArrow(historyFor(results, m.name));
        return (
          <button key={m.name} className="marker-row" onClick={() => onOpen(m.name)}>
            <span>
              <strong>{m.name}</strong>
              <small>{last.reportDate}</small>
            </span>
            <span className="right">
              <strong>
                {last.value} {m.unit} {arrow === "up" ? "↗" : arrow === "down" ? "↘" : "→"}
              </strong>
              <span className={`badge ${badgeClass(s)}`}>{s}</span>
            </span>
          </button>
        );
      })}

      <p className="note">Placeholder optimal ranges. Verify against your lab's report and a clinical source before real use.</p>
    </section>
  );
}

function badgeClass(s: string) {
  return s === "In range" ? "ok" : s === "Near edge" ? "watch" : "out";
}

function MarkerDetail({ name, results, onBack }: { name: string; results: Result[]; onBack: () => void }) {
  const m = findMarker(name);
  const history = historyFor(results, name);
  const last = latest(results, name);
  const questions = useMemo(() => (m ? doctorQuestions(results, m) : []), [results, m]);

  if (!m || !last) {
    return (
      <section>
        <button className="link" onClick={onBack}>← Back</button>
        <p>No results for {name}.</p>
      </section>
    );
  }

  const s = statusOf(last.value, m.referenceLow, m.referenceHigh);

  return (
    <section>
      <button className="link" onClick={onBack}>← Back</button>
      <h1>{m.name}</h1>
      <p className="muted">Latest: {last.value} {m.unit} on {last.reportDate}</p>

      <div className="card">
        <div className="row">
          <span className={`badge ${badgeClass(s)}`}>{s}</span>
          <span className="badge neutral">{optimalLabel(last.value, m)}</span>
        </div>
        <Chart history={history} low={m.referenceLow} high={m.referenceHigh} optLow={m.optimalLow} optHigh={m.optimalHigh} unit={m.unit} />
      </div>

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

      <div className="card">
        <h2>History</h2>
        <table>
          <thead>
            <tr><th>Date</th><th>Value</th><th>Clinic</th></tr>
          </thead>
          <tbody>
            {history.map((h) => (
              <tr key={h.reportDate + h.clinicName}>
                <td>{h.reportDate}</td>
                <td>{h.value} {m.unit}</td>
                <td>{h.clinicName}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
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
  low: number;
  high: number;
  optLow: number;
  optHigh: number;
  unit: string;
}) {
  const W = 340;
  const H = 180;
  const P = 24;
  const values = history.map((h) => h.value);
  const yMin = Math.min(low, ...values, optLow) * 0.95;
  const yMax = Math.max(high, ...values, optHigh) * 1.05;
  const x = (i: number) => P + (i * (W - 2 * P)) / Math.max(1, history.length - 1);
  const y = (v: number) => H - P - ((v - yMin) / (yMax - yMin)) * (H - 2 * P);
  const points = history.map((h, i) => `${x(i)},${y(h.value)}`).join(" ");

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`Trend chart in ${unit}`}>
      <rect x={P} y={y(high)} width={W - 2 * P} height={Math.max(0, y(low) - y(high))} className="ref-band" />
      <rect x={P} y={y(optHigh)} width={W - 2 * P} height={Math.max(0, y(optLow) - y(optHigh))} className="opt-band" />
      <polyline points={points} className="line" fill="none" />
      {history.map((h, i) => (
        <circle key={h.reportDate + h.clinicName} cx={x(i)} cy={y(h.value)} r={3.5} className="dot" />
      ))}
      <text x={P} y={H - 4} className="axis">{history[0]?.reportDate.slice(0, 4)}</text>
      <text x={W - P} y={H - 4} textAnchor="end" className="axis">{history[history.length - 1]?.reportDate.slice(0, 4)}</text>
    </svg>
  );
}

function AddResults({ onSave }: { onSave: (rows: Result[]) => void }) {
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
      <div className="card">
        <label>Report date
          <input type="date" value={reportDate} onChange={(e) => setReportDate(e.target.value)} />
        </label>
        <label>Clinic or lab
          <input value={clinicName} onChange={(e) => setClinicName(e.target.value)} placeholder="e.g. Clinic A" />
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

function VisitPrep({ results }: { results: Result[] }) {
  const items = visitPrepItems(results);
  const text = items
    .map((i) => `${i.marker.name}:\n${i.questions.map((q) => `- ${q}`).join("\n")}`)
    .join("\n\n");
  const [copied, setCopied] = useState(false);

  if (results.length === 0) return <section><h1>Visit prep</h1><p>No results yet.</p></section>;

  return (
    <section>
      <h1>Visit prep</h1>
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
        <div className="row">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && send()}
            placeholder="Ask a question"
          />
          <button className="btn" onClick={send}>Send</button>
        </div>
      </div>
      <p className="disclaimer">{DISCLAIMER}</p>
    </section>
  );
}

function Demo({
  name,
  onSaveName,
  onLoad,
  onClear,
}: {
  name: string;
  onSaveName: (n: string) => void;
  onLoad: () => void;
  onClear: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [draft, setDraft] = useState(name);
  return (
    <section>
      <h1>Demo data</h1>
      <div className="card">
        <label>Name shown on Home
          <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="e.g. Robert" />
        </label>
        <button className="btn secondary" onClick={() => onSaveName(draft)}>Save name</button>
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
    </section>
  );
}
