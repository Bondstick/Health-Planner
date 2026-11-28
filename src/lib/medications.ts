// Medication list for the demo, read from src/data/medications_sample.csv.
// All entries are fictional placeholders. Reference only: not medical advice.
import medicationsCsv from "../data/medications_sample.csv?raw";

export type Medication = {
  name: string;
  dose: string;
  startDate: string;
  prescriber: string;
};

// Columns: name,dose,start_date,prescriber. Wrap a value in double quotes if it contains a comma.
export function parseMedications(csv: string): Medication[] {
  const [header, ...lines] = csv.trim().split(/\r?\n/);
  const cols = header.split(",").map((c) => c.trim());
  const idx = (k: string) => cols.indexOf(k);
  return lines
    .filter((l) => l.trim() !== "")
    .map((l) => {
      const f = l.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((v) => v.trim().replace(/^"|"$/g, ""));
      return { name: f[idx("name")], dose: f[idx("dose")], startDate: f[idx("start_date")], prescriber: f[idx("prescriber")] };
    });
}

export const SAMPLE_MEDICATIONS: Medication[] = parseMedications(medicationsCsv);
