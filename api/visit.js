// Vercel serverless function. Writes a visit summary from the app's data.
// Keeps the Gemini key on the server.
// POST { markers: [{name, unit, latest, date, low, high, status, trend}], medications: [{name, dose, startDate}], lifestyle: [string], vitals?: [string], questions: [string] }
// Returns { summary: string }.

import { requireUser, takeAiCall } from "./_lib/guard.js";

const MAX_TEXT = 1200;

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
  const { markers, medications, lifestyle, vitals, questions } = body;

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
  const safeMeds = (Array.isArray(medications) ? medications : [])
    .filter((d) => d && typeof d.name === "string" && typeof d.dose === "string" && typeof d.startDate === "string")
    .slice(0, 10)
    .map((d) => [d.name.slice(0, 60), d.dose.slice(0, 60), d.startDate ? `started ${d.startDate.slice(0, 10)}` : ""].filter(Boolean).join(", "));
  // Current habits as short lines, e.g. "Exercise: 150 min a week".
  const safeLifestyle = (Array.isArray(lifestyle) ? lifestyle : [])
    .filter((l) => typeof l === "string")
    .slice(0, 5)
    .map((l) => l.slice(0, 320));
  // 30-day vital averages as short lines, e.g. "Blood pressure: average 131/83 mmHg ...".
  const safeVitals = (Array.isArray(vitals) ? vitals : [])
    .filter((l) => typeof l === "string")
    .slice(0, 5)
    .map((l) => l.slice(0, 320));
  const safeQuestions = (Array.isArray(questions) ? questions : [])
    .filter((q) => typeof q === "string")
    .slice(0, 20)
    .map((q) => q.slice(0, 300));

  const markerLines = markers.map(
    (m) => `- ${m.name}: latest ${m.latest} ${m.unit} on ${m.date} (reference ${rangeText(m.low, m.high)} ${m.unit}, ${m.status}). ${m.trend}`
  );
  const prompt = [
    "You write a short visit summary for a patient to bring to an appointment.",
    "Rules:",
    "- Use only the numbers, dates, medications, current habits, vitals and questions given below. Do not invent figures or events.",
    "- Do not diagnose, name a condition, recommend or change a medicine or dose, or say a medicine caused a result.",
    "- Write in plain language. Use exactly three labelled lines, each one or two sentences, with no bullets:",
    "  What changed: ...",
    "  Ask your doctor: ...",
    "  Bring: ...",
    "- End with: Check every point with your doctor or pharmacist.",
    "",
    "Lab markers:",
    ...markerLines,
    "Medications:",
    ...(safeMeds.length ? safeMeds.map((x) => `- ${x}`) : ["- None listed"]),
    "Current habits (as reported by the patient):",
    ...(safeLifestyle.length ? safeLifestyle.map((l) => `- ${l}`) : ["- None listed"]),
    "Vitals from home (last 30 days):",
    ...(safeVitals.length ? safeVitals.map((l) => `- ${l}`) : ["- None listed"]),
    "Questions the app prepared:",
    ...(safeQuestions.length ? safeQuestions.map((q) => `- ${q}`) : ["- None"]),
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
        generationConfig: { ...(/flash/.test(model) ? { thinkingConfig: { thinkingBudget: 0 } } : {}), maxOutputTokens: 600, temperature: 0.3 },
      }),
    });
  } catch {
    return res.status(502).json({ error: "AI request failed" });
  }

  if (!upstream.ok) {
    return res.status(502).json({ error: "AI request failed" });
  }

  const data = await upstream.json();
  const text = (data?.candidates?.[0]?.content?.parts ?? [])
    .map((p) => p.text ?? "")
    .join("")
    .trim();

  if (!text) {
    return res.status(502).json({ error: "No answer from AI" });
  }
  return res.status(200).json({ summary: text.slice(0, MAX_TEXT) });
}

// "100–199", "below 200", "above 39" or "not given".
function rangeText(low, high) {
  if (low !== null && high !== null) return `${low}–${high}`;
  if (high !== null) return `below ${high}`;
  if (low !== null) return `above ${low}`;
  return "not given";
}
