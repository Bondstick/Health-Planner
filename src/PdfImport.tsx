import { useEffect, useRef, useState } from "react";
import { aiFetch } from "./lib/aiFetch";
import { ImportReview } from "./ImportReview";
import { readPdfFile } from "./lib/pdfBrowser";
import { parseResultTrends } from "./lib/resultTrends";
import { parseLabcorp, parseLabcorpTrends } from "./lib/labcorp";
import { scrubText } from "./lib/scrub";
import { toImportRows, type ImportRow, type RawRow } from "./lib/importRows";
import type { Result } from "./lib/types";

const MAX_PDF_TEXT = 20000; // keep in step with api/report.js

type State =
  | { step: "idle" }
  | { step: "reading"; what: string }
  | { step: "review"; rows: ImportRow[]; clinic: string; note?: string }
  | { step: "unknown"; text: string; fileName: string }
  | { step: "error"; message: string };

// Upload a lab report PDF. Known layouts are read on this device; anything else
// can be sent to the AI, but only after the person agrees.
export function PdfImport({
  existing,
  onSave,
  onShowResults,
  personName,
  autoPick = false,
}: {
  onShowResults: () => void;
  autoPick?: boolean; // open the file picker right away (from Home's "Import a PDF")
  existing: Result[];
  onSave: (rows: Result[]) => void;
  personName: string; // taken out of any text sent to the AI
}) {
  const [state, setState] = useState<State>({ step: "idle" });
  const cardRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!autoPick) return;
    cardRef.current?.scrollIntoView?.({ block: "start" });
    // Still inside the tap on Home, so the browser allows opening the picker.
    // If it refuses, the card is in view with its Choose PDF button.
    try {
      inputRef.current?.click();
    } catch {
      // ignore
    }
  }, [autoPick]);

  async function pick(file: File | undefined) {
    if (!file) return;
    setState({ step: "reading", what: "Reading the PDF on this device…" });
    try {
      const content = await readPdfFile(file);
      const trends = parseResultTrends(content.pages);
      // Known layouts, in order: the clinic's "Result Trends", Labcorp's "Patient Report", MyLabcorp "Trends".
      const parsed = [trends, parseLabcorp(content.pages), parseLabcorpTrends(content.pages)].find(
        (p) => p.recognized && p.rows.length > 0,
      ) ?? trends;
      if (parsed.recognized && parsed.rows.length > 0) {
        const note = parsed.unreadable.length
          ? `Not added (no number): ${parsed.unreadable.slice(0, 5).join("; ")}${parsed.unreadable.length > 5 ? "…" : ""}`
          : undefined;
        setState({ step: "review", rows: toImportRows(parsed.rows, existing, "device"), clinic: "", note });
      } else if (content.text.trim().length < 20) {
        setState({ step: "error", message: "This PDF has no readable text. It may be a scanned image, which the app can't read yet." });
      } else {
        setState({ step: "unknown", text: scrubText(content.text, personName), fileName: file.name });
      }
    } catch (e) {
      setState({ step: "error", message: `Could not open this PDF (${(e as Error).message}).` });
    }
  }

  async function sendToAi(text: string) {
    setState({ step: "reading", what: "Reading the report with AI…" });
    try {
      const res = await aiFetch("/api/report", { text: text.slice(0, MAX_PDF_TEXT), answers: [], mode: "pdf" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not read the report");
      const raw: RawRow[] = (data.rows ?? []).map((r: RawRow & { reportDate: string | null }) => ({
        ...r,
        reportDate: r.reportDate ?? data.reportDate ?? "",
      }));
      if (raw.length === 0) throw new Error("no results were found");
      const skipped: string[] = data.skipped ?? [];
      const notes = [
        "Read by AI: check every value against the PDF.",
        text.length > MAX_PDF_TEXT ? "The PDF was long, so only its first part was read." : "",
        skipped.length ? `Not added (no number): ${skipped.slice(0, 5).join(", ")}.` : "",
      ];
      setState({ step: "review", rows: toImportRows(raw, existing, "ai"), clinic: data.clinicName ?? "", note: notes.filter(Boolean).join(" ") });
    } catch (e) {
      setState({ step: "error", message: `Could not read the report right now (${(e as Error).message}).` });
    }
  }

  return (
    <div className="card report-card" ref={cardRef}>
      <h2>Import a lab report PDF</h2>
      {(state.step === "idle" || state.step === "error") && (
        <>
          <p className="muted">Pick a PDF from your clinic's patient portal. "Result Trends" reports are read on this device, and nothing is sent anywhere.</p>
          <label className="btn file-btn">
            Choose PDF
            <input ref={inputRef} type="file" accept="application/pdf,.pdf" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
          </label>
          {state.step === "error" && <p className="muted">{state.message}</p>}
        </>
      )}
      {state.step === "reading" && <p className="muted">{state.what}</p>}
      {state.step === "unknown" && (
        <>
          <p>The app doesn't know the layout of {state.fileName}, so it can't read it on this device.</p>
          <p className="muted">
            It can send the PDF's text to the AI service (Google Gemini) to read instead. Your name, date of birth, age, sex, address,
            phone and any patient or account numbers are taken out first. Check the text below before you send it.
          </p>
          <details className="ai-preview">
            <summary>See exactly what will be sent</summary>
            <pre>{state.text}</pre>
          </details>
          <div className="row">
            <button className="btn" onClick={() => sendToAi(state.text)}>Send text to AI</button>
            <button className="btn secondary" onClick={() => setState({ step: "idle" })}>Cancel</button>
          </div>
        </>
      )}
      {state.step === "review" && (
        <ImportReview
          rows={state.rows}
          setRows={(rows) => setState({ ...state, rows })}
          initialClinic={state.clinic}
          note={state.note}
          onSave={onSave}
          onCancel={() => setState({ step: "idle" })}
          onShowResults={onShowResults}
          againLabel="Import another PDF"
        />
      )}
    </div>
  );
}
