// The number tile's figures: one value for the chosen range, and what it
// compares with. Per-day metrics: the range's total against the range before
// it. Snapshots: how things stand now against the start of the range.

export interface TileFigures {
  value: number | null; // null: nothing recorded yet
  previous: number | null; // null: nothing to compare with
}

// `values` and `recorded` run oldest first. For a per-day metric they cover
// 2 × range days when the previous range is kept, else just the range; for a
// snapshot, range + 1 days, so the first is "range days ago".
export function tileFigures(kind: "events" | "snapshot", values: number[], recorded: boolean[], range: number): TileFigures {
  if (kind === "events") {
    const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
    if (values.length >= 2 * range) {
      return { value: sum(values.slice(-range)), previous: sum(values.slice(-2 * range, -range)) };
    }
    return { value: sum(values.slice(-range)), previous: null };
  }
  const latest = recorded.lastIndexOf(true);
  if (latest < 0) return { value: null, previous: null };
  const start = values.length === range + 1 && recorded[0] && latest > 0 ? values[0]! : null;
  return { value: values[latest]!, previous: start };
}

// The change in words, with a direction that doesn't rely on colour.
export function tileChange(f: TileFigures, kind: "events" | "snapshot", range: number): { direction: "up" | "down" | "same"; text: string } | null {
  if (f.value === null || f.previous === null) return null;
  const against = kind === "events" ? `the previous ${range} days` : `${range} days ago`;
  if (f.value === f.previous) return { direction: "same", text: `Same as ${against}` };
  if (f.previous === 0) return { direction: "up", text: `Up from none ${kind === "events" ? "in" : ""} ${against}`.replace(/\s+/g, " ") };
  const pct = ((f.value - f.previous) / Math.abs(f.previous)) * 100;
  const size = Math.abs(pct) < 10 ? Math.abs(pct).toFixed(1).replace(/\.0$/, "") : String(Math.round(Math.abs(pct)));
  return { direction: pct > 0 ? "up" : "down", text: `${pct > 0 ? "Up" : "Down"} ${size}% on ${against}` };
}
