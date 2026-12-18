// A small server-rendered chart: one value per day, optionally split into
// groups (a breakdown), drawn as stacked bars, lines, or bars side by side.
// Plain SVG, so the page works without loading a chart library.

export interface DayCount {
  day: string; // YYYY-MM-DD
  value: number;
}

// One group in a breakdown. `color` is a CSS colour (usually a var()).
export interface Stack {
  name: string;
  color: string;
  values: number[]; // one per day, in the same order as the days
}

// How a metric is drawn. "side" only differs from "bars" when it's split.
export type ChartStyle = "bars" | "lines" | "side";
export const CHART_STYLES: ChartStyle[] = ["bars", "lines", "side"];

const NARROW = 720;
const HEIGHT = 260;
const PAD = { top: 16, right: 8, bottom: 28 };
const MAX_BAR = 24;
const GAP = 2;
const RADIUS = 4;

// `totals` gives each day's height. With `stacks`, each column is split into
// them, bottom to top in the order given; without, it's one solid column.
// `recorded` marks days a snapshot was taken; others show "not recorded".
export function columnChart(
  totals: DayCount[],
  label: string,
  stacks: Stack[] = [],
  recorded?: boolean[],
  format: Format = PLAIN,
  // Drawn wider (not scaled up) when a chart fills a whole row, so its text
  // and bars stay the same size as everywhere else.
  width = NARROW,
  style: ChartStyle = "bars",
  // Each day can open its rows (drill-down): the address for a day.
  drill?: (day: string) => string,
): string {
  const WIDTH = width;
  // Stacked bars reach each day's total; lines and side-by-side bars reach
  // the largest single group.
  const split = stacks.length > 0 && style !== "bars";
  const peak = split ? Math.max(0, ...stacks.flatMap((s) => s.values)) : Math.max(0, ...totals.map((r) => r.value));
  const { max, ticks } = axisScale(peak);
  // Room for the widest axis label (11px text is about 6.5px per character).
  const left = 14 + Math.max(...ticks.map((t) => formatNumber(t, format, true).length)) * 7.5;
  const plotW = WIDTH - left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const band = plotW / Math.max(totals.length, 1);
  const barW = Math.min(MAX_BAR, band - GAP);
  const y = (v: number) => PAD.top + plotH - (v / max) * plotH;
  const baseline = y(0);

  const grid = ticks
    .map(
      (t) => `<line class="grid" x1="${left}" x2="${WIDTH - PAD.right}" y1="${y(t)}" y2="${y(t)}"/>
<text class="tick" x="${left - 8}" y="${y(t)}" text-anchor="end" dominant-baseline="middle">${formatNumber(t, format, true)}</text>`,
    )
    .join("\n");

  const columns = totals
    .map((r, i) => {
      const x = left + i * band + (band - barW) / 2;
      const parts = stacks
        .map((s) => ({ name: s.name, color: s.color, value: s.values[i] ?? 0 }))
        .filter((p) => p.value > 0);

      const known = recorded?.[i] ?? true;
      const lines = [`${formatDay(r.day)}: ${known ? formatNumber(r.value, format) : "not recorded"}`];
      // Largest group first in the tooltip; the stack itself keeps a fixed order.
      for (const p of [...parts].sort((a, b) => b.value - a.value)) {
        lines.push(`${p.name}: ${formatNumber(p.value, format)}`);
      }
      const tip = escapeAttr(lines.join("\n"));

      let marks = "";
      if (style === "lines") {
        // Lines are drawn once for the whole chart, below; a column holds the
        // crosshair shown on hover.
        marks = `<line class="cross" x1="${left + i * band + band / 2}" x2="${left + i * band + band / 2}" y1="${PAD.top}" y2="${baseline}"/>`;
      } else if (style === "side" && stacks.length > 1) {
        // One bar per group, in the stack order, within the day's band.
        const each = Math.max(1, Math.min(MAX_BAR, (band - GAP) / stacks.length - (stacks.length > 1 ? 1 : 0)));
        const start = left + i * band + (band - (each + 1) * stacks.length + 1) / 2;
        stacks.forEach((s, n) => {
          const v = s.values[i] ?? 0;
          if (v > 0) marks += `<path fill="${s.color}" d="${columnPath(start + n * (each + 1), y(v), each, baseline - y(v), true)}"/>`;
        });
      } else if (r.value > 0 && parts.length === 0) {
        marks = `<path class="bar" d="${columnPath(x, y(r.value), barW, baseline - y(r.value), true)}"/>`;
      } else {
        let below = 0;
        parts.forEach((p, n) => {
          const top = y(below + p.value);
          const bottom = y(below);
          const isTop = n === parts.length - 1;
          // A 2px gap in the surface colour separates touching segments.
          const gap = isTop ? 0 : Math.min(GAP, Math.max(0, bottom - top - 1));
          marks += `<path fill="${p.color}" d="${columnPath(x, top + gap, barW, bottom - top - gap, isTop)}"/>`;
          below += p.value;
        });
      }

      // The hit area is the whole band and plot height, bigger than the bar.
      const col = `<rect class="hit" x="${left + i * band}" y="${PAD.top}" width="${band}" height="${plotH}"/>
${marks}`;
      // With drill-down, the day is a link to its rows (and keeps its tooltip).
      return drill && r.value > 0
        ? `<a class="col drill" href="${escapeAttr(drill(r.day))}" aria-label="${escapeAttr(label)}, ${tip.replace(/\n/g, ", ")}. Show its rows" data-tip="${tip}">${col}</a>`
        : `<g class="col" tabindex="0" role="img" aria-label="${escapeAttr(label)}, ${tip.replace(/\n/g, ", ")}" data-tip="${tip}">${col}</g>`;
    })
    .join("\n");

  // Label about five days so labels never collide.
  const step = Math.max(1, Math.ceil(totals.length / (WIDTH > NARROW ? 9 : 5)));
  const last = totals.length - 1;
  const xLabels = totals
    .map((r, i) =>
      // Every step-th day and the last one, skipping a regular label that would crowd the last.
      (i % step === 0 && last - i >= step * 0.6) || i === last
        ? `<text class="tick" x="${left + i * band + band / 2}" y="${HEIGHT - 8}" text-anchor="middle">${formatDay(r.day)}</text>`
        : "",
    )
    .join("");

  // Lines: one per group (or one for the total), broken where a day wasn't
  // recorded, with a marker at the latest point.
  let lines = "";
  if (style === "lines") {
    const series = stacks.length ? stacks : [{ name: label, color: "var(--series-1)", values: totals.map((r) => r.value) }];
    for (const s of series) {
      let d = "";
      let pen = false;
      let lastPoint: [number, number] | null = null;
      totals.forEach((_, i) => {
        if (recorded && !recorded[i]) {
          pen = false;
          return;
        }
        const px = left + i * band + band / 2;
        const py = y(s.values[i] ?? 0);
        d += `${pen ? "L" : "M"}${px.toFixed(1)},${py.toFixed(1)}`;
        pen = true;
        lastPoint = [px, py];
      });
      if (!d) continue;
      lines += `<path class="line" stroke="${s.color}" d="${d}"/>`;
      if (lastPoint) lines += `<circle class="dot" fill="${s.color}" cx="${(lastPoint as [number, number])[0].toFixed(1)}" cy="${(lastPoint as [number, number])[1].toFixed(1)}" r="4"/>`;
    }
  }

  return `<svg viewBox="0 0 ${WIDTH} ${HEIGHT}" class="chart${WIDTH > NARROW ? " chart-wide" : " chart-narrow"}" role="group" aria-label="${escapeAttr(label)} per day">
${grid}
<line class="axis" x1="${left}" x2="${WIDTH - PAD.right}" y1="${baseline}" y2="${baseline}"/>
${columns}
${lines}
${xLabels}
</svg>`;
}

// Rounded 4px at the data end (the top of a column), square elsewhere.
function columnPath(x: number, top: number, w: number, h: number, roundTop: boolean): string {
  if (h <= 0) return "";
  if (!roundTop) return `M${x},${top}H${x + w}V${top + h}H${x}Z`;
  const r = Math.min(RADIUS, w / 2, h);
  return `M${x},${top + h}V${top + r}Q${x},${top} ${x + r},${top}H${x + w - r}Q${x + w},${top} ${x + w},${top + r}V${top + h}Z`;
}

// A whole-number axis: a clean step (1, 2, 5, 10, 20, 50…) and about 4 ticks.
function axisScale(value: number): { max: number; ticks: number[] } {
  const target = Math.max(value, 1) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(target));
  const step = Math.max(1, [1, 2, 5, 10].map((m) => m * magnitude).find((s) => s >= target) ?? 10 * magnitude);
  const max = Math.max(step, Math.ceil(value / step) * step);
  const ticks: number[] = [];
  for (let t = 0; t <= max; t += step) ticks.push(t);
  return { max, ticks };
}

import type { Format } from "./content";

const PLAIN: Format = { style: "number" };

// Whole numbers as-is, decimals to at most two places; money with its symbol
// ($29, $1,780.33); percentages with a % sign. `compact` shortens big numbers
// for axis labels (12K, $1.5M).
export function formatNumber(value: number, format: Format = PLAIN, compact = false): string {
  const options: Intl.NumberFormatOptions = { maximumFractionDigits: 2 };
  if (compact && Math.abs(value) >= 10_000) {
    options.notation = "compact";
    options.maximumFractionDigits = 1;
  }
  if (format.style === "currency") {
    return value.toLocaleString("en-US", { ...options, style: "currency", currency: format.currency, minimumFractionDigits: 0 });
  }
  return value.toLocaleString("en-US", options) + (format.style === "percent" ? "%" : "");
}

export function formatDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function escapeAttr(value: string): string {
  return value.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
}
