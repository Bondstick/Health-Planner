import React from "react";
import ReactDOM from "react-dom/client";
import Root from "./Root";
import "./styles.css";
import { captureEpicCallback } from "./lib/epic";

// Back from the hospital portal (MyChart or MU Health Care). In the small sign-in window, hand the result back and
// close; in the main page, keep it and carry on as the normal app.
const epic = captureEpicCallback();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {epic === "popup" ? (
      <main className="epic-popup-done">
        <h1>Your hospital is connected</h1>
        <p className="muted">This window closes by itself. If it doesn't, you can close it.</p>
      </main>
    ) : (
      <Root />
    )}
  </React.StrictMode>,
);
