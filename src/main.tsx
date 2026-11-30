import React from "react";
import ReactDOM from "react-dom/client";
import Root from "./Root";
import "./styles.css";
import { captureEpicCallback } from "./lib/epic";

// Back from MyChart: keep what it sent, then carry on as the normal app.
captureEpicCallback();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);
