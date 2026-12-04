import { useEffect, useState } from "react";
import { aiFetch } from "./aiFetch";

// Whether this account sees real hospitals ("Connect hospital · Production").
// The server decides from its email list; the answer is kept for this tab so
// My Data doesn't flicker. Anything but a clear yes means no.
const KEY = "nofr-flags:production:";

export function useProductionAccess(uid: string): boolean {
  const [on, setOn] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(KEY + uid) === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    let live = true;
    aiFetch("/api/flags", {})
      .then((r) => (r.ok ? r.json() : { production: false }))
      .then((d: { production?: boolean }) => {
        if (!live) return;
        const yes = d?.production === true;
        setOn(yes);
        try {
          sessionStorage.setItem(KEY + uid, yes ? "1" : "0");
        } catch {
          // Storage blocked: asked again next time.
        }
      })
      .catch(() => {
        // Offline: keep what we had.
      });
    return () => {
      live = false;
    };
  }, [uid]);
  return on;
}
