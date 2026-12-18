// Templates: ready-made dashboards for common kinds of app. Each is a list of
// recipes ("sign-ups from a table like user"), matched against the connected
// database, so a template only offers the charts your tables can count.
//
// Pure: tables and links in, proposals out, plus each template's picture.

import { buildQuery, optionsFor, suggestName, type Choice } from "./builder.ts";
import type { Link, Table } from "./model";
import { freeId, planStarter, timeColumn, type Proposal } from "./starter.ts";

interface Recipe {
  name: string;
  tables: RegExp;
  hint: string; // what it needs, for people: "a table like subscription"
  time?: string[]; // preferred time columns, else the usual created_at and friends
  needsTime?: boolean; // only those (a cancellation time, not when it was made)
  split?: string[];
  needsSplit?: boolean;
  sum?: string[];
  needsSum?: boolean;
  max?: number; // how many tables it may match (each gets its own chart)
}

export interface Template {
  id: string;
  title: string;
  blurb: string;
  picture: () => string;
  recipes: Recipe[]; // empty: every table that records when things happen
}

export interface TemplatePlan {
  proposals: Proposal[];
  missing: { name: string; hint: string }[];
}

const same = (a: string, b: string) => a.toLowerCase().replace(/_/g, "") === b.toLowerCase().replace(/_/g, "");
const pick = (table: Table, names: string[] | undefined) =>
  (names ?? []).map((n) => table.columns.find((c) => same(c.name, n))?.name).find(Boolean) ?? "";

export function planTemplate(template: Template, tables: Table[], links: Link[], takenIds: string[]): TemplatePlan {
  if (!template.recipes.length) return { proposals: planStarter(tables, links, takenIds), missing: [] };
  const taken = new Set(takenIds);
  const proposals: Proposal[] = [];
  const missing: TemplatePlan["missing"] = [];
  for (const r of template.recipes) {
    // Shorter names first: "user" before "user_profile".
    const found = tables.filter((t) => r.tables.test(t.name)).sort((a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name));
    let matched = 0;
    for (const t of found) {
      if (matched >= (r.max ?? 1)) break;
      const options = optionsFor(tables, links, t.name);
      const time = pick(t, r.time) || (r.needsTime ? "" : (timeColumn(t) ?? ""));
      if (!time || !options.times.includes(time)) continue;
      const split = pick(t, r.split);
      if (r.needsSplit && !split) continue;
      const sum = pick(t, r.sum);
      if (r.needsSum && !(sum && options.numbers.includes(sum))) continue;
      const choice: Choice = { table: t.name, measure: sum && options.numbers.includes(sum) ? sum : "", time, split, filters: [] };
      const built = buildQuery(tables, links, choice);
      if ("problem" in built) continue;
      const base = (r.max ?? 1) > 1 ? suggestName(choice, split || null) : r.name;
      // Two templates' charts on one database, or one template used twice:
      // names stay as they are, IDs get a number.
      proposals.push({ table: t.name, time, split, sum: choice.measure, name: base, id: freeId(base, taken), sql: built.sql, groupBy: built.groupBy, format: "number" });
      matched++;
    }
    if (!matched) missing.push({ name: r.name, hint: r.hint });
  }
  return { proposals, missing };
}

// ------------------------------------------------------------ the templates

export const TEMPLATES: Template[] = [
  {
    id: "tables",
    title: "From your tables",
    blurb: "A chart for each table that records when things happen, most-linked first.",
    picture: pictureTables,
    recipes: [],
  },
  {
    id: "auth",
    title: "Sign-ups and teams",
    blurb: "Sign-ups, sign-ins, organizations, members and invitations. Fits Better Auth and similar schemas.",
    picture: pictureAuth,
    recipes: [
      { name: "Sign-ups", tables: /^(user|users)$/i, hint: "a table like user" },
      { name: "Sign-ins", tables: /^(session|sessions)$/i, hint: "a table like session" },
      { name: "Organizations", tables: /^(organization|organizations|org|orgs|team|teams|workspace|workspaces)$/i, hint: "a table like organization" },
      { name: "Members by role", tables: /^(member|members|membership|memberships|team_member|team_members)$/i, split: ["role"], hint: "a table like member" },
      { name: "Invitations by status", tables: /^(invitation|invitations|invite|invites)$/i, split: ["status"], hint: "a table like invitation" },
    ],
  },
  {
    id: "saas",
    title: "Plans and revenue",
    blurb: "Sign-ups, accounts by plan, subscriptions, cancellations and payments.",
    picture: pictureSaas,
    recipes: [
      { name: "Sign-ups", tables: /^(user|users|customer|customers)$/i, hint: "a table like user" },
      {
        name: "New accounts by plan",
        tables: /^(organization|organizations|workspace|workspaces|team|teams|company|companies|tenant|tenants|account|accounts)$/i,
        split: ["plan", "tier", "plan_id", "price_id"],
        needsSplit: true,
        hint: "a table like workspace with a plan column",
      },
      { name: "Subscriptions by status", tables: /^(subscription|subscriptions)$/i, split: ["status"], hint: "a table like subscription" },
      {
        name: "Cancellations",
        tables: /^(subscription|subscriptions)$/i,
        time: ["canceled_at", "cancelled_at", "ended_at"],
        needsTime: true,
        hint: "a subscription table with canceled_at",
      },
      {
        name: "Amount paid",
        tables: /^(payment|payments|invoice|invoices|charge|charges|transaction|transactions)$/i,
        sum: ["amount_paid", "amount", "total", "amount_cents"],
        needsSum: true,
        hint: "a table like payment with an amount",
      },
    ],
  },
  {
    id: "activity",
    title: "Product activity",
    blurb: "Events, usage and logs per day, split by type, for up to four tables.",
    picture: pictureActivity,
    recipes: [
      {
        name: "Activity",
        tables: /(event|activity|activities|usage|audit|_log$|^log$|logs$)/i,
        split: ["type", "kind", "action", "event_type", "event", "name", "status"],
        max: 4,
        hint: "tables like event, usage or audit_log",
      },
    ],
  },
  {
    id: "store",
    title: "Orders and revenue",
    blurb: "Orders, revenue, items sold, new customers and refunds.",
    picture: pictureStore,
    recipes: [
      { name: "Orders by status", tables: /^(order|orders)$/i, split: ["status", "financial_status", "fulfillment_status"], hint: "a table like orders" },
      { name: "Revenue", tables: /^(order|orders)$/i, sum: ["total", "total_price", "grand_total", "amount", "total_cents", "subtotal"], needsSum: true, hint: "an orders table with a total" },
      { name: "Items sold", tables: /^(order_item|order_items|line_item|line_items|order_line|order_lines)$/i, sum: ["quantity", "qty"], hint: "a table like order_items" },
      { name: "New customers", tables: /^(customer|customers)$/i, hint: "a table like customers" },
      { name: "Refunds", tables: /^(refund|refunds)$/i, hint: "a table like refunds" },
    ],
  },
];

export function templateById(id: string | null | undefined): Template | null {
  return TEMPLATES.find((t) => t.id === id) ?? null;
}

// ------------------------------------------------------------ pictures
// Drawn with the theme's own colours (classes in the page's styles), so they
// follow light and dark and your accent. 320 × 150, original shapes only.

const svg = (body: string) => `<svg class="il" viewBox="0 0 320 150" aria-hidden="true" focusable="false">${body}</svg>`;

// Three tables, joined by their links; the middle one leads.
function pictureTables(): string {
  const table = (x: number, y: number, w: number, rows: number, head: string) => {
    const lines = Array.from({ length: rows }, (_, i) => {
      const ly = y + 26 + i * 13;
      return `<rect class="il-line" x="${x + 10}" y="${ly}" width="${w * (i % 2 ? 0.42 : 0.58)}" height="5" rx="2.5"/><rect class="il-line" x="${x + w - 24}" y="${ly}" width="14" height="5" rx="2.5"/>`;
    }).join("");
    return `<rect class="il-card" x="${x}" y="${y}" width="${w}" height="${30 + rows * 13}" rx="10"/><rect class="${head}" x="${x + 10}" y="${y + 10}" width="${w * 0.44}" height="7" rx="3.5"/>${lines}`;
  };
  return svg(`
<path class="il-link" d="M108 66 C 120 66, 118 52, 132 52"/>
<path class="il-link" d="M196 78 C 210 78, 206 92, 220 92"/>
<circle class="il-dot" cx="108" cy="66" r="3"/><circle class="il-dot" cx="132" cy="52" r="3"/>
<circle class="il-dot" cx="196" cy="78" r="3"/><circle class="il-dot" cx="220" cy="92" r="3"/>
${table(30, 40, 78, 4, "il-2")}
${table(132, 24, 64, 6, "il-a")}
${table(220, 58, 72, 3, "il-3")}`);
}

// A sign-in card, and the team it joins.
function pictureAuth(): string {
  return svg(`
<rect class="il-card" x="42" y="22" width="132" height="108" rx="14"/>
<circle class="il-a-soft" cx="68" cy="48" r="12"/><circle class="il-a" cx="68" cy="45" r="4.5"/><path class="il-a" d="M60.5 55.5a8 8 0 0 1 15 0z"/>
<rect class="il-line-strong" x="88" y="41" width="56" height="6" rx="3"/><rect class="il-line" x="88" y="52" width="36" height="5" rx="2.5"/>
<rect class="il-field" x="56" y="72" width="104" height="14" rx="7"/><rect class="il-line" x="64" y="77" width="42" height="4" rx="2"/>
<rect class="il-field" x="56" y="91" width="104" height="14" rx="7"/><rect class="il-line" x="64" y="96" width="28" height="4" rx="2"/>
<rect class="il-a" x="56" y="111" width="54" height="11" rx="5.5"/>
<path class="il-link" d="M174 76 C 188 76, 186 62, 200 62"/>
<circle class="il-2 il-ring" cx="214" cy="62" r="17"/>
<circle class="il-3 il-ring" cx="242" cy="62" r="17"/>
<circle class="il-a il-ring" cx="270" cy="62" r="17"/>
<circle class="il-face" cx="214" cy="57" r="5"/><path class="il-face" d="M205 72a9.5 9 0 0 1 18 0z"/>
<circle class="il-face" cx="242" cy="57" r="5"/><path class="il-face" d="M233 72a9.5 9 0 0 1 18 0z"/>
<circle class="il-face" cx="270" cy="57" r="5"/><path class="il-face" d="M261 72a9.5 9 0 0 1 18 0z"/>
<rect class="il-2-soft" x="198" y="94" width="38" height="11" rx="5.5"/>
<rect class="il-3-soft" x="242" y="94" width="30" height="11" rx="5.5"/>
<rect class="il-a-soft" x="198" y="110" width="62" height="11" rx="5.5"/>`);
}

// Three plans, rising, and the trend across them.
function pictureSaas(): string {
  const plan = (x: number, top: number, cls: string) =>
    `<rect class="il-card" x="${x}" y="${top}" width="58" height="${132 - top}" rx="10"/><rect class="${cls}" x="${x + 10}" y="${top + 11}" width="22" height="6" rx="3"/><rect class="il-line-strong" x="${x + 10}" y="${top + 24}" width="30" height="8" rx="4"/>${[0, 1, 2]
      .filter((i) => top + 42 + i * 11 < 124)
      .map((i) => `<rect class="il-line" x="${x + 10}" y="${top + 42 + i * 11}" width="${38 - i * 6}" height="4" rx="2"/>`)
      .join("")}`;
  return svg(`
<path class="il-trend" d="M36 104 C 92 98, 120 70, 160 58 S 236 30, 284 22"/>
${plan(52, 82, "il-2")}
${plan(122, 62, "il-a")}
${plan(192, 42, "il-3")}
<circle class="il-a il-ring" cx="284" cy="22" r="6"/>`);
}

// A day of activity: events as stems, a few standing out.
function pictureActivity(): string {
  const heights = [26, 40, 18, 52, 34, 70, 44, 28, 58, 82, 46, 36];
  const stems = heights
    .map((h, i) => {
      const x = 42 + i * 22;
      const cls = i === 9 ? "il-a" : i === 5 ? "il-2" : i === 3 ? "il-3" : "il-mute";
      return `<line class="il-stem" x1="${x}" y1="118" x2="${x}" y2="${118 - h}"/><circle class="${cls} il-ring" cx="${x}" cy="${118 - h}" r="${i === 9 ? 7 : 5}"/>`;
    })
    .join("");
  return svg(`
<circle class="il-a-faint" cx="240" cy="36" r="17"/>
<line class="il-base" x1="30" y1="118" x2="290" y2="118"/>
${stems}`);
}

// A receipt, and the week's sales.
function pictureStore(): string {
  const bars = [30, 44, 38, 58, 76].map((h, i) => `<rect class="${i === 4 ? "il-a" : "il-2-soft"}" x="${190 + i * 20}" y="${122 - h}" width="13" height="${h}" rx="4"/>`).join("");
  return svg(`
<path class="il-card" d="M58 20h104v104l-8.7 6-8.7-6-8.6 6-8.7-6-8.7 6-8.6-6-8.7 6-8.7-6-8.6 6-8.7-6-8.7 6-8.6-6z"/>
<rect class="il-line-strong" x="72" y="34" width="44" height="7" rx="3.5"/>
<rect class="il-line" x="72" y="52" width="52" height="4" rx="2"/><rect class="il-line" x="134" y="52" width="16" height="4" rx="2"/>
<rect class="il-line" x="72" y="63" width="40" height="4" rx="2"/><rect class="il-line" x="134" y="63" width="16" height="4" rx="2"/>
<rect class="il-line" x="72" y="74" width="46" height="4" rx="2"/><rect class="il-line" x="134" y="74" width="16" height="4" rx="2"/>
<line class="il-base" x1="72" y1="88" x2="150" y2="88"/>
<rect class="il-a-soft" x="72" y="96" width="78" height="14" rx="7"/><rect class="il-a" x="80" y="101" width="26" height="4" rx="2"/><rect class="il-a" x="128" y="101" width="16" height="4" rx="2"/>
<line class="il-base" x1="182" y1="122" x2="290" y2="122"/>
${bars}`);
}
