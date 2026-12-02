// Vercel serverless function. "Coach me": a short fitness and lifestyle brief from
// the user's latest lab results and current habits. Keeps the Gemini key on the server.
// POST { markers: [{name, unit, latest, date, low, high, status, trend}], lifestyle: [string], vitals?: [string] }
// Returns { brief: { well: [{tag, text}], watch: [{tag, text}], tips: [string] } }.
// Only marker values, dates, ranges, habit lines and 30-day vital averages are sent, never names or birth dates.

import { requireUser, takeAiCall } from "./_lib/guard.js";

const STATUSES = ["In range", "Near edge", "Out of range"];

export function cleanMarkers(markers) {
  if (!Array.isArray(markers) || markers.length < 1 || markers.length > 12) return null;
  const ok = (m) =>
    m && typeof m === "object" &&
    typeof m.name === "string" && m.name.length > 0 && m.name.length <= 60 &&
    typeof m.unit === "string" && m.unit.length <= 20 &&
    typeof m.latest === "number" && Number.isFinite(m.latest) &&
    typeof m.date === "string" && m.date.length <= 10 &&
    (m.low === null || typeof m.low === "number") && (m.high === null || typeof m.high === "number") &&
    STATUSES.includes(m.status) &&
    (m.trend === null || (typeof m.trend === "string" && m.trend.length <= 400));
  if (!markers.every(ok)) return null;
  return markers.map((m) => ({ name: m.name, unit: m.unit, latest: m.latest, date: m.date, low: m.low, high: m.high, status: m.status, trend: m.trend }));
}

export function cleanLifestyle(lines) {
  return (Array.isArray(lines) ? lines : [])
    .filter((l) => typeof l === "string" && l.trim())
    .slice(0, 5)
    .map((l) => l.trim().slice(0, 320));
}

// "100–199", "below 200", "above 39" or "not given".
function rangeText(low, high) {
  if (low !== null && high !== null) return `${low}–${high}`;
  if (high !== null) return `below ${high}`;
  if (low !== null) return `above ${low}`;
  return "not given";
}

export function buildCoachPrompt(markers, lifestyle, vitals = []) {
  return [
    "You are a friendly, encouraging fitness and lifestyle coach inside a personal lab-results app.",
    "You read the person's latest lab results, the habits they reported and their recent vitals (home blood pressure, weight, BMI, resting heart rate), and write a brief they can read in 30 seconds.",
    "Rules:",
    "- Use only the numbers, dates and habits given below. Never invent a figure, habit or event.",
    "- Do not diagnose or name a condition. Do not recommend, start, stop or change any medicine, supplement or dose.",
    "  If a medicine or supplement question comes up, say to ask their doctor.",
    "- Tips are everyday habits only: movement, food, sleep, alcohol, stress, smoking. Make each one small and specific to try this week.",
    "- Plain, warm language for an adult with no medical training. Each text is one sentence of at most 20 words.",
    "- If no habits are listed, do not guess them; base everything on the lab results.",
    "- Vitals are 30-day home averages. They may appear under well or watch (tag e.g. \"BP 131/83\" or \"Weight -3.6 lb\"). Home blood pressure at or above 130/80 is worth watching.",
    "Reply as JSON with these fields:",
    '- "well": 1 or 2 items going well, each { "tag": short label with the number, e.g. "eGFR 92", "text": one sentence }.',
    '- "watch": 0 to 3 results to watch, most important first, each { "tag": e.g. "LDL 161", "text": one sentence on what changed }.',
    '- "tips": 2 or 3 short habit tips, most helpful first, as strings.',
    "",
    "Lab results (latest of each):",
    ...markers.map(
      (m) => `- ${m.name}: ${m.latest} ${m.unit} on ${m.date} (normal ${rangeText(m.low, m.high)} ${m.unit}, ${m.status}).${m.trend ? ` ${m.trend}` : ""}`,
    ),
    "Current habits (as reported):",
    ...(lifestyle.length ? lifestyle.map((l) => `- ${l}`) : ["- None listed"]),
    "Vitals (last 30 days):",
    ...(vitals.length ? vitals.map((l) => `- ${l}`) : ["- None listed"]),
  ].join("\n");
}

const TEXT_MAX = 160;
const TAG_MAX = 18;
const clip = (v, n) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");

function items(list, max) {
  return (Array.isArray(list) ? list : [])
    .map((x) => (x && typeof x === "object" ? { tag: clip(x.tag, TAG_MAX), text: clip(x.text, TEXT_MAX) } : null))
    .filter((x) => x && x.text)
    .slice(0, max);
}

// Keeps only the expected fields from the model's JSON (possibly wrapped in a code fence).
export function parseBrief(raw) {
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
  const well = items(obj.well, 2);
  const watch = items(obj.watch, 3);
  const tips = (Array.isArray(obj.tips) ? obj.tips : []).map((t) => clip(t, TEXT_MAX)).filter(Boolean).slice(0, 3);
  if (!tips.length && !well.length && !watch.length) return null;
  return { well, watch, tips };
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
  const markers = cleanMarkers(body.markers);
  if (!markers) {
    return res.status(400).json({ error: "Need 1 to 12 valid markers" });
  }
  const lifestyle = cleanLifestyle(body.lifestyle);
  const vitals = cleanLifestyle(body.vitals);

  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  if (!(await takeAiCall(user, res))) return;

  let upstream;
  try {
    upstream = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ parts: [{ text: buildCoachPrompt(markers, lifestyle, vitals) }] }],
        generationConfig: { ...(/flash/.test(model) ? { thinkingConfig: { thinkingBudget: 0 } } : {}), maxOutputTokens: 2048, temperature: 0.4, responseMimeType: "application/json" },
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
  const brief = parseBrief(text);
  if (!brief) {
    return res.status(502).json({ error: "No answer from AI" });
  }
  return res.status(200).json({ brief });
}
