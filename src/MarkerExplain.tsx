import { useEffect, useState } from "react";
import { fetchExplanation, readCachedExplanation, type MarkerExplanation } from "./lib/explain";

const NOT_ADVICE = "General info, not medical advice. Talk to your doctor about your results.";

// "Explain with AI": asks once per marker, then shows the saved answer.
export function MarkerExplain({ name, unit, autoStart = false }: { name: string; unit: string; autoStart?: boolean }) {
  const [exp, setExp] = useState<MarkerExplanation | null>(() => readCachedExplanation(name));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function generate() {
    setBusy(true);
    setErr(null);
    try {
      setExp(await fetchExplanation(name, unit));
    } catch (e) {
      setErr(`Could not explain right now (${(e as Error).message}).`);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (autoStart && !exp) generate();
    // Only on first open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!exp) {
    return (
      <div>
        <p className="muted small">A plain-language explanation of what {name} is. Only the marker name is sent to AI, not your results.</p>
        <button className="btn" onClick={generate} disabled={busy}>
          {busy ? "Explaining…" : "Explain with AI"}
        </button>
        {err && <p className="muted small">{err}</p>}
      </div>
    );
  }

  return (
    <div className="explain-body">
      <p><strong>What it measures:</strong> {exp.what}</p>
      {exp.high && <p><strong>If it's high:</strong> {exp.high}</p>}
      {exp.low && <p><strong>If it's low:</strong> {exp.low}</p>}
      {exp.factors.length > 0 && (
        <>
          <p><strong>Things that can affect it:</strong></p>
          <ul>{exp.factors.map((f) => <li key={f}>{f}</li>)}</ul>
        </>
      )}
      <p className="disclaimer">{NOT_ADVICE} Written by AI.</p>
    </div>
  );
}

// Pop-up used from the Key metrics cards.
export function ExplainSheet({ name, unit, onClose }: { name: string; unit: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={`What is ${name}?`} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2>What is {name}?</h2>
          <button className="link" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <MarkerExplain name={name} unit={unit} autoStart />
      </div>
    </div>
  );
}
