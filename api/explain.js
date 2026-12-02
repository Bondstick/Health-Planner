// Vercel serverless function. Keeps the Gemini key on the server.
// POST { marker, unit } -> { explanation: { what, high, low, factors } }
// Only the marker name and unit are sent: no values, names or dates.

import { requireUser, takeAiCall } from "./_lib/guard.js";

// Marker names come from lab reports; keep only what a name can sensibly hold.
export function cleanMarkerName(name) {
  if (typeof name !== "string") return null;
  const s = name.replace(/\s+/g, " ").trim();
  if (!s || s.length > 60) return null;
  if (!/^[\p{L}\p{N} .,()\/%+\-'#:]+$/u.test(s)) return null;
  return s;
}

export function cleanUnit(unit) {
  if (typeof unit !== "string") return "";
  const s = unit.replace(/\s+/g, " ").trim();
  return s.length <= 20 && /^[\p{L}\p{N} .\/%^*()µμ\-]*$/u.test(s) ? s : "";
}

export function buildExplainPrompt(name, unit) {
  return [
    "You explain blood and lab test markers in plain language for a personal lab-results app.",
    "The reader is an adult with no medical training.",
    "Rules:",
    "- Explain the marker in general. You are not given and must not guess anyone's result.",
    "- Do not diagnose, tell the reader they have a condition, or recommend medicine or doses.",
    "- Use short, plain sentences. Explain any medical word you must use.",
    "- If you do not recognise the marker, say so in \"what\" and leave the other fields empty.",
    "Reply as JSON with these fields:",
    '- "what": one or two sentences on what it measures and why it is tested.',
    '- "high": one or two sentences on what a high result can mean, naming a few common possibilities.',
    '- "low": one or two sentences on what a low result can mean. Say if low is rarely a concern.',
    '- "factors": two to four short phrases for everyday things that can affect it (for example food, exercise, alcohol, medicines, hydration).',
    "",
    `Marker: ${name}${unit ? ` (unit: ${unit})` : ""}`,
  ].join("\n");
}

const MAX_TEXT = 400;
const clip = (v) => (typeof v === "string" ? v.trim().slice(0, MAX_TEXT) : "");

// Keeps only the expected fields from the model's JSON (possibly wrapped in a code fence).
export function parseExplanation(raw) {
  let obj = raw;
  if (typeof raw === "string") {
    const text = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/, "").trim();
    try {
      obj = JSON.parse(text);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== "object") return null;
  const what = clip(obj.what);
  if (!what) return null;
  const factors = (Array.isArray(obj.factors) ? obj.factors : [])
    .map(clip)
    .filter(Boolean)
    .slice(0, 5)
    .map((f) => f.slice(0, 120));
  return { what, high: clip(obj.high), low: clip(obj.low), factors };
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Use POST" });
  }

  const user = await requireUser(req, res);
  if (!user) return;

  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    return res.status(500).json({ error: "AI is not configured" });
  }

  let body;
  try {
    body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
  } catch {
    return res.status(400).json({ error: "Bad request" });
  }
  const marker = cleanMarkerName(body.marker);
  if (!marker) {
    return res.status(400).json({ error: "Bad marker" });
  }
  const unit = cleanUnit(body.unit);

  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  if (!(await takeAiCall(user, res))) return;

  let upstream;
  try {
    upstream = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ parts: [{ text: buildExplainPrompt(marker, unit) }] }],
        generationConfig: { ...(/flash/.test(model) ? { thinkingConfig: { thinkingBudget: 0 } } : {}), maxOutputTokens: 1024, temperature: 0.2, responseMimeType: "application/json" },
      }),
    });
  } catch {
    return res.status(502).json({ error: "AI request failed" });
  }
  if (!upstream.ok) {
    return res.status(502).json({ error: "AI request failed" });
  }

  const data = await upstream.json();
  const text = (data?.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("");
  const explanation = parseExplanation(text);
  if (!explanation) {
    return res.status(502).json({ error: "No answer from AI" });
  }
  return res.status(200).json({ explanation });
}
