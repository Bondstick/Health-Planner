const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// "2026-12-02" -> "Dec 2" this year, "Mar 14, 2022" in other years.
// Anything that isn't a YYYY-MM-DD date comes back unchanged.
export function friendlyDate(iso: string, today: Date = new Date()): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  if (!m) return iso;
  const [, y, mo, d] = m;
  const mon = MON[Number(mo) - 1];
  if (!mon) return iso;
  const day = `${mon} ${Number(d)}`;
  return Number(y) === today.getFullYear() ? day : `${day}, ${y}`;
}
