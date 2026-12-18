// The weekly digest: each dashboard's numbers for the last seven full days
// (UTC) against the seven before, posted to Slack, Discord or any webhook.
// Built from the stored counts, so it never reads your app's database.
//
// Pure: figures in, messages out. index.ts reads the counts and sends.

import { formatDay, formatNumber } from "./chart.ts";
import type { Format } from "./content";

export interface DigestSettings {
  url: string;
  day: number; // 0 Sunday … 6 Saturday, in tz
  hour: number; // 0–23, in tz
  tz: string; // IANA, like Asia/Kolkata
  origin: string; // where links point
  lastSent?: string; // local date it last went out (YYYY-MM-DD), so once a week
  lastAt?: number;
  lastError?: string | null;
}

export type Channel = "slack" | "discord" | "webhook";

export interface DigestMetric {
  name: string;
  snapshot: boolean;
  format: Format;
  now: number | null; // this week's total, or the latest value of a snapshot
  before: number | null; // the week before's total, or the value a week earlier
  busiest: { day: string; value: number } | null;
}

export interface DigestDashboard {
  title: string;
  url: string;
  metrics: DigestMetric[];
}

export interface Digest {
  name: string; // the brand name
  from: string; // first day covered
  to: string; // last day covered
  dashboards: DigestDashboard[];
  test?: boolean;
}

export const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// ------------------------------------------------------------ settings

export function parseDigest(json: string | null | undefined): DigestSettings | null {
  try {
    const v = JSON.parse(json ?? "") as Partial<DigestSettings>;
    if (!v || typeof v.url !== "string" || !okHook(v.url)) return null;
    return {
      url: v.url,
      day: clamp(v.day, 0, 6, 1),
      hour: clamp(v.hour, 0, 23, 9),
      tz: validTz(v.tz) ? v.tz! : "UTC",
      origin: typeof v.origin === "string" ? v.origin : "",
      lastSent: v.lastSent,
      lastAt: v.lastAt,
      lastError: v.lastError ?? null,
    };
  } catch {
    return null;
  }
}

const clamp = (v: unknown, lo: number, hi: number, fallback: number) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= lo && n <= hi ? n : fallback;
};

export function validTz(tz: unknown): boolean {
  if (typeof tz !== "string" || !tz) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// Only https, and never back at this Worker or a private address.
export function okHook(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.username || u.password) return false;
    return !/^(localhost|127\.|10\.|192\.168\.|169\.254\.|\[)/.test(u.hostname) && !u.hostname.endsWith(".local");
  } catch {
    return false;
  }
}

export function channelOf(url: string): Channel {
  const host = new URL(url).hostname;
  if (host === "hooks.slack.com") return "slack";
  if (/(^|\.)discord(app)?\.com$/.test(host) && new URL(url).pathname.startsWith("/api/webhooks/")) return "discord";
  return "webhook";
}

// Where in the week it is for the digest's time zone.
export function localNow(now: Date, tz: string): { date: string; day: number; hour: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", hourCycle: "h23" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    day: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday!),
    hour: Number(parts.hour),
  };
}

// Due when the hourly refresh lands in the chosen hour, once per local date.
export function isDue(s: DigestSettings, now: Date): boolean {
  const local = localNow(now, s.tz);
  return local.day === s.day && local.hour === s.hour && s.lastSent !== local.date;
}

// ------------------------------------------------------------ figures

// From a series ending today: today is left out (it isn't over), then the
// last 7 days against the 7 before. A snapshot's series can be longer: its
// latest value may be from before this week.
export function weekFigures(
  name: string,
  snapshot: boolean,
  format: Format,
  rows: { day: string; value: number }[],
  recorded: boolean[],
): DigestMetric {
  const full = rows.slice(0, -1);
  const seen = recorded.slice(0, -1);
  const week = full.slice(-7);
  const prior = full.slice(-14, -7);
  if (snapshot) {
    const lastIndex = seen.lastIndexOf(true);
    // The value a week before the latest, or the nearest taken before that.
    const weekAgo = lastIndex >= 7 ? seen.lastIndexOf(true, lastIndex - 7) : -1;
    return {
      name,
      snapshot,
      format,
      now: lastIndex >= 0 ? full[lastIndex]!.value : null,
      before: weekAgo >= 0 ? full[weekAgo]!.value : null,
      busiest: null,
    };
  }
  const sum = (xs: { value: number }[]) => xs.reduce((a, r) => a + r.value, 0);
  const top = week.reduce<{ day: string; value: number } | null>((best, r) => (r.value > 0 && (!best || r.value > best.value) ? r : best), null);
  return { name, snapshot, format, now: sum(week), before: prior.length === 7 ? sum(prior) : null, busiest: top };
}

export function changeText(m: DigestMetric): string {
  if (m.now === null) return m.snapshot ? "no value taken in the last month" : "not counted yet";
  if (m.before === null) return m.snapshot ? "no value a week ago" : "no week before to compare";
  if (m.now === m.before) return "same as the week before";
  const up = m.now > m.before;
  let pct = m.before === 0 ? null : Math.round((Math.abs(m.now - m.before) / Math.abs(m.before)) * 100);
  // "Down 100%" only when it fell to nothing; 1 left of 220 is down 99%.
  if (pct === 100 && !up && m.now !== 0) pct = 99;
  const by = pct === null ? "" : pct === 0 ? " slightly" : ` ${pct}%`;
  return `${up ? "up" : "down"}${by} from ${formatNumber(m.before, m.format)}`;
}

const arrow = (m: DigestMetric) => (m.now === null || m.before === null || m.now === m.before ? "→" : m.now > m.before ? "↑" : "↓");

function line(m: DigestMetric): { label: string; value: string; detail: string } {
  const value = m.now === null ? "–" : formatNumber(m.now, m.format);
  const busy = m.busiest && m.busiest.value !== m.now ? `; busiest ${formatDay(m.busiest.day)} (${formatNumber(m.busiest.value, m.format)})` : "";
  return { label: m.name, value, detail: `${arrow(m)} ${changeText(m)}${busy}` };
}

export function heading(d: Digest): string {
  return `${d.test ? "Test: " : ""}${d.name}, week of ${formatDay(d.from)} to ${formatDay(d.to)}`;
}

// ------------------------------------------------------------ messages

const slackEscape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function toSlack(d: Digest): unknown {
  const blocks: unknown[] = [{ type: "header", text: { type: "plain_text", text: heading(d).slice(0, 150) } }];
  for (const dash of d.dashboards) {
    const rows = dash.metrics.map(line).map((l) => `*${slackEscape(l.label)}*  ${slackEscape(l.value)}  _${slackEscape(l.detail)}_`);
    blocks.push({ type: "section", text: { type: "mrkdwn", text: `*<${dash.url}|${slackEscape(dash.title)}>*\n${rows.join("\n")}`.slice(0, 3000) } });
  }
  blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: "Days are UTC. From d1-metrics' stored counts." }] });
  return { text: heading(d), blocks: blocks.slice(0, 50) };
}

export function toDiscord(d: Digest): unknown {
  return {
    content: `**${heading(d)}**`,
    embeds: d.dashboards.slice(0, 10).map((dash) => ({
      title: dash.title.slice(0, 256),
      url: dash.url,
      fields: dash.metrics.slice(0, 25).map((m) => {
        const l = line(m);
        return { name: l.label.slice(0, 256), value: `**${l.value}**  ${l.detail}`.slice(0, 1024), inline: false };
      }),
    })),
  };
}

export function toWebhook(d: Digest): unknown {
  return {
    type: "d1-metrics.digest",
    title: heading(d),
    from: d.from,
    to: d.to,
    dashboards: d.dashboards.map((dash) => ({
      title: dash.title,
      url: dash.url,
      metrics: dash.metrics.map((m) => ({ name: m.name, value: m.now, previous: m.before, change: changeText(m), busiest_day: m.busiest })),
    })),
  };
}

export function messageFor(url: string, d: Digest): unknown {
  const channel = channelOf(url);
  return channel === "slack" ? toSlack(d) : channel === "discord" ? toDiscord(d) : toWebhook(d);
}
