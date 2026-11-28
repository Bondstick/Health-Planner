// Medication list for the demo. All entries are fictional placeholders.
// Reference only: it is not medical advice and should be checked with a pharmacist or doctor.
export type Medication = {
  name: string;
  dose: string;
  startDate: string;
  prescriber: string;
};

export const SAMPLE_MEDICATIONS: Medication[] = [
  { name: "Sample medication A", dose: "500 mg, once a day", startDate: "2022-05-15", prescriber: "Clinic A (sample)" },
  { name: "Sample supplement B", dose: "1000 IU, once a day", startDate: "2024-11-15", prescriber: "Self-reported (sample)" },
];
