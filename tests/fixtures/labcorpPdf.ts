// A made-up Labcorp-style "Patient Report" in the same layout as the real one:
// header with patient details, a results table with current and previous
// results, a status note under the test, and a previous-range footnote.
import { PDFDocument, StandardFonts } from "pdf-lib";

export async function makeLabcorpPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  const t = (s: string, x: number, y: number, size = 8) => page.drawText(s, { x, y, size, font });

  t("Doe, Jane", 18, 762); t("DOB:", 186, 762); t("02/14/1985", 205, 762); t("Patient Report", 313, 762);
  t("Patient ID:", 18, 748); t("90001234", 54, 748); t("Age:", 186, 748); t("41", 202, 748);
  t("Account Number:", 313, 748); t("55500011", 373, 748);
  t("Date Collected:", 21, 712); t("03/05/2026", 80, 712);
  t("Vitamin D, 25-Hydroxy", 18, 632, 10);
  t("Test", 36, 614); t("Current Result and Flag", 191, 614); t("Previous Result and Date", 325, 614);
  t("Units", 463, 614); t("Reference Interval", 521, 614);
  t("Vitamin D, 25-Hydroxy", 36, 599); t("01", 127, 602, 5);
  t("17.4", 194, 599); t("Low", 262, 599); t("23.4*", 327, 599); t("01/31/2025", 385, 599);
  t("ng/mL", 460, 599); t("30-80", 542, 599);
  t("Ferritin", 36, 584); t("120", 194, 584); t("98", 327, 584); t("06/10/2025", 385, 584);
  t("ng/mL", 460, 584); t("30-400", 542, 584);
  t("Vitamin", 163, 567); t("D", 201, 567); t("Status:", 211, 567);
  t("Deficiency", 249, 557); t("<20", 321, 557); t("ng/mL", 360, 557);
  t("* Previous Reference Interval: (Vitamin D, 25-Hydroxy: 30-100 ng/mL)", 18, 510);
  t("Disclaimer", 18, 487);
  t("Patient Details", 18, 344); t("Doe, Jane", 18, 333); t("12 MAPLE GROVE LN, SPRINGFIELD, IL,", 18, 321); t("62701", 18, 311);
  t("Phone:", 18, 284); t("555-201-7788", 46, 284);
  t("Date of Birth:", 18, 273); t("02/14/1985", 69, 273);
  t("Alternate Control Number:", 402, 310); t("777123456XY0001", 402, 299);
  return doc.save();
}
