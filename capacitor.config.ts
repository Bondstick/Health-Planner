import type { CapacitorConfig } from "@capacitor/cli";

// The Android app is a thin shell around the live website, so the app always
// matches what's deployed and the /api functions keep working. The shell adds
// one thing the website can't do: read Health Connect on the phone.
// To point a test build somewhere else, set CAP_SERVER_URL when running `cap sync`.
const serverUrl = process.env.CAP_SERVER_URL || "https://health-planner-five.vercel.app";

const config: CapacitorConfig = {
  appId: "com.bondstick.healthplanner",
  appName: "Health Planner",
  webDir: "dist",
  server: {
    url: serverUrl,
    cleartext: false,
  },
  android: {
    allowMixedContent: false,
  },
};

export default config;
