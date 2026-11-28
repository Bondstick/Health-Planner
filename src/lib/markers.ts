import type { Marker } from "./types";

// PLACEHOLDER optimal ranges. Verify against your lab's report and a clinical source before real use.
export const MARKERS: Marker[] = [
  {
    name: "HbA1c",
    unit: "%",
    referenceLow: 4.0,
    referenceHigh: 5.6,
    optimalLow: 4.8,
    optimalHigh: 5.4,
    plainNote: "A three-month average of blood sugar.",
  },
  {
    name: "LDL cholesterol",
    unit: "mg/dL",
    referenceLow: 0,
    referenceHigh: 130,
    optimalLow: 0,
    optimalHigh: 100,
    plainNote: "Often called 'bad' cholesterol. Lower usually means less plaque build-up.",
  },
  {
    name: "ALT",
    unit: "U/L",
    referenceLow: 7,
    referenceHigh: 56,
    optimalLow: 7,
    optimalHigh: 30,
    plainNote: "A liver enzyme. Changes can have many causes.",
  },
  {
    name: "Vitamin D",
    unit: "ng/mL",
    referenceLow: 30,
    referenceHigh: 100,
    optimalLow: 40,
    optimalHigh: 60,
    plainNote: "A vitamin your body makes from sunlight and gets from food.",
  },
];

export function findMarker(name: string): Marker | undefined {
  return MARKERS.find((m) => m.name === name);
}
