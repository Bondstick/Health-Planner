// Vercel serverless function. Writes a short plain-language five-year story from the app's trend numbers.
// Keeps the Gemini key on the server.
// POST { markers: [{name, unit, latest, date, low, high, status, trend}] }
// Returns { story: string }.

import { requireUser, takeAiCall } from "./_lib/guard.js";

const MAX_TEXT = 800;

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

  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
  const { markers } = body;

  if (!Array.isArray(markers) || markers.length < 1 || markers.length > 12) {
    return res.status(400).json({ error: "Need 1 to 12 markers" });
  }
  const okMarker = (m) =>
    typeof m.name === "string" && m.name.length <= 60 &&
    typeof m.unit === "string" && m.unit.length <= 20 &&
    typeof m.latest === "number" && typeof m.date === "string" &&
    (m.low === null || typeof m.low === "number") && (m.high === null || typeof m.high === "number") &&
    typeof m.status === "string" && typeof m.trend === "string" && m.trend.length <= 400;
  if (!markers.every(okMarker)) {
    return res.status(400).json({ error: "Bad markers" });
  }

  const markerLines = markers.map(
    (m) => `- ${m.name}: latest ${m.latest} ${m.unit} on ${m.date} (reference ${rangeText(m.low, m.high)} ${m.unit}, ${m.status}). ${m.trend}`
  );
  const prompt = [
    "You write a short, plain-language story of how a person's lab markers changed over the last five years.",
    "Rules:",
    "- Use only the numbers, dates and trends given below. Do not invent figures or events.",
    "- Write one paragraph of three to five sentences, no bullets, no headings.",
    "- Mention which markers rose or fell and which are now outside their reference range.",
    "- Do not diagnose, name a condition, interpret what the changes mean for health, or recommend any treatment or medicine.",
    "- End with one sentence saying this is a summary of the numbers, to review with a doctor.",
    "",
    "Lab markers:",
    ...markerLines,
  ].join("\n");

  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  if (!(await takeAiCall(user, res))) return;

  let upstream;
  try {
    upstream = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { ...(/flash/.test(model) ? { thinkingConfig: { thinkingBudget: 0 } } : {}), maxOutputTokens: 500, temperature: 0.3 },
      }),
    });
  } catch {
    return res.status(502).json({ error: "AI request failed" });
  }
  if (!upstream.ok) {
    return res.status(502).json({ error: "AI request failed" });
  }

  const data = await upstream.json();
  const text = (data?.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("").trim();
  if (!text) {
    return res.status(502).json({ error: "No answer from AI" });
  }
  return res.status(200).json({ story: text.slice(0, MAX_TEXT) });
}

// "100–199", "below 200", "above 39" or "not given".
function rangeText(low, high) {
  if (low !== null && high !== null) return `${low}–${high}`;
  if (high !== null) return `below ${high}`;
  if (low !== null) return `above ${low}`;
  return "not given";
}
