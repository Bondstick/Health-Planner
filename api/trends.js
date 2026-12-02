// Vercel serverless function. Keeps the Gemini key on the server.
// POST { marker, unit, low, high, readings: [{date, value}], facts: [string] }
// Returns { actionable: string }.

import { requireUser, takeAiCall } from "./_lib/guard.js";

const MAX_FACT = 400;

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
  const { marker, unit, low, high, readings, facts } = body;

  // Basic checks on what the browser sends.
  if (typeof marker !== "string" || marker.length > 60) {
    return res.status(400).json({ error: "Bad marker" });
  }
  if (!Array.isArray(readings) || readings.length < 2 || readings.length > 20) {
    return res.status(400).json({ error: "Need 2 to 20 readings" });
  }
  if (!readings.every((r) => typeof r.date === "string" && typeof r.value === "number")) {
    return res.status(400).json({ error: "Bad readings" });
  }
  const safeFacts = (Array.isArray(facts) ? facts : [])
    .filter((f) => typeof f === "string")
    .slice(0, 5)
    .map((f) => f.slice(0, MAX_FACT));

  const readingLines = readings.map((r) => `${r.date}: ${r.value} ${unit ?? ""}`).join("\n");
  const prompt = [
    "You write one short 'Actionable' note for a personal lab-trend app.",
    "Rules:",
    "- Use only the numbers and facts given below. Do not invent figures or events.",
    "- Do not diagnose, name a condition, or recommend medicine or dose changes.",
    "- Suggest one general lifestyle idea the person could discuss with their doctor.",
    "- Write at most two plain sentences. No headings, no bullet points.",
    "",
    `Marker: ${marker}`,
    `Lab reference range: ${typeof low === "number" && typeof high === "number" ? `${low}–${high}` : typeof high === "number" ? `below ${high}` : typeof low === "number" ? `above ${low}` : "not given"} ${unit ?? ""}`,
    "Readings (date: value):",
    readingLines,
    "Facts:",
    ...safeFacts.map((f) => `- ${f}`),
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
        generationConfig: { ...(/flash/.test(model) ? { thinkingConfig: { thinkingBudget: 0 } } : {}), maxOutputTokens: 200, temperature: 0.3 },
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
  return res.status(200).json({ actionable: text.slice(0, 400) });
}
