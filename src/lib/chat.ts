import { allMarkers, MARKERS } from "./markers";
import { explain, latest, optimalLabel, radarFlags, resultStatus } from "./analysis";
import type { Marker, Result } from "./types";
import { friendlyDate } from "./dates";

// Rule-based chatbot. It answers only from the user's own stored results.
// No AI service or API key is used.

// Words a person might type for each marker.
const ALIASES: Record<string, string[]> = {
  HbA1c: ["hba1c", "a1c", "hemoglobin a1c"],
  "LDL cholesterol": ["ldl", "ldl cholesterol", "cholesterol"],
  ALT: ["alt"],
  "Vitamin D": ["vitamin d", "vit d", "vitd"],
};

// Whole-word match, so "alt" doesn't match "alternative".
function mentions(q: string, term: string): boolean {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z])${escaped}([^a-z]|$)`).test(q);
}

// Built-in markers first, then the longest name, so "LDL/HDL Ratio" wins over "HDL".
function findMarkerInQuestion(q: string, results: Result[]): Marker | undefined {
  const builtIn = new Set(MARKERS.map((m) => m.name));
  const candidates = allMarkers(results).sort(
    (a, b) => Number(builtIn.has(b.name)) - Number(builtIn.has(a.name)) || b.name.length - a.name.length,
  );
  return candidates.find((m) =>
    [m.name.toLowerCase(), ...(ALIASES[m.name] ?? [])].some((term) => mentions(q, term)),
  );
}

export function answer(question: string, results: Result[]): string {
  const q = question.toLowerCase();

  if (results.length === 0) {
    return "There are no results yet. Load the sample data or add a report, then ask again.";
  }

  // Watch list
  if (/watch|radar|worry|flag/.test(q)) {
    const flags = radarFlags(results);
    if (flags.length === 0) return "Nothing is on your watch list right now.";
    return flags.map((f) => f.reason).join("\n");
  }

  // A named marker
  const named = findMarkerInQuestion(q, results);
  if (named) {
    const last = latest(results, named.name);
    if (!last) return `I don't have any ${named.name} results yet.`;

    // Optimal question: answer both badges, in the same words the screen uses.
    if (/optimal|ideal|good|healthy|normal|range/.test(q)) {
      const s = resultStatus(last);
      const opt = optimalLabel(last.value, named);
      return `${named.name}: ${last.value} ${last.unit} (${friendlyDate(last.reportDate)})\nLab range: ${s}` +
        (opt ? `\nOptimal (placeholder): ${opt.replace(" optimal range", "")}` : "");
    }

    // Meaning question
    if (/mean|what is|what's|explain|define|tell me about/.test(q)) {
      return explain(results, named);
    }

    // Default: latest value and status
    const s = resultStatus(last);
    return `Your latest ${named.name} is ${last.value} ${last.unit} on ${friendlyDate(last.reportDate)} (${s.toLowerCase()}).`;
  }

  // Latest of everything
  if (/latest|last|recent|current|all/.test(q)) {
    return allMarkers(results).map((m) => {
      const last = latest(results, m.name);
      if (!last) return null;
      return `${m.name}: ${last.value} ${last.unit} (${friendlyDate(last.reportDate)})`;
    })
      .filter(Boolean)
      .join("\n");
  }

  // Doctor visit
  if (/doctor|visit|ask|question/.test(q)) {
    return "Open the Visit prep tab. It lists the markers to discuss and three questions for each.";
  }

  // Help
  return `I can tell you your latest result for a marker (for example "latest LDL"), whether a result is optimal (for example "is my ALT optimal?"), what a marker means, what's on your watch list, or what to ask at your visit. Markers in your results: ${allMarkers(results).map((m) => m.name).join(", ")}.`;
}

export const DISCLAIMER =
  "This is general information from your own results, not medical advice. Ask your doctor about your results.";
