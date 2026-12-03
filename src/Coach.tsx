// "Coach me": a floating button on Home that opens a short AI brief on the latest
// results and habits, with an optional read-aloud using the browser's own voice.

import { useEffect, useMemo, useRef, useState } from "react";
import type { Result } from "./lib/types";
import { markerSummaries } from "./lib/analysis";
import { habitLines, latestSnapshot, monthYear, type HabitSnapshot } from "./lib/lifestyle";
import {
  coachCacheKey,
  doctorNote,
  fetchBrief,
  outOfRange,
  readCachedBrief,
  spokenLines,
  type CoachBrief,
} from "./lib/coach";
import { friendlyDate } from "./lib/dates";

const SPARK = "M12 0C12.6 6.2 17.8 11.4 24 12C17.8 12.6 12.6 17.8 12 24C11.4 17.8 6.2 12.6 0 12C6.2 11.4 11.4 6.2 12 0Z";

function Spark({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d={SPARK} />
    </svg>
  );
}

const canSpeak = () => typeof window !== "undefined" && "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;

function shortDay(iso: string): string {
  return friendlyDate(iso);
}

export function CoachButton({
  results,
  habitSnapshots,
  vitals,
  onVisitPrep,
}: {
  results: Result[];
  habitSnapshots: HabitSnapshot[];
  vitals: string[];
  onVisitPrep: () => void;
}) {
  const [open, setOpen] = useState(false);
  // Full "Coach me" at the top of Home; a small round button once you scroll,
  // so it covers as little of the cards as possible.
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const onScroll = () => setCompact(window.scrollY > 120);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  if (results.length === 0) return null;
  return (
    <>
      <div className="coach-fab-dock">
        <button className={compact ? "coach-fab compact" : "coach-fab"} onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label="Coach me">
          <Spark size={18} />
          <span className="coach-fab-label">Coach me</span>
        </button>
      </div>
      {open && (
        <CoachSheet
          results={results}
          habitSnapshots={habitSnapshots}
          vitals={vitals}
          onClose={() => setOpen(false)}
          onVisitPrep={() => {
            setOpen(false);
            onVisitPrep();
          }}
        />
      )}
    </>
  );
}

function CoachSheet({
  results,
  habitSnapshots,
  vitals,
  onClose,
  onVisitPrep,
}: {
  results: Result[];
  habitSnapshots: HabitSnapshot[];
  vitals: string[];
  onClose: () => void;
  onVisitPrep: () => void;
}) {
  const markers = useMemo(() => markerSummaries(results), [results]);
  const habits = latestSnapshot(habitSnapshots);
  const lifestyle = useMemo(() => (habits ? habitLines(habits) : []), [habits]);
  const key = coachCacheKey(markers, lifestyle, vitals);
  const lastLab = results.map((r) => r.reportDate).sort().slice(-1)[0] ?? "";
  const doctor = doctorNote(outOfRange(markers));

  const [brief, setBrief] = useState<CoachBrief | null>(() => readCachedBrief(key));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function generate() {
    stop();
    setBusy(true);
    setErr(null);
    try {
      setBrief(await fetchBrief(markers, lifestyle, key, vitals));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // First open with nothing saved: write a brief straight away (that tap is the opt-in).
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (!brief) void generate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Read aloud, one line at a time so the line being read can be highlighted.
  const lines = useMemo(() => (brief ? spokenLines(brief, doctor) : []), [brief, doctor]);
  const [speaking, setSpeaking] = useState(-1);
  const [rate, setRate] = useState(1);
  const run = useRef(0);

  function stop() {
    run.current++;
    if (canSpeak()) window.speechSynthesis.cancel();
    setSpeaking(-1);
  }

  function speakFrom(i: number, id: number, r: number) {
    if (id !== run.current) return;
    if (i >= lines.length) {
      setSpeaking(-1);
      return;
    }
    setSpeaking(i);
    const u = new SpeechSynthesisUtterance(lines[i]);
    u.rate = r;
    u.onend = () => speakFrom(i + 1, id, r);
    u.onerror = () => {
      if (id === run.current) setSpeaking(-1);
    };
    window.speechSynthesis.speak(u);
  }

  function toggleListen() {
    if (speaking >= 0) return stop();
    window.speechSynthesis.cancel();
    const id = ++run.current;
    speakFrom(0, id, rate);
  }

  function toggleRate() {
    const next = rate === 1 ? 1.25 : 1;
    setRate(next);
    if (speaking >= 0) {
      const from = speaking;
      window.speechSynthesis.cancel();
      const id = ++run.current;
      speakFrom(from, id, next);
    }
  }

  // Stop talking when the sheet closes; Escape closes it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      run.current++;
      if (canSpeak()) window.speechSynthesis.cancel();
    };
  }, [onClose]);

  // Keep the line being read in view.
  const sheetRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (speaking < 0) return;
    sheetRef.current?.querySelector(".coach-line.speaking")?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  }, [speaking]);

  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => closeRef.current?.focus(), []);

  const words = lines.join(" ").split(/\s+/).length;
  const seconds = Math.max(10, Math.round(words / 2.6 / 5) * 5);

  // Line numbers in the order spokenLines() builds them.
  let n = 0;
  const lineNo = () => n++;
  const cls = (i: number) => (speaking === i ? "coach-line speaking" : speaking >= 0 ? "coach-line quiet" : "coach-line");

  return (
    <div className="coach-backdrop" onClick={onClose}>
      <div ref={sheetRef} className="coach-sheet" role="dialog" aria-modal="true" aria-labelledby="coach-title" onClick={(e) => e.stopPropagation()}>
        <div className="coach-grab" aria-hidden="true" />
        <div className="coach-head">
          <span className="coach-badge"><Spark size={12} />AI</span>
          <button ref={closeRef} className="coach-close" onClick={onClose} aria-label="Close">×</button>
        </div>

        {busy || (!brief && !err) ? (
          <div className="coach-thinking" role="status">
            <div className="coach-title-row">
              <span className="coach-ico" aria-hidden="true"><PulseIcon /></span>
              <div>
                <h2 id="coach-title">Reading your numbers…</h2>
                <p className="muted">This takes a few seconds.</p>
              </div>
            </div>
            <ul className="coach-steps">
              <li><i className="ck">✓</i>Latest labs<small>{shortDay(lastLab)}</small></li>
              <li><i className="ck">✓</i>Your current habits<small>{habits ? `${monthYear(habits.date)} update` : "None saved"}</small></li>
              <li><i className="ck">✓</i>Your vitals<small>{vitals.length ? "Last 30 days" : "None saved"}</small></li>
              <li><i className="spin" />Writing your brief</li>
            </ul>
            <div className="coach-skel" style={{ width: "92%" }} />
            <div className="coach-skel" style={{ width: "74%" }} />
            <div className="coach-skel" style={{ width: "84%" }} />
          </div>
        ) : !brief ? (
          <div className="coach-error">
            <h2 id="coach-title">Your coach brief</h2>
            <p className="muted">{err}</p>
            <button className="btn" onClick={generate}>Try again</button>
          </div>
        ) : (
          <>
            <div className="coach-title-row">
              <span className="coach-ico" aria-hidden="true"><PulseIcon /></span>
              <div>
                <h2 id="coach-title">Your coach brief</h2>
                <p className="muted">Today · 30-second read</p>
              </div>
            </div>
            <div className="coach-srcs">
              <span>Labs · {shortDay(lastLab)}</span>
              {habits && <span>Habits · {monthYear(habits.date)}</span>}
              {vitals.length > 0 && <span className="vit">Vitals · 30 days</span>}
            </div>

            {canSpeak() && (
              <div className={speaking >= 0 ? "coach-listen playing" : "coach-listen"}>
                <button className="coach-play" onClick={toggleListen} aria-label={speaking >= 0 ? "Stop reading" : "Read aloud"}>
                  {speaking >= 0 ? (
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><rect x="5" y="4" width="5" height="16" rx="1.5" /><rect x="14" y="4" width="5" height="16" rx="1.5" /></svg>
                  ) : (
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M7 4l13 8-13 8z" /></svg>
                  )}
                </button>
                {speaking >= 0 ? (
                  <span className="coach-wave" aria-hidden="true">{Array.from({ length: 18 }, (_, i) => <i key={i} style={{ animationDelay: `${(i % 6) * 0.12}s` }} />)}</span>
                ) : (
                  <span className="coach-listen-text">Read aloud<small>About {seconds} seconds</small></span>
                )}
                <button className="coach-rate" onClick={toggleRate} aria-label="Reading speed">{rate === 1 ? "1×" : "1.25×"}</button>
              </div>
            )}

            {brief.well.length > 0 && (
              <div className="coach-group well">
                <h3 className={cls(lineNo())}><i />Going well</h3>
                {brief.well.map((x, i) => (
                  <p key={i} className="coach-item">{x.tag && <b className="coach-tag ok">{x.tag}</b>}<span className={cls(lineNo())}>{x.text}</span></p>
                ))}
              </div>
            )}
            {brief.watch.length > 0 && (
              <div className="coach-group watch">
                <h3 className={cls(lineNo())}><i />Watch</h3>
                {brief.watch.map((x, i) => (
                  <p key={i} className="coach-item">{x.tag && <b className="coach-tag out">{x.tag}</b>}<span className={cls(lineNo())}>{x.text}</span></p>
                ))}
              </div>
            )}
            {brief.tips.length > 0 && (
              <div className="coach-group tips">
                <h3 className={cls(lineNo())}><i />Try this week</h3>
                {brief.tips.map((t, i) => (
                  <p key={i} className="coach-item"><b className="coach-num">{i + 1}</b><span className={cls(lineNo())}>{t}</span></p>
                ))}
              </div>
            )}

            {doctor && (
              <div className="coach-doctor">
                <i aria-hidden="true">!</i>
                <div>
                  <span className={cls(lineNo())}>{doctor}</span>
                  <button className="link" onClick={onVisitPrep}>Open your Brief →</button>
                </div>
              </div>
            )}

            <div className="coach-foot">
              <span>Not medical advice. AI-written from your results.</span>
              <button className="link" onClick={generate}>↻ New brief</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function PulseIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 12h4l2.5-6 5 12 2.5-6h4" />
    </svg>
  );
}
