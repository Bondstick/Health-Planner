import { useState } from "react";
import { fetchExplanation, readCachedExplanation, type MarkerExplanation } from "./lib/explain";

const NOT_ADVICE = "General info, not medical advice. Talk to your doctor about your results. Written by AI.";

// "AI Information": asks once per marker, then shows the saved answer.
// Only the marker name and unit are sent, never the person's results.
export function MarkerExplain({ name, unit }: { name: string; unit: string }) {
  const [exp, setExp] = useState<MarkerExplanation | null>(() => readCachedExplanation(name));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function generate() {
    setBusy(true);
    setErr(null);
    try {
      setExp(await fetchExplanation(name, unit));
    } catch (e) {
      setErr(`Could not generate right now (${(e as Error).message}).`);
    } finally {
      setBusy(false);
    }
  }

  if (!exp) {
    return (
      <p className="explain-empty">
        <span className="muted">What {name} measures and what high or low can mean. </span>
        <button className="link" onClick={generate} disabled={busy}>
          {busy ? "Explaining…" : `Explain ${name}`}
        </button>
        {err && <span className="muted"> {err}</span>}
      </p>
    );
  }

  return (
    <ul>
      <li><strong>What it measures:</strong> {exp.what}</li>
      {exp.high && <li><strong>If it's high:</strong> {exp.high}</li>}
      {exp.low && <li><strong>If it's low:</strong> {exp.low}</li>}
      {exp.factors.length > 0 && <li><strong>Things that can affect it:</strong> {exp.factors.join("; ")}.</li>}
      <li className="muted small explain-note">{NOT_ADVICE}</li>
    </ul>
  );
}
