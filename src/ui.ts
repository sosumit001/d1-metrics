// Every page d1-metrics draws: the shell, dashboards, metric plates and the
// SQL page. The look: a soft sheet, trays that group, plates that hold, tone
// instead of borders, and no blue in the chrome.

import { columnChart, formatDay, formatNumber, type ChartStyle, type Stack } from "./chart";
import type { Dashboard, Metric } from "./content";
import { renderResult, type ExploreResult, type SchemaTable } from "./explore";
import type { MetricSeries } from "./rollups";
import { highlightJson, highlightShell } from "./highlight.ts";
import { EXPIRIES } from "./share.ts";
import { can, ROLES, type Person, type PersonRow, type Role } from "./roles";
import type { D1Info } from "./cloudflare";
import { FREE_ROWS_PER_DAY, type ReadDay } from "./reads";
import { tileChange, type TileFigures } from "./tile";
import type { ListResult } from "./lists";
import type { Link, LinkSource, ModelLink } from "./model";
import { FILTER_OPS, type Choice, type Options } from "./builder";
import { DRILL_LIMIT } from "./drill";
import { rowsTable } from "./explore";
import type { Check, SetupProgress } from "./setup";

export interface Tab {
  label: string;
  href: string;
  current: boolean;
  last?: boolean; // the dashboard visited last (the switcher goes back to it)
}

// What the sidebar shows: the pages, which one you're on, and for admins how
// far setup has got.
export interface Nav {
  dashboards: Tab[];
  explore: Tab | null; // editors and admins
  metrics: Tab | null; // editors and admins
  model: Tab | null; // editors and admins
  build: Tab | null; // editors and admins
  starter: Tab | null; // editors and admins
  connect: Tab; // everyone: tokens for AI clients
  list: Tab; // everyone: every dashboard, as cards
  here: "explore" | "build" | "metrics" | "model" | "setup" | "people" | "starter" | "connect" | "dashboards" | null;
  setup: SetupProgress | null; // admins
}

// ---------------------------------------------------------------- shell

// Each page's title, small, with one short line under it.
function pageHead(title: string, sub: string): string {
  return `<header class="page-head"><h1>${title}</h1>${sub ? `<p>${sub}</p>` : ""}</header>`;
}

function dashboardSwitch(nav: Nav): string {
  // One click either way: the name opens a dashboard (this one, or the one
  // visited last), the arrow lists them all.
  const current = nav.dashboards.find((t) => t.current);
  // No dashboards yet: the name opens New dashboard (or the list, for viewers).
  const target = current ?? nav.dashboards.find((t) => t.last) ?? nav.dashboards[0] ?? { label: "No dashboards yet", href: nav.starter?.href ?? "/dashboards" };
  const items = nav.dashboards
    .map((t) => `<a href="${escapeHtml(t.href)}"${t.current ? ' aria-current="page"' : ""}>${ICON_DASHBOARD}<span>${escapeHtml(t.label)}</span></a>`)
    .join("");
  const add = `<span class="dash-menu-sep"></span>${nav.starter ? `<a class="side-add" href="${escapeHtml(nav.starter.href)}">${ICON_PLUS}<span>${escapeHtml(nav.starter.label)}</span></a>` : ""}<a class="side-add" href="/dashboards"${nav.here === "dashboards" ? ' aria-current="page"' : ""}>${ICON_DASHBOARD}<span>All dashboards</span></a>`;
  return `<div class="dash-switch">
<a class="dash-go" href="${escapeHtml(target.href)}"${current ? ' aria-current="page"' : ""} title="${current ? "This dashboard" : `Back to ${escapeHtml(target.label)}`}"><svg class="mark" viewBox="0 0 18 18" aria-hidden="true"><rect width="18" height="18" rx="5" class="mark-tile"/><path class="mark-body" d="M4.75 5.75v6.5c0 1.1 1.9 2 4.25 2s4.25-.9 4.25-2v-6.5M4.75 9c0 1.1 1.9 2 4.25 2s4.25-.9 4.25-2"/><ellipse class="mark-top" cx="9" cy="5.75" rx="4.25" ry="1.9"/></svg><span>${escapeHtml(target.label)}</span></a>
<details class="dash-more"><summary aria-label="All dashboards" title="All dashboards"><svg class="chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></summary>
<div class="dash-menu">${items}${add}</div>
</details>
</div>`;
}

function shell(title: string, who: Person, nav: Nav, main: string, script = "", pageBar = ""): string {
  const admin = can(who.role, "manage_people");
  const link = (t: Tab, icon: string) =>
    `<a href="${escapeHtml(t.href)}"${t.current ? ' aria-current="page"' : ""}>${icon}<span>${escapeHtml(t.label)}</span></a>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} | d1-metrics</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 18 18'%3E%3Crect width='18' height='18' rx='5' fill='%231b1d21'/%3E%3Cpath d='M4.75 5.75v6.5c0 1.1 1.9 2 4.25 2s4.25-.9 4.25-2v-6.5M4.75 9c0 1.1 1.9 2 4.25 2s4.25-.9 4.25-2' fill='none' stroke='%23e2702a' stroke-width='1.5'/%3E%3Cellipse cx='9' cy='5.75' rx='4.25' ry='1.9' fill='%23e2702a'/%3E%3C/svg%3E">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap">
<script>try{const t=localStorage.getItem("d1m-theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch{}</script>
<style>${STYLES}</style>
<!--brand-->
<script type="speculationrules">${SPECULATION}</script>
</head>
<body>
<header class="mobile-bar">
<button type="button" class="menu-button" aria-controls="sidebar" aria-expanded="false" aria-label="Open menu"><svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true"><path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>
<a class="brand" href="/"><svg class="mark" viewBox="0 0 18 18" aria-hidden="true"><rect width="18" height="18" rx="5" class="mark-tile"/><path class="mark-body" d="M4.75 5.75v6.5c0 1.1 1.9 2 4.25 2s4.25-.9 4.25-2v-6.5M4.75 9c0 1.1 1.9 2 4.25 2s4.25-.9 4.25-2"/><ellipse class="mark-top" cx="9" cy="5.75" rx="4.25" ry="1.9"/></svg><span class="brand-name">d1-metrics</span></a>
</header>
<div class="scrim" hidden></div>
<div class="app">
<aside class="sidebar" id="sidebar" aria-label="Menu">
${dashboardSwitch(nav)}
<nav class="side-nav" aria-label="Pages">${link(nav.list, ICON_DASHBOARD)}${nav.explore ? `${nav.build ? link(nav.build, ICON_BUILD) : ""}${link(nav.explore, ICON_EXPLORE)}${nav.metrics ? link(nav.metrics, ICON_METRICS) : ""}${nav.model ? link(nav.model, ICON_MODEL) : ""}` : ""}${link(nav.connect, ICON_CONNECT)}</nav>
<div class="side-foot">
${admin && nav.setup ? setupButton(nav.setup, nav.here === "setup") : ""}
${admin ? link({ label: "People", href: "/people", current: nav.here === "people" }, ICON_PEOPLE) : ""}
<div class="theme-switch" role="group" aria-label="Theme">
<button type="button" data-theme-pick="system" aria-pressed="true" title="Match your system" aria-label="Match your system"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="2" y="3" width="12" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M6 13.5h4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg></button>
<button type="button" data-theme-pick="light" aria-pressed="false" title="Light" aria-label="Light"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="8" r="2.8" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg></button>
<button type="button" data-theme-pick="dark" aria-pressed="false" title="Dark" aria-label="Dark"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M13 9.6A5.5 5.5 0 0 1 6.4 3a5.5 5.5 0 1 0 6.6 6.6Z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg></button>
</div>
<a class="who" href="/account" title="Your account">
<span class="who-email">${escapeHtml(who.email)}</span>
<span class="role">${ROLE_NAMES[who.role]}</span>
</a>
</div>
</aside>
${admin && nav.setup ? setupPopup(nav.setup) : ""}
<main class="page">
${pageBar ? `<div class="page-bar">${pageBar}</div>` : ""}
${main}
</main>
</div>
<script>${SCRIPT}${script}</script>
</body>
</html>`;
}

// Setup in the sidebar: a ring showing how many checks are done. It opens a
// popup of what's left, or goes straight to Setup when everything's done.
function setupButton(progress: SetupProgress, current: boolean): string {
  const { done, total, open } = progress;
  const problems = open.filter((c) => c.status === "problem").length;
  const r = 7;
  const circumference = 2 * Math.PI * r;
  const filled = total ? (done / total) * circumference : 0;
  const ring = `<svg class="ring" viewBox="0 0 18 18" width="18" height="18" aria-hidden="true">
<circle cx="9" cy="9" r="${r}" class="ring-track"/>
<circle cx="9" cy="9" r="${r}" class="ring-fill${problems ? " has-problem" : ""}" stroke-dasharray="${filled.toFixed(2)} ${circumference.toFixed(2)}" transform="rotate(-90 9 9)"/>
</svg>`;
  const label = `<span>Setup</span><span class="side-count${problems ? " warn" : ""}">${open.length ? `${done} of ${total}` : "Done"}</span>`;
  if (!open.length) {
    return `<a href="/setup" class="setup-link"${current ? ' aria-current="page"' : ""}>${ring}${label}</a>`;
  }
  return `<button type="button" class="setup-link" popovertarget="setup-pop" aria-label="Setup: ${done} of ${total} done, ${open.length} left"${current ? ' aria-current="page"' : ""}>${ring}${label}</button>`;
}

function setupPopup(progress: SetupProgress): string {
  if (!progress.open.length) return "";
  return `<div id="setup-pop" popover class="setup-pop">
<p class="pop-title">${progress.open.length} thing${progress.open.length === 1 ? "" : "s"} left to set up</p>
<ul>${progress.open
    .map(
      (c) => `<li class="${c.status}"><span class="pop-mark" aria-hidden="true">${c.status === "problem" ? ALERT_ICON : TODO_ICON}</span>
<span><b>${escapeHtml(c.title)}</b><span class="pop-sum">${escapeHtml(c.summary)}</span></span></li>`,
    )
    .join("")}</ul>
<a class="press small" href="/setup">Open Setup</a>
</div>`;
}

const ICON_DASHBOARD = `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2.5" y="2.5" width="4.5" height="5" rx="1.2"/><rect x="9" y="2.5" width="4.5" height="3" rx="1.2"/><rect x="2.5" y="9.5" width="4.5" height="4" rx="1.2"/><rect x="9" y="7.5" width="4.5" height="6" rx="1.2"/></svg>`;
const ICON_EXPLORE = `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M5 4.5 1.75 8 5 11.5M11 4.5 14.25 8 11 11.5M9.25 3 6.75 13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const ICON_PEOPLE = `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="6" cy="5.5" r="2.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M1.75 13.25c.6-2.3 2.2-3.5 4.25-3.5s3.65 1.2 4.25 3.5M10.5 3.2a2.5 2.5 0 0 1 0 4.6M12.4 9.9c1 .55 1.6 1.6 1.85 3.35" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`;

// ---------------------------------------------------------------- dashboards

// What index.ts hands over for a dashboard: the blocks in order, with each
// metric already drawn as a plate.
// A plate is drawn once the layout knows whether it fills its row alone.
export type Piece = { type: "html"; html: string } | { type: "plate"; render: (solo: boolean) => string } | { type: "tile"; html: string };

export interface DashboardPage {
  who: Person;
  dashboard: Dashboard;
  nav: Nav;
  path: string;
  range: number;
  ranges: readonly number[];
  rangeHref: (days: number) => string;
  viewQuery: string;
  picks: Map<string, string | null>;
  options: Map<string, string[]>;
  notice: "refreshed" | { wait: number } | { message: string } | null;
  failing: number; // metrics that couldn't be counted; shown to admins only
  oldestRefresh: number | null;
  pieces: Piece[];
  // Editors can rearrange the dashboard; while editing, hidden cards are listed.
  layout: { canEdit: boolean; editing: boolean; edited: boolean; hidden: { key: string; name: string }[]; stored: number | null };
  // The dashboard's pages, as tabs; none when it's one page. The opening
  // sentence is shared by every page.
  pages: { slug: string; title: string; href: string; added?: boolean }[];
  page: string | null;
  brief: string | null;
  // Admins: share links for this dashboard (a new one shown once).
  share?: { made: string | null; links: { id: string; createdBy: string; createdAt: number; expiresAt: number | null; views: number; lastViewedAt: number | null }[]; access: boolean; revoked: boolean } | null;
  // Seen through a share link: read-only, no sidebar.
  shared?: { name: string; expiresAt: number | null } | null;
}

// The controls on a card while editing the layout. They post to the page
// itself, which saves the change and comes back to the same card.
export function editBar(
  key: string,
  asNumber: boolean,
  first: boolean,
  last: boolean,
  otherPages: { slug: string; title: string }[] = [],
  canBeNumber = true,
  removable: { id: string; name: string } | null = null, // a metric saved in the browser
): string {
  const button = (action: string, label: string, text: string, disabled = false) =>
    `<button type="submit" name="action" value="${action}" aria-label="${escapeHtml(label)}"${disabled ? " disabled" : ""}>${text}</button>`;
  return `<form class="edit-bar" method="post">
<input type="hidden" name="key" value="${escapeHtml(key)}">
${button("up", "Move up", "↑", first)}${button("down", "Move down", "↓", last)}
${canBeNumber ? button(asNumber ? "chart" : "number", asNumber ? "Show as chart" : "Show as number", asNumber ? "As chart" : "As number") : ""}
${
  otherPages.length
    ? `<span class="move-to"><select name="page" aria-label="Page to move it to">${otherPages
        .map((p) => `<option value="${escapeHtml(p.slug)}">${escapeHtml(p.title)}</option>`)
        .join("")}</select>${button("to", "Move to that page", "Move")}</span>`
    : ""
}
${button("hide", "Hide from this dashboard", "Hide")}
${removable ? `<details class="remove"><summary>Remove</summary><button type="submit" formaction="/metrics/${removable.id}/remove" class="lift small danger">Remove ${escapeHtml(removable.name)} and its counts</button></details>` : ""}
</form>`;
}

// Admins: make a share link for this dashboard, see the live ones, revoke.
function sharePanel(p: DashboardPage): string {
  const sh = p.share!;
  const until = (t: number | null) => (t === null ? "no end date" : `until ${new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}`);
  const made = sh.made
    ? `<div class="share-made"><p><b>Your link.</b> Copy it now: it's only shown once.</p><div class="copy-row"><code id="share-link">${escapeHtml(sh.made)}</code><button type="button" class="press small" data-copy-text="share-link">Copy</button></div></div>`
    : "";
  const links = sh.links.length
    ? `<ul class="share-links">${sh.links
        .map(
          (l) => `<li><span><b>${l.views} view${l.views === 1 ? "" : "s"}</b><span class="meta">${until(l.expiresAt)} · by ${escapeHtml(l.createdBy)} ${timeAgo(l.createdAt)}</span></span>
<form method="post"><input type="hidden" name="id" value="${escapeHtml(l.id)}"><button type="submit" name="action" value="unshare" class="lift small danger">Revoke</button></form></li>`,
        )
        .join("")}</ul>`
    : `<p class="meta">No live links.</p>`;
  return `<details class="pop share-pop"${sh.made || sh.revoked ? " open" : ""}><summary class="lift small">Share</summary>
<div class="pop-panel pop-right share-panel">
<p class="share-title">A read-only link to this dashboard, for anyone who has it: charts and numbers, never lists of rows.</p>
${made}
<form method="post" class="share-new"><label class="pick"><span>Expires</span><select name="expires">${EXPIRIES.map(([label]) => `<option${label === "30 days" ? " selected" : ""}>${label}</option>`).join("")}</select></label><button type="submit" name="action" value="share" class="press small">Make a link</button></form>
${links}
${sh.access ? `<p class="meta">With Cloudflare Access in front, add <code>/s/*</code> to the Access app's <b>Public path overrides</b>, or the link asks for a sign-in.</p>` : ""}
</div></details>`;
}

// A page seen through a share link: the dashboard alone, read-only.
function sharedShell(title: string, shared: { name: string; expiresAt: number | null }, main: string, bar: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer">
<title>${escapeHtml(title)} | d1-metrics</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap">
<script>try{const t=localStorage.getItem("d1m-theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch{}</script>
<style>${STYLES}</style>
<!--brand-->
</head>
<body class="shared-body">
<header class="shared-bar"><span class="brand"><svg class="mark" viewBox="0 0 18 18" aria-hidden="true"><rect width="18" height="18" rx="5" class="mark-tile"/><path class="mark-body" d="M4.75 5.75v6.5c0 1.1 1.9 2 4.25 2s4.25-.9 4.25-2v-6.5M4.75 9c0 1.1 1.9 2 4.25 2s4.25-.9 4.25-2"/><ellipse class="mark-top" cx="9" cy="5.75" rx="4.25" ry="1.9"/></svg><span class="brand-name">d1-metrics</span></span><span class="shared-tag">Read-only</span><span class="shared-end">${bar}</span></header>
<main class="page shared-page">
${main}
<p class="meta shared-foot">Shared from ${escapeHtml(shared.name)}${shared.expiresAt ? `. This link works until ${escapeHtml(new Date(shared.expiresAt).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }))}` : ""}. Days are UTC.</p>
</main>
<script>${SCRIPT}</script>
</body></html>`;
}

export function sharedGonePage(): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Link not available | d1-metrics</title><style>${STYLES}</style></head>
<body class="auth-body"><main class="auth"><div class="tray"><div class="plate auth-card"><h1>This link isn't available</h1><p>It may have expired, or been turned off. Ask whoever shared it for a new one.</p></div></div></main></body></html>`;
}

export function dashboardPage(p: DashboardPage): string {
  // The opening paragraph is the dashboard's headline sentence, on every page.
  const brief = p.brief ? p.brief.replace(/^<p>|<\/p>$/g, "") : "";
  const rest = p.pieces;
  // Pages as tabs. While editing, a "+" at the end adds a page, and a page
  // added here gets a "⋯" for renaming or removing it (pages from the file are
  // changed in the file). Both open small panels, no page of their own.
  const current = p.pages.find((t) => t.slug === p.page);
  const addPage = p.layout.editing
    ? `<details class="pop"><summary class="tab-tool" aria-label="Add a page" title="Add a page">+</summary>
<form method="post" class="pop-panel"><input name="title" maxlength="40" placeholder="Page name" aria-label="New page name" required><button type="submit" name="action" value="addpage" class="press small">Add page</button></form>
</details>`
    : "";
  const pageMenu =
    p.layout.editing && current?.added
      ? `<details class="pop"><summary class="tab-tool" aria-label="Page options" title="Rename or remove this page">⋯</summary>
<div class="pop-panel">
<form method="post" class="pop-row"><input type="hidden" name="page" value="${escapeHtml(current.slug)}"><input name="title" maxlength="40" value="${escapeHtml(current.title)}" aria-label="Page name" required><button type="submit" name="action" value="renamepage" class="lift small">Rename</button></form>
<form method="post"><input type="hidden" name="page" value="${escapeHtml(current.slug)}"><button type="submit" name="action" value="removepage" class="link-button danger-text" title="Its cards join the page before">Remove this page</button></form>
</div>
</details>`
      : "";
  const tabs =
    p.pages.length || addPage
      ? `<div class="tabs-wrap">${
          p.pages.length
            ? `<nav class="seg tabs" aria-label="Pages">${p.pages
                .map((t) => `<a href="${escapeHtml(t.href)}"${t.slug === p.page ? ' aria-current="page"' : ""}>${escapeHtml(t.title)}</a>`)
                .join("")}</nav>`
            : ""
        }${pageMenu}${addPage}</div>`
      : "";

  const notice =
    p.notice === "refreshed"
      ? `<p class="toast" role="status">Recounted every metric just now.</p>`
      : p.notice && "message" in p.notice
        ? `<p class="toast" role="status">${escapeHtml(p.notice.message)}</p>`
        : p.notice
        ? `<p class="toast" role="status">Recounted less than a minute ago. Try again in ${Math.round(p.notice.wait)} seconds.</p>`
        : "";

  // One slim row: pages on the left; the range, filters and editing on the right.
  const doneHref = `${p.path}${p.viewQuery ? `?${p.viewQuery}` : ""}`;
  const editTools = !p.layout.canEdit
    ? ""
    : p.layout.editing
      ? `<span class="edit-state"><span class="meta" title="Changes are saved as you go, for everyone. The dashboard file stays as it is.">Editing, saved for everyone</span>
${p.layout.stored !== null ? `<details class="pop"><summary class="lift small danger-text">Delete</summary><form method="post" class="pop-panel pop-right"><span class="meta">Deletes this dashboard and its ${p.layout.stored} metric${p.layout.stored === 1 ? "" : "s"}, with their counts.</span><button type="submit" name="action" value="deletedashboard" class="lift small danger">Delete dashboard</button></form></details>` : ""}
${p.layout.edited ? `<form method="post"><button type="submit" name="action" value="reset" class="lift small" title="Drop every change made here and go back to the dashboard file">Reset</button></form>` : ""}
<a class="press small" href="${escapeHtml(doneHref)}">Done</a></span>`
      : `${p.share ? sharePanel(p) : ""}<a class="lift small" href="${escapeHtml(`${p.path}?${p.viewQuery ? `${p.viewQuery}&` : ""}edit=1`)}">Edit layout</a>`;
  const view = `<div class="view-row">
${tabs}
<span class="view-end">
<nav class="seg" aria-label="Time range">${p.ranges
    .map((d) => `<a href="${escapeHtml(p.rangeHref(d))}"${d === p.range ? ' aria-current="true"' : ""}>${d} days</a>`)
    .join("")}</nav>
${filterControls(p)}
${editTools}
</span>
</div>`;
  const hidden =
    p.layout.editing && p.layout.hidden.length
      ? `<section class="group"><h2 class="tray-title">Hidden from this dashboard</h2><div class="tray"><ul class="hidden-cards">${p.layout.hidden
          .map(
            (h) => `<li class="plate"><span>${escapeHtml(h.name)}</span><form method="post"><input type="hidden" name="key" value="${escapeHtml(h.key)}"><button type="submit" name="action" value="show" class="lift small">Show</button></form></li>`,
          )
          .join("")}</ul></div></section>`
      : "";

  // An action on the data, not on the view: it lives in the top bar. A shared
  // view only says when it was counted.
  const counted = p.oldestRefresh ? `<span class="meta">Counted ${timeAgo(p.oldestRefresh)}</span>` : "";
  const refresh = p.shared ? counted : `<form method="post" action="/refresh" class="refresh" title="Recount every metric from your app's database">
<input type="hidden" name="back" value="${p.path}">
<input type="hidden" name="view" value="${escapeHtml(p.viewQuery)}">
${
  p.oldestRefresh
    ? `<span class="meta">Counted ${timeAgo(p.oldestRefresh)}</span>`
    : p.pieces.some((x) => x.type !== "html")
      ? `<span class="meta">Not counted yet</span>`
      : ""
}
<button type="submit" class="lift small"><svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.5v3h-3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>Refresh</button>
</form>`;

  const failing =
    p.failing > 0 && can(p.who.role, "manage_people")
      ? `<p class="toast error" role="status">${p.failing} metric${p.failing === 1 ? "" : "s"} couldn't be counted at the last refresh. <a href="/setup">See why on Setup</a></p>`
      : "";

  const main = `<section class="brief-row">
${pageHead(escapeHtml(p.dashboard.title), brief)}
${view}
</section>
${notice}
${failing}
${
  rest.some((x) => x.type !== "html")
    ? sections(rest)
    : `<p class="empty-page">${
        p.layout.editing
          ? "This page is empty. Use <b>Move</b> on a card on another page to bring it here."
          : "Nothing on this page yet."
      }</p>`
}
${hidden}`;

  if (p.shared) return sharedShell(p.dashboard.title, p.shared, main, refresh);
  return shell(p.dashboard.title, p.who, p.nav, main, "", refresh);
}

// Headings (## in the dashboard file) start a new tray; text under a heading
// sits above its tray; plates fill the trays.
function sections(pieces: Piece[]): string {
  type Section = { title: string; notes: string[]; tiles: string[]; plates: ((solo: boolean) => string)[] };
  const list: Section[] = [];
  let current: Section | null = null;
  for (const piece of pieces) {
    if (piece.type === "html" && /^<h[23]>/.test(piece.html)) {
      current = { title: piece.html.replace(/^<h[23]>|<\/h[23]>$/g, ""), notes: [], tiles: [], plates: [] };
      list.push(current);
      continue;
    }
    if (!current) {
      current = { title: "", notes: [], tiles: [], plates: [] };
      list.push(current);
    }
    if (piece.type === "plate") current.plates.push(piece.render);
    else if (piece.type === "tile") {
      // Tiles after charts start a new group, so they stay in order.
      if (current.plates.length) {
        current = { title: "", notes: [], tiles: [], plates: [] };
        list.push(current);
      }
      current.tiles.push(piece.html);
    } else if (current.plates.length || current.tiles.length) {
      // Text after plates starts a new untitled group, so it stays in order.
      current = { title: "", notes: [piece.html], tiles: [], plates: [] };
      list.push(current);
    } else current.notes.push(piece.html);
  }

  return list
    .map(
      (s) => `<section class="group">
${s.title ? `<h2 class="tray-title">${s.title}</h2>` : ""}
${s.notes.length ? `<div class="notes">${s.notes.join("")}</div>` : ""}
${s.tiles.length ? `<div class="tray"><div class="tiles">${s.tiles.join("\n")}</div></div>` : ""}
${s.plates.length ? `<div class="tray"><div class="plates">${s.plates.map((render) => render(s.plates.length === 1)).join("\n")}</div></div>` : ""}
</section>`,
    )
    .join("\n");
}

function filterControls(p: DashboardPage): string {
  if (!p.dashboard.filters.length) return "";
  const fields = p.dashboard.filters
    .map((f) => {
      const picked = p.picks.get(f.segment) ?? null;
      const values = [...new Set([...(p.options.get(f.segment) ?? []), ...(picked === null ? [] : [picked])])];
      const choices = [
        `<option value=""${picked === null ? " selected" : ""}>All</option>`,
        ...values.map((v) => `<option value="${escapeHtml(v)}"${v === picked ? " selected" : ""}>${escapeHtml(v)}</option>`),
      ].join("");
      return `<label class="pick"><span>${escapeHtml(f.label)}</span><select name="${f.segment}">${choices}</select></label>`;
    })
    .join("");
  return `<form class="filters" method="get" action="${p.path}">
<input type="hidden" name="range" value="${p.range}">
${p.page ? `<input type="hidden" name="page" value="${escapeHtml(p.page)}">` : ""}${p.layout.editing ? `<input type="hidden" name="edit" value="1">` : ""}
${fields}
<noscript><button type="submit" class="lift">Apply</button></noscript>
</form>`;
}

// ---------------------------------------------------------------- metric plates

// One metric as a single figure, with how it compares. Direction is in the
// words and the arrow, never colour alone, and stays neutral: whether "up"
// is good depends on the metric.
export function numberTile(
  metric: Metric,
  figures: TileFigures,
  refreshedAt: number | null,
  range: number,
  unfiltered: string[] = [],
  saved?: { by: string; removable: boolean },
  bar = "",
): string {
  const snapshot = metric.kind === "snapshot";
  const change = tileChange(figures, metric.kind === "snapshot" ? "snapshot" : "events", range);
  const arrow = change ? { up: "↑", down: "↓", same: "→" }[change.direction] : "";
  const label = snapshot ? "now" : `in the last ${range} days`;
  // Its own id: the same metric can also be on the page as a chart.
  return `<article class="plate tile${bar ? " editing" : ""}" id="${metric.id}-number">
${bar}
<h3>${escapeHtml(metric.name)}</h3>
${
  refreshedAt === null || figures.value === null
    ? `<p class="tile-num none">–</p><p class="tile-note">${refreshedAt === null ? "Not counted yet" : "No day recorded yet"}</p>`
    : `<p class="tile-num">${formatNumber(figures.value, metric.format)}</p>
<p class="tile-note">${label}${unfiltered.length ? `, not filtered` : ""}</p>
${change ? `<p class="tile-change ${change.direction}"><span aria-hidden="true">${arrow}</span> ${escapeHtml(change.text)}</p>` : ""}`
}
</article>`;
}

// A list: the query's rows, as read at the last refresh.
export function listCard(
  metric: Metric,
  result: ListResult | null,
  unfiltered: string[] = [],
  saved?: { by: string; removable: boolean },
  bar = "",
): string {
  const freshness = result ? `<span class="meta" title="${new Date(result.refreshedAt).toISOString()}">${timeAgo(result.refreshedAt)}</span>` : "";
  // Who saved it is on the Metrics page; removing it is in Edit layout.
  const savedNote = "";
  const body = !result
    ? `<p class="empty">Not read yet. Its rows appear after the next refresh: press Refresh, or wait for the hourly one.</p>`
    : result.rows.length === 0
      ? `<p class="empty">No rows right now.</p>`
      : `<div class="table-wrap list-table">${rowsTable(result.columns, result.rows, escapeHtml)}</div>
<p class="aside">${result.rows.length === (metric.limit ?? 10) ? `The first ${result.rows.length} rows.` : `${result.rows.length} row${result.rows.length === 1 ? "" : "s"}.`}${unfiltered.length ? ` Not filtered: the ${unfiltered.map(escapeHtml).join(" and ")} filter doesn't apply to lists.` : ""}</p>`;
  return `<article class="plate metric list-card${bar ? " editing" : ""}" id="${metric.id}">
${bar}
<header class="metric-head"><h3>${escapeHtml(metric.name)}</h3>${freshness}</header>
${metric.description ? `<p class="desc">${escapeHtml(metric.description)}</p>` : ""}
${savedNote}
${body}
</article>`;
}

export function metricPlate(
  metric: Metric,
  series: MetricSeries,
  range: number,
  unfiltered: string[] = [],
  solo = false,
  saved?: { by: string; removable: boolean },
  chart: { style: ChartStyle; canChange: boolean } = { style: "bars", canChange: false },
  bar = "",
  drill?: (day: string) => string, // editors: each day opens its rows
): string {
  const snapshot = metric.kind === "snapshot";
  // How it's drawn: editors can switch it from the card, for everyone.
  const styles: [ChartStyle, string][] = metric.groupBy
    ? [["bars", "Stacked"], ["side", "Side by side"], ["lines", "Lines"]]
    : [["bars", "Bars"], ["lines", "Line"]];
  const shown: ChartStyle = !metric.groupBy && chart.style === "side" ? "bars" : chart.style;
  const picker = chart.canChange
    ? `<form class="seg chart-pick" method="post" action="/metrics/${metric.id}/chart" aria-label="Chart style">${styles
        .map(([value, name]) => `<button type="submit" name="chart" value="${value}"${value === shown ? ' aria-current="true"' : ""}>${name}</button>`)
        .join("")}</form>`
    : "";
  // A metric saved from Explore: who saved it, and for editors a way to remove it.
  // Who saved it is on the Metrics page; showing it as a number or removing
  // it is in Edit layout, so cards stay quiet.
  const savedNote = "";
  const name = `${escapeHtml(metric.name)}${snapshot ? "" : " per day"}`;
  const description = metric.description ? `<p class="desc">${escapeHtml(metric.description)}</p>` : "";

  if (series.refreshedAt === null) {
    return `<article class="plate metric${bar ? " editing" : ""}" id="${metric.id}">
${bar}
<header class="metric-head"><h3>${name}</h3></header>
${description}
${savedNote}
<p class="empty">Not counted yet. Refresh now, or it fills in at the next hourly refresh.</p>
</article>`;
  }

  const { rows, recorded } = series;
  const stacks = metric.groupBy ? breakdown(series) : [];
  // Events add up over the range. A snapshot's headline is its latest value.
  const latest = recorded.lastIndexOf(true);
  const headline = snapshot ? (latest >= 0 ? rows[latest]!.value : 0) : rows.reduce((sum, r) => sum + r.value, 0);
  const groupValue = (values: number[]) =>
    snapshot ? (latest >= 0 ? values[latest]! : 0) : values.reduce((a, b) => a + b, 0);
  const firstRecorded = recorded.indexOf(true);

  const freshness = series.current
    ? `<span class="meta" title="${new Date(series.refreshedAt).toISOString()}">${timeAgo(series.refreshedAt)}</span>`
    : `<span class="meta warn">Query changed: old numbers until the next refresh</span>`;
  const unit = snapshot
    ? `now${firstRecorded > 0 ? `, tracked since ${formatDay(rows[firstRecorded]!.day)}` : ""}`
    : `in the last ${range} days`;

  const legend = stacks.length
    ? `<ul class="legend" aria-label="${escapeHtml(metric.name)} by ${escapeHtml(metric.groupBy!)}">${stacks
        .map(
          (s) =>
            `<li><span class="swatch" style="background:${s.color}"></span>${escapeHtml(s.name)}<b>${formatNumber(groupValue(s.values), metric.format)}</b></li>`,
        )
        .join("")}</ul>`
    : "";

  const head = stacks.length
    ? `<th>Day</th>${stacks.map((s) => `<th>${escapeHtml(s.name)}</th>`).join("")}<th>Total</th>`
    : `<th>Day</th><th>${escapeHtml(metric.name)}</th>`;
  const tableRows = rows
    .map((r, i) =>
      recorded[i]
        ? `<tr><td>${drill && r.value > 0 ? `<a href="${escapeHtml(drill(r.day))}">${formatDay(r.day)}</a>` : formatDay(r.day)}</td>${stacks.map((s) => `<td>${formatNumber(s.values[i]!, metric.format)}</td>`).join("")}<td>${formatNumber(r.value, metric.format)}</td></tr>`
        : `<tr><td>${formatDay(r.day)}</td><td colspan="${stacks.length + 1}" class="none">not recorded</td></tr>`,
    )
    .reverse() // newest first
    .join("");

  // Chart or table, for whoever is looking (the page's script; without it,
  // the Table link below still works).
  const viewSwitch = `<span class="view-switch" role="group" aria-label="Show as">
<button type="button" data-show="chart" aria-pressed="true" title="Chart" aria-label="Show as chart">${ICON_CHART}</button>
<button type="button" data-show="table" aria-pressed="false" title="Table" aria-label="Show as table">${ICON_TABLE}</button>
</span>`;

  return `<article class="plate metric${bar ? " editing" : ""}" id="${metric.id}" data-switch>
${bar}
<header class="metric-head"><h3>${name}</h3><span class="head-end">${freshness}${viewSwitch}</span></header>
${description}
${savedNote}
${(() => {
  // No style switch until there's a chart to style. With a legend it sits
  // beside it; without one, beside the number, so no row is left half empty.
  const drawn = !(snapshot && recorded.filter(Boolean).length < 2);
  const pick = drawn ? picker : "";
  const figure = `<p class="figure"><span class="num">${formatNumber(headline, metric.format)}</span><span class="unit">${unit}</span></p>`;
  const notFiltered = unfiltered.length ? `<p class="aside">Not filtered: the ${unfiltered.map(escapeHtml).join(" and ")} filter doesn't apply to this metric.</p>` : "";
  return legend
    ? `${figure}\n${notFiltered}\n<div class="chart-row">${legend}${pick}</div>`
    : `<div class="figure-row">${figure}${pick}</div>\n${notFiltered}`;
})()}
${
  // A snapshot needs two days before there's a trend to draw.
  snapshot && recorded.filter(Boolean).length < 2
    ? `<p class="aside">The chart appears once there's a second day of history.</p>`
    : `<div class="plot">
${columnChart(rows, metric.name, stacks, recorded, metric.format, undefined, shown, drill)}
${columnChart(rows, metric.name, stacks, recorded, metric.format, 1440, shown, drill)}
<div class="tooltip" hidden></div>
</div>`
}
<details class="table-toggle">
<summary>Table</summary>
<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${tableRows}</tbody></table></div>
</details>
</article>`;
}

// Up to five groups get their own colour, largest first (they stack from the
// bottom in that order); any beyond that are added up as "Other".
const MAX_COLOURS = 5;

function breakdown(series: MetricSeries): Stack[] {
  const groups = series.groups.filter((g) => g.total > 0);
  const shown = groups.length > MAX_COLOURS ? groups.slice(0, MAX_COLOURS - 1) : groups;
  const rest = groups.slice(shown.length);
  const stacks: Stack[] = shown.map((g, i) => ({ name: g.name, color: `var(--series-${i + 1})`, values: g.values }));
  if (rest.length) {
    stacks.push({
      name: `Other (${rest.length})`,
      color: "var(--series-other)",
      values: series.rows.map((_, i) => rest.reduce((sum, g) => sum + g.values[i]!, 0)),
    });
  }
  return stacks;
}

export function timeAgo(time: number): string {
  const minutes = Math.round((Date.now() - time) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  return `${Math.round(hours / 24)} days ago`;
}

// ---------------------------------------------------------------- metrics

export interface MetricRow {
  metric: Metric;
  dashboard: { slug: string; title: string } | null;
  savedBy: string | null; // null: a file in the repo
}

export interface ImportOutcome {
  problems: string[];
  results: { file: string; id: string | null; added: boolean; existing?: boolean; message: string }[];
}

// Every metric, where it sits and where it came from, with export and import.
export function metricsPage(
  who: Person,
  nav: Nav,
  rows: MetricRow[],
  dashboards: { slug: string; title: string }[],
  outcome: ImportOutcome | null,
): string {
  const href = (r: MetricRow) => (r.dashboard ? `${r.dashboard.slug === "main" ? "/" : `/d/${r.dashboard.slug}`}#${r.metric.id}` : null);
  const table = rows
    .map((r) => {
      const link = href(r);
      return `<tr>
<td>${link ? `<a href="${escapeHtml(link)}">${escapeHtml(r.metric.name)}</a>` : escapeHtml(r.metric.name)}<span class="metric-id">${escapeHtml(r.metric.id)}</span></td>
<td>${r.dashboard ? escapeHtml(r.dashboard.title) : `<span class="none">not on a dashboard</span>`}</td>
<td>${r.metric.kind === "list" ? `List of up to ${r.metric.limit ?? 10} rows` : r.metric.kind === "snapshot" ? "Snapshot" : "Per day"}${r.metric.groupBy ? `, split by ${escapeHtml(r.metric.groupBy)}` : ""}</td>
<td>${r.savedBy ? `Saved by ${escapeHtml(r.savedBy)}` : "File in the repo"}</td>
</tr>`;
    })
    .join("");

  const results = outcome
    ? `${outcome.problems.map((p) => `<p class="toast error" role="alert">${escapeHtml(p)}</p>`).join("")}
${
  outcome.results.length
    ? `<ul class="import-results" role="status">${outcome.results
        .filter((r) => !r.existing)
        .map((r) => `<li class="${r.added ? "added" : "skipped"}"><span class="check-mark" aria-hidden="true">${r.added ? CHECK_ICON : ALERT_ICON}</span><span><b>${escapeHtml(r.file)}</b> ${escapeHtml(r.message)}</span></li>`)
        .join("")}${(() => {
        const here = outcome.results.filter((r) => r.existing);
        return here.length
          ? `<li class="existing"><span class="check-mark" aria-hidden="true">${OPTIONAL_ICON}</span><span><b>${here.length} already here</b> Skipped, since a metric with the same ID exists: ${here.map((r) => escapeHtml(r.id ?? r.file)).join(", ")}.</span></li>`
          : "";
      })()}</ul>`
    : ""
}`
    : "";

  const main = `${pageHead("Metrics", "Every metric, where it's shown and where it came from. Move them between d1-metrics, or into your repo, as files.")}
<section class="group"><h2 class="tray-title">Import</h2>
<div class="tray"><form class="plate import-form" method="post" action="/metrics" enctype="multipart/form-data">
<label class="file-pick"><span>Metric files</span><input type="file" name="files" accept=".sql,.zip" multiple required></label>
<label class="pick">Put them on<select name="dashboard"><option value="">the dashboard each file names</option>${dashboards
    .map((d) => `<option value="${escapeHtml(d.slug)}">${escapeHtml(d.title)}</option>`)
    .join("")}</select></label>
<button type="submit" class="press">Import</button>
<p class="meta">.sql metric files, or a .zip of them, such as an export. Each is checked like Save as metric: read-only, the build's rules, and its columns on your database. Then it's counted.</p>
</form>
${results}
</div></section>
<section class="group"><h2 class="tray-title">All metrics</h2>
<div class="tray"><div class="plate metrics-list">
<div class="list-actions"><span class="meta">${rows.length} metric${rows.length === 1 ? "" : "s"}</span><a class="lift small" href="/metrics/export.zip" download>Download all as a zip</a></div>
<div class="table-wrap"><table class="result"><thead><tr><th>Metric</th><th>Dashboard</th><th>Counts</th><th>From</th></tr></thead><tbody>${table}</tbody></table></div>
</div></div></section>`;
  return shell("Metrics", who, nav, main);
}

// ---------------------------------------------------------------- data model

const SOURCE_LABEL: Record<LinkSource, string> = {
  declared: "In your schema",
  confirmed: "Confirmed",
  added: "Added here",
  suggested: "Suggested",
};

// How your tables connect: what the visual builder joins along.
export function modelPage(
  who: Person,
  nav: Nav,
  model: { links: ModelLink[]; rejected: Link[] },
  tables: { name: string; columns: string[] }[],
  sourceName: string | null,
  notice: string | null,
): string {
  const key = (l: Link) => `${l.from.table}.${l.from.column}->${l.to.table}.${l.to.column}`;
  const end = (e: { table: string; column: string }) => `<span class="link-end"><b>${escapeHtml(e.table)}</b>.${escapeHtml(e.column)}</span>`;
  const act = (k: string, action: string, label: string, style = "lift") =>
    `<form method="post"><input type="hidden" name="key" value="${escapeHtml(k)}"><button type="submit" name="action" value="${action}" class="${style === "quiet" ? "link-button" : `${style} small`}">${label}</button></form>`;
  const suggested = model.links.filter((l) => l.source === "suggested");
  const settled = model.links.filter((l) => l.source !== "suggested");
  const count = (s: LinkSource) => settled.filter((l) => l.source === s).length;

  const summary = `${settled.length} link${settled.length === 1 ? "" : "s"} between ${tables.length} tables${sourceName ? ` in ${escapeHtml(sourceName)}` : ""}: ${count("declared")} from your schema, ${count("confirmed")} confirmed, ${count("added")} added here.${
    suggested.length ? ` ${suggested.length} suggestion${suggested.length === 1 ? "" : "s"} to check.` : ""
  }`;

  const suggestions = suggested.length
    ? `<section class="group"><h2 class="tray-title">Suggestions to check</h2>
<div class="tray"><ul class="links">${suggested
        .map(
          (l) => `<li class="plate link-row">${end(l.from)}<span class="arrow" aria-label="points to">→</span>${end(l.to)}
<span class="meta">Guessed from the column's name</span>
<span class="link-actions">${act(key(l), "confirm", "Confirm", "press")}${act(key(l), "reject", "Not a link")}</span></li>`,
        )
        .join("")}</ul></div></section>`
    : "";

  const rows = settled
    .map(
      (l) => `<tr><td>${end(l.from)}</td><td><span class="arrow" aria-hidden="true">→</span> ${end(l.to)}</td><td><span class="source ${l.source}">${SOURCE_LABEL[l.source]}</span></td><td class="row-action">${
        l.source === "added" ? act(key(l), "remove", "Remove") : l.source === "confirmed" ? act(key(l), "remove", "Undo") : act(key(l), "reject", "Not a link", "quiet")
      }</td></tr>`,
    )
    .join("");
  const all = `<section class="group"><h2 class="tray-title">Links</h2>
<div class="tray"><div class="plate links-list">${
    settled.length
      ? `<div class="table-wrap"><table class="result"><thead><tr><th>From</th><th>Points to</th><th>Where it comes from</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
      : `<p class="empty">No links yet. Confirm the suggestions above, or add one below.</p>`
  }</div></div></section>`;

  const aside = model.rejected.length
    ? `<section class="group"><h2 class="tray-title">Set aside</h2>
<div class="tray"><ul class="links">${model.rejected
        .map((l) => `<li class="plate link-row">${end(l.from)}<span class="arrow">→</span>${end(l.to)}<span class="link-actions">${act(key(l), "restore", "Bring back")}</span></li>`)
        .join("")}</ul></div></section>`
    : "";

  const options = tables
    .map((t) => `<optgroup label="${escapeHtml(t.name)}">${t.columns.map((c) => `<option value="${escapeHtml(`${t.name}.${c}`)}">${escapeHtml(`${t.name}.${c}`)}</option>`).join("")}</optgroup>`)
    .join("");
  const add = `<section class="group"><h2 class="tray-title">Add a link</h2>
<div class="tray"><form method="post" class="plate add-link">
<label class="pick">From<select name="from" required>${options}</select></label>
<span class="arrow" aria-hidden="true">→</span>
<label class="pick">Points to<select name="to" required>${options}</select></label>
<button type="submit" name="action" value="add" class="press small">Add link</button>
<p class="meta">For a link your schema doesn't declare and the names don't give away, like a column called <code>author</code> holding a user's id.</p>
</form></div></section>`;

  const main = `${pageHead("Data model", "How your tables connect. The visual builder joins along these links, so nobody has to write a JOIN.")}
${notice ? `<p class="toast" role="status">${escapeHtml(notice)}</p>` : ""}
<p class="model-summary">${summary}</p>
${suggestions}
${all}
${aside}
${add}`;
  return shell("Data model", who, nav, main);
}

// ---------------------------------------------------------------- builder

export interface BuilderView {
  tables: string[];
  choice: Choice;
  options: Options | null;
  name: string;
  suggested: string; // the name the choices suggest, to tell it from a typed one
  sql: string | null; // what the choices make, once a table is picked
  problems: string[];
  preview: string; // the preview and Add to dashboard, once previewed
  suggestions: number; // data-model suggestions not yet confirmed
}

// A metric from menus: the builder writes the SQL.
export function builderPage(who: Person, nav: Nav, v: BuilderView): string {
  const opt = (value: string, label: string, picked: string) =>
    `<option value="${escapeHtml(value)}"${value === picked ? " selected" : ""}>${escapeHtml(label)}</option>`;
  const c = v.choice;
  const o = v.options;
  const filterRow = (i: number) => {
    const f = c.filters[i] ?? { column: "", op: "is", value: "" };
    return `<div class="filter-row">
<select name="f${i}c" aria-label="Filter column ${i + 1}">${opt("", "any column", f.column)}${(o?.filterColumns ?? []).map((x) => opt(x, x, f.column)).join("")}</select>
<select name="f${i}o" aria-label="Filter test ${i + 1}">${FILTER_OPS.map(([value, label]) => opt(value, label, f.op)).join("")}</select>
<input name="f${i}v" value="${escapeHtml(f.value)}" placeholder="value" aria-label="Filter value ${i + 1}">
</div>`;
  };
  const form = `<form class="plate builder" method="get" action="/build">
<div class="build-row">
<label class="field">Count<select name="measure">${opt("", "rows", c.measure)}${(o?.numbers ?? []).map((x) => opt(x, `the total of ${x}`, c.measure)).join("")}</select></label>
<label class="field">of<select name="table" data-refresh>${opt("", "pick a table", c.table)}${v.tables.map((t) => opt(t, t, c.table)).join("")}</select></label>
${
  o
    ? `<label class="field">when<select name="time">${(o.times ?? []).map((x) => opt(x, `per day, by ${x}`, c.time)).join("")}${opt("", "how it stands now (snapshot)", c.time)}</select></label>
<label class="field">split by<select name="split">${opt("", "nothing", c.split)}${o.splits.map((x) => opt(x.value, x.label, c.split)).join("")}</select></label>`
    : ""
}
</div>
${
  o
    ? `<fieldset class="build-filters"><legend>Only where</legend>${filterRow(0)}${filterRow(1)}</fieldset>
<div class="build-row">
<label class="field grow">Name<input name="name" value="${escapeHtml(v.name)}" maxlength="80"></label>
<input type="hidden" name="autoname" value="${escapeHtml(v.suggested)}">
<button type="submit" name="preview" value="1" class="press">Preview metric</button>
<noscript><button type="submit" class="lift">Update choices</button></noscript>
</div>
${v.suggestions ? `<p class="meta">Splits through other tables use the <a href="/model">data model</a>'s links. ${v.suggestions} suggested link${v.suggestions === 1 ? " is" : "s are"} waiting to be confirmed there.</p>` : ""}`
    : `<p class="meta">Start with the table whose rows you want to count, like signups or orders.</p>`
}
</form>`;
  const problems = v.problems.length ? `<ul class="problems" role="alert">${v.problems.map((p) => `<li>${escapeHtml(p)}</li>`).join("")}</ul>` : "";
  const sql = v.sql ? `<details class="plate show-sql"><summary>Show the SQL it writes</summary><pre>${escapeHtml(v.sql)}</pre></details>` : "";
  const main = `${pageHead("New metric", "Pick what to count from menus; d1-metrics writes the query. Prefer to write it yourself? Use SQL.")}
<section class="group"><div class="tray">${form}</div></section>
${problems}
${sql}
${v.preview ? `<section class="group save-panel">${v.preview}</section>` : ""}`;
  return shell("New metric", who, nav, main, BUILDER_SCRIPT);
}

// Changing a menu updates the choices after it; typing doesn't.
const BUILDER_SCRIPT = `
for (const s of document.querySelectorAll("form.builder select")) {
  s.addEventListener("change", () => {
    const form = s.form;
    // A new table starts its choices over.
    if (s.name === "table") for (const other of form.querySelectorAll("select:not([name=table]), input")) other.value = "";
    form.requestSubmit();
  });
}
`;

// ---------------------------------------------------------------- drill-down

export interface DrillView {
  metric: Metric;
  day: string;
  group: string | null;
  groups: { key: string; value: number }[]; // the day's groups, from the counts
  total: number | null; // the day's count, as the dashboard has it
  columns: string[];
  rows: unknown[][];
  more: boolean;
  problem: string | null;
  back: string; // the dashboard as it was
  href: (group: string | null) => string;
  filtered: string | null; // the filter applied, if any ("Workspaces: real")
  whole: string | null; // the table, when rows come back whole
  offered: string[]; // columns the picker offers (never secrets)
  picked: boolean; // a pick narrows what's shown
  secret: number; // columns left out as possible secrets
}

// Which columns the drill shows, saved per metric for everyone.
function columnPicker(d: DrillView): string {
  if (d.offered.length < 2) return "";
  const on = new Set(d.columns);
  const boxes = d.offered
    .map((c) => `<label><input type="checkbox" name="column" value="${escapeHtml(c)}"${on.has(c) ? " checked" : ""}> <code>${escapeHtml(c)}</code></label>`)
    .join("");
  return `<details class="drill-cols"><summary class="lift small">Columns <span class="meta">${d.columns.length} of ${d.offered.length}</span></summary>
<form method="post" class="drill-cols-menu">
<div class="drill-cols-list">${boxes}</div>
<div class="drill-cols-actions"><button type="submit" class="press small">Show these</button>${d.picked ? `<button type="submit" name="action" value="reset" class="lift small">Show all</button>` : ""}</div>
<p class="meta">Saved for this metric, for everyone who drills into it.</p>
</form></details>`;
}

// The rows behind one day of a metric.
export function drillPage(who: Person, nav: Nav, d: DrillView): string {
  const when = formatDay(d.day);
  const chips = d.groups.length
    ? `<nav class="seg drill-groups" aria-label="Groups">${[{ key: null as string | null, label: "All", value: d.total }, ...d.groups.map((g) => ({ key: g.key, label: g.key || "(none)", value: g.value }))]
        .map((g) => `<a href="${escapeHtml(d.href(g.key))}"${g.key === d.group ? ' aria-current="true"' : ""}>${escapeHtml(g.label)}${g.value !== null ? ` <b>${formatNumber(g.value, d.metric.format)}</b>` : ""}</a>`)
        .join("")}</nav>`
    : "";
  const body = d.problem
    ? `<div class="result-error" role="alert">${escapeHtml(d.problem)}</div>`
    : d.rows.length === 0
      ? `<p class="empty">No rows for this day${d.group !== null ? " in this group" : ""}.</p>`
      : `<p class="meta">${d.more ? `The newest ${DRILL_LIMIT} rows` : `${formatNumber(d.rows.length)} row${d.rows.length === 1 ? "" : "s"}`}, newest first${d.whole ? `, from ${escapeHtml(d.whole)}` : ", with the columns the metric's query returns"}.${d.secret ? ` ${d.secret === 1 ? "One column that may hold a secret is" : `${d.secret} columns that may hold secrets are`} left out.` : ""}</p>
<div class="table-wrap drill-table">${rowsTable(d.columns, d.rows, escapeHtml)}</div>`;
  const main = `${pageHead(`${escapeHtml(d.metric.name)}: ${escapeHtml(when)}`, `${d.total !== null ? `${formatNumber(d.total, d.metric.format)} on the dashboard for this day. ` : ""}${d.filtered ? `Filtered to ${escapeHtml(d.filtered)}. ` : ""}Read from your app's database just now.`)}
<div class="drill-bar"><a class="lift small" href="${escapeHtml(d.back)}">← Back to the dashboard</a>${chips}${columnPicker(d)}</div>
<section class="group"><div class="tray"><div class="plate drill">${body}</div></div></section>`;
  return shell(`${d.metric.name}: ${when}`, who, nav, main);
}

// ---------------------------------------------------------------- dashboards

export interface DashboardCard {
  title: string;
  href: string;
  brief: string; // its opening sentence, plain text
  metrics: number;
  from: string; // "File in the repo" or "Made here by …"
  current: boolean; // the one visited last
}

// Every dashboard, as cards, and a way to make another.
export function dashboardsPage(who: Person, nav: Nav, cards: DashboardCard[], canMake: boolean): string {
  const list = cards
    .map(
      (c) => `<a class="plate dash-card" href="${escapeHtml(c.href)}">
<span class="dash-card-head">${ICON_DASHBOARD}<b>${escapeHtml(c.title)}</b>${c.current ? `<span class="meta">last opened</span>` : ""}</span>
${c.brief ? `<span class="dash-card-brief">${escapeHtml(c.brief)}</span>` : ""}
<span class="meta">${c.metrics} metric${c.metrics === 1 ? "" : "s"} · ${escapeHtml(c.from)}</span>
</a>`,
    )
    .join("");
  const add = canMake ? `<a class="plate dash-card dash-new" href="/starter">${ICON_PLUS}<b>New dashboard</b><span class="meta">From a template, or from your tables</span></a>` : "";
  const main = `${pageHead("All dashboards", "Open one to make it the selected dashboard: the switcher and Dashboards in the sidebar go to it.")}
<section class="group"><div class="tray"><div class="dash-cards">${list}${add}</div></div></section>`;
  return shell("All dashboards", who, nav, main);
}

// ---------------------------------------------------------------- starter

export interface TemplateCard {
  id: string;
  title: string;
  blurb: string;
  picture: string; // inline SVG, drawn by templates.ts
  fits: number; // charts your tables can count
  of: number | null; // out of how many; null for "From your tables"
}

// New dashboard: pick a template. Each card says how much of it your tables fit.
export function templateGallery(who: Person, nav: Nav, v: { database: string | null; cards: TemplateCard[]; problem: string | null }): string {
  const fit = (c: TemplateCard) =>
    c.fits === 0
      ? `<span class="tpl-fit none">No matching tables</span>`
      : c.of === null || c.fits >= c.of
        ? `<span class="tpl-fit ok">${c.fits} chart${c.fits === 1 ? "" : "s"} ready</span>`
        : `<span class="tpl-fit part">${c.fits} of ${c.of} charts fit</span>`;
  const cards = v.cards
    .map(
      (c) => `<a class="tpl${c.fits ? "" : " tpl-none"}" href="/starter?template=${escapeHtml(c.id)}">
<div class="tpl-art">${c.picture}</div>
<div class="tpl-body"><h3>${escapeHtml(c.title)}</h3><p>${escapeHtml(c.blurb)}</p>${fit(c)}</div>
</a>`,
    )
    .join("");
  const main = `${pageHead("New dashboard", `Start from a template${v.database ? `, matched to the tables in ${escapeHtml(v.database)}` : ""}. You pick the charts next.`)}
${v.problem ? `<p class="toast error" role="alert">${escapeHtml(v.problem)}</p>` : ""}
<section class="tpl-grid" aria-label="Templates">${cards}</section>`;
  return shell("New dashboard", who, nav, main);
}

export interface StarterView {
  template: { id: string; title: string; blurb: string; picture: string; auto: boolean };
  title: string;
  database: string | null;
  proposals: { id: string; name: string; table: string; time: string; split: string; sum?: string; unit: string | null; reason: string | null }[];
  missing: { name: string; hint: string }[];
  problem: string | null;
}

// One template, matched: tick the charts and make the dashboard.
export function starterPage(who: Person, nav: Nav, v: StarterView): string {
  const usable = v.proposals.filter((p) => p.unit);
  const what = (p: StarterView["proposals"][number]) =>
    `${p.sum ? `<code>${escapeHtml(p.sum)}</code> added up` : "New rows"} in <code>${escapeHtml(p.table)}</code> per day, by <code>${escapeHtml(p.time)}</code>${p.split ? `, split by <code>${escapeHtml(p.split)}</code>` : ""}`;
  const rows = v.proposals
    .map(
      (p) => `<li class="starter-item${p.unit ? "" : " off"}"><label>
<input type="checkbox" name="pick" value="${escapeHtml(p.id)}"${p.unit ? " checked" : " disabled"}>
<span class="starter-text"><b>${escapeHtml(p.name)}</b><span class="meta">${p.unit ? what(p) : escapeHtml(p.reason ?? "")}</span></span>
</label>${p.unit ? `<input type="hidden" name="unit:${escapeHtml(p.id)}" value="${escapeHtml(p.unit)}">` : ""}</li>`,
    )
    .join("");
  const missing = v.missing
    .map(
      (m) => `<li class="starter-item off"><label><input type="checkbox" disabled>
<span class="starter-text"><b>${escapeHtml(m.name)}</b><span class="meta">Needs ${escapeHtml(m.hint)}.</span></span></label></li>`,
    )
    .join("");
  const body = !v.proposals.length
    ? `<p class="empty-page">${
        v.template.auto
          ? `No table in ${v.database ? escapeHtml(v.database) : "this database"} records when its rows were made (a column like <code>created_at</code>), so there's nothing to chart per day.`
          : `None of this template's charts fit the tables in ${v.database ? escapeHtml(v.database) : "this database"}.`
      } <a href="/starter">Pick another template</a>, or use New metric.</p>${missing ? `<div class="tray"><ul class="plate starter-list starter">${missing}</ul></div>` : ""}`
    : `<form method="post" class="tray"><div class="plate starter">
<input type="hidden" name="template" value="${escapeHtml(v.template.id)}">
<label class="starter-title">Name <input name="title" value="${escapeHtml(v.title)}" maxlength="40" required></label>
<ul class="starter-list">${rows}${missing}</ul>
<div class="starter-actions"><button type="submit" class="press"${usable.length ? "" : " disabled"}>Make the dashboard</button>
<span class="meta">Counting reads each picked table once now; after that, the hourly refresh. Rows read show on Setup.</span></div>
</div></form>`;
  const main = `<div class="tpl-head">
<div>${pageHead(escapeHtml(v.template.title), `${escapeHtml(v.template.blurb)}${v.database ? ` Matched to ${escapeHtml(v.database)}.` : ""}`)}
<a class="lift small" href="/starter">← All templates</a></div>
<div class="tpl-art tpl-art-head">${v.template.picture}</div>
</div>
${v.problem ? `<p class="toast error" role="alert">${escapeHtml(v.problem)}</p>` : ""}
<section class="group">${body}</section>`;
  return shell(v.template.title, who, nav, main);
}

// ---------------------------------------------------------------- connect

export interface ConnectView {
  origin: string;
  tokens: { id: string; name: string; hint: string; createdAt: number; lastUsedAt: number | null }[];
  apps: { id: string; name: string; createdAt: number; lastUsedAt: number | null }[]; // connected with OAuth (passkey sign-in)
  made: string | null; // a token just made: shown this once
  notice: { error?: string; done?: string };
  role: Role;
  admin: boolean;
  access: boolean; // Cloudflare Access is in front: it signs AI apps in
}

// Tokens for AI clients, and how to plug one in.
export function connectPage(who: Person, nav: Nav, v: ConnectView): string {
  const url = `${v.origin}/mcp`;
  const token = v.made ?? "YOUR_TOKEN";
  const snippets: [string, string, string, "shell" | "json"][] = [
    ["claude-code", "Claude Code", `claude mcp add --transport http d1-metrics ${url} --header "Authorization: Bearer ${token}"`, "shell"],
    ["cursor", "Cursor (~/.cursor/mcp.json)", JSON.stringify({ mcpServers: { "d1-metrics": { url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2), "json"],
    [
      "desktop",
      "Claude Desktop (claude_desktop_config.json)",
      JSON.stringify({ mcpServers: { "d1-metrics": { command: "npx", args: ["mcp-remote", url, "--header", "Authorization:${AUTH}"], env: { AUTH: `Bearer ${token}` } } } }, null, 2),
      "json",
    ],
  ];
  const reach =
    v.role === "viewer"
      ? "As a viewer, your AI client can read dashboards and their numbers."
      : "As an editor or admin, your AI client can also look at tables, run read-only queries and open a day's rows, like the SQL page. Each query is logged and counts on Setup's meter.";
  const made = v.made
    ? `<div class="plate token-made" role="status">
<p><b>Your new token.</b> Copy it now: d1-metrics keeps only a fingerprint of it, so it can't be shown again.</p>
<div class="copy-row"><code id="new-token">${escapeHtml(v.made)}</code><button type="button" class="press small" data-copy="new-token">Copy</button></div>
</div>`
    : "";
  const list = v.tokens.length
    ? `<ul class="token-list">${v.tokens
        .map(
          (t) => `<li><span class="token-name"><b>${escapeHtml(t.name)}</b><span class="meta">…${escapeHtml(t.hint)} · made ${timeAgo(t.createdAt)} · ${t.lastUsedAt ? `used ${timeAgo(t.lastUsedAt)}` : "not used yet"}</span></span>
<form method="post"><input type="hidden" name="id" value="${escapeHtml(t.id)}"><button type="submit" name="action" value="revoke" class="lift small danger">Revoke</button></form></li>`,
        )
        .join("")}</ul>`
    : `<p class="meta">No tokens yet.</p>`;
  // With Access in front, Access signs AI apps in (Managed OAuth): no tokens.
  const signIn = [
    ["claude-code-oauth", "Claude Code", `claude mcp add --transport http d1-metrics ${url}`, "shell"],
    ["cursor-oauth", "Cursor (~/.cursor/mcp.json)", JSON.stringify({ mcpServers: { "d1-metrics": { url } } }, null, 2), "json"],
  ] as [string, string, string, "shell" | "json"][];
  const snippet = ([id, label, code, kind]: [string, string, string, "shell" | "json"]) =>
    `<div class="snippet"><div class="snippet-head"><b>${escapeHtml(label)}</b><button type="button" class="lift small" data-copy="snip-${id}">Copy</button></div><pre id="snip-${id}">${kind === "json" ? highlightJson(code) : highlightShell(code)}</pre></div>`;
  const tokens = `${made}
<div class="tray"><div class="plate connect">
${list}
<form method="post" class="token-new"><input name="name" maxlength="40" placeholder="Name it, like Claude Code on my laptop" aria-label="Token name" required><button type="submit" name="action" value="create" class="press small">Make a token</button></form>
<p class="meta">A token acts as you, with your role. If your role changes, it follows; if you're removed, it stops working.</p>
<p class="meta">The server is <code>${escapeHtml(url)}</code>.${v.made ? " These already hold your new token." : " Put your token where it says YOUR_TOKEN."}</p>
${snippets.map(snippet).join("")}
</div></div>`;
  const main = `${pageHead("Connect an AI client", `Ask Claude, Cursor or any MCP client about your metrics, with the same numbers as the dashboards. ${reach}`)}
${v.notice.error ? `<p class="toast error" role="alert">${escapeHtml(v.notice.error)}</p>` : v.notice.done ? `<p class="toast" role="status">${escapeHtml(v.notice.done)}</p>` : ""}
${
  v.access
    ? `<section class="group"><h2 class="tray-title">Add d1-metrics to your client</h2>
<div class="tray"><div class="plate connect">
<p>Paste this address into your client. The first time, it opens Cloudflare's sign-in, the same one you use here; then it's connected as you.</p>
<div class="copy-row"><code id="mcp-url">${escapeHtml(url)}</code><button type="button" class="press small" data-copy="mcp-url">Copy</button></div>
<p class="meta"><b>Claude</b> (web, desktop, mobile): Settings → Connectors → Add custom connector.</p>
${signIn.map(snippet).join("")}
</div></div></section>
${
  v.admin
    ? `<section class="group"><h2 class="tray-title">Once, for admins: one switch in Cloudflare</h2>
<div class="tray"><div class="plate connect">
<p>Let AI apps sign in through Cloudflare Access the way browsers do:</p>
<ol class="steps">
<li><b>Zero Trust → Access controls → Applications</b>, then <b>Edit</b> on the app for <code>${escapeHtml(new URL(v.origin).host)}</code>.</li>
<li><b>Advanced settings → Managed OAuth</b>: turn it on, and <b>Save</b>.</li>
</ol>
<p class="meta">Nothing is opened up: every request still comes through Access, signed in, with the same people and policies. Until it's on, clients get a "couldn't find an MCP server" error.</p>
</div></div></section>`
    : ""
}
<details class="group tokens-other"${v.made || v.notice.done || v.notice.error ? " open" : ""}><summary class="tray-title">Personal tokens, for clients outside Cloudflare Access</summary>
${tokens}
</details>`
    : `<section class="group"><h2 class="tray-title">Claude (web, desktop and mobile)</h2>
<div class="tray"><div class="plate connect">
<p>In Claude, open <b>Settings → Connectors → Add custom connector</b> and paste this address. Claude opens a page here to sign you in with your passkey; approve it, and you're connected. No token needed. Claude Code and Cursor can sign in the same way.</p>
<div class="copy-row"><code id="mcp-url">${escapeHtml(url)}</code><button type="button" class="press small" data-copy="mcp-url">Copy</button></div>
${
  v.apps.length
    ? `<ul class="token-list">${v.apps
        .map(
          (a) => `<li><span class="token-name"><b>${escapeHtml(a.name)}</b><span class="meta">connected ${timeAgo(a.createdAt)} · ${a.lastUsedAt ? `used ${timeAgo(a.lastUsedAt)}` : "not used yet"}</span></span>
<form method="post"><input type="hidden" name="id" value="${escapeHtml(a.id)}"><button type="submit" name="action" value="disconnect" class="lift small danger">Disconnect</button></form></li>`,
        )
        .join("")}</ul>`
    : ""
}
</div></div></section>
<section class="group"><h2 class="tray-title">Personal tokens, for other clients</h2>${tokens}</section>`
}`;
  return shell("Connect an AI client", who, nav, main, CONNECT_SCRIPT);
}

// An AI app asks to connect (OAuth): who's asking, what it could read, and
// where it goes back to. Approving sends it back with a one-time code.
export function authorizePage(
  who: Person,
  nav: Nav,
  v: { problem: string } | { app: string; returnsTo: string; role: Role; fields: [string, string][] },
): string {
  if ("problem" in v) {
    return shell("Connect an app", who, nav, `${pageHead("Can't connect this app", escapeHtml(v.problem))}<p><a class="lift small" href="/connect">Connect AI</a></p>`);
  }
  const can = [
    "List your dashboards and metrics",
    "Read their numbers per day, as the dashboards show them",
    ...(v.role === "viewer" ? [] : ["Look at your app's tables, run read-only queries and open a day's rows, like the SQL page (logged, and counted on Setup's meter)"]),
  ];
  const hidden = v.fields.map(([k, val]) => `<input type="hidden" name="${escapeHtml(k)}" value="${escapeHtml(val)}">`).join("");
  const main = `<div class="consent tray"><div class="plate">
<h1>Connect ${escapeHtml(v.app)}?</h1>
<p>It will read your metrics as you, <b>${escapeHtml(who.email)}</b> (${ROLE_NAMES[v.role].toLowerCase()}). It could:</p>
<ul>${can.map((c) => `<li>${escapeHtml(c)}</li>`).join("")}</ul>
<p class="meta">It can't change anything. Afterwards it goes back to <b>${escapeHtml(v.returnsTo)}</b>. Disconnect it any time on Connect AI.</p>
<form method="post" action="/authorize" class="consent-actions">${hidden}
<button type="submit" name="decision" value="allow" class="press">Allow</button>
<button type="submit" name="decision" value="deny" class="lift">Cancel</button>
</form>
</div></div>`;
  return shell(`Connect ${v.app}`, who, nav, main);
}

const CONNECT_SCRIPT = `
document.querySelectorAll("[data-copy]").forEach((button) => {
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(document.getElementById(button.dataset.copy).textContent);
      button.textContent = "Copied";
      setTimeout(() => (button.textContent = "Copy"), 1600);
    } catch {}
  });
});`;

// ---------------------------------------------------------------- explore

export function explorePage(who: Person, nav: Nav, result: ExploreResult | null, saving: string, schema: SchemaTable[], sourceName: string | null = null): string {
  const sql =
    result?.sql ??
    `SELECT date(created_at / 1000, 'unixepoch') AS day, count(*) AS n\nFROM "${schema[0]?.name ?? "my_table"}"\nGROUP BY day\nORDER BY day DESC\nLIMIT 30`;
  const tables = schema
    .map(
      (t) => `<details><summary>${escapeHtml(t.name)}<span class="meta">${t.columns.length}</span></summary><ul>${t.columns
        .map((c) => `<li><code>${escapeHtml(c.name)}</code><span class="meta">${escapeHtml(c.type.toLowerCase() || "any")}</span></li>`)
        .join("")}</ul></details>`,
    )
    .join("");

  const main = `${pageHead("SQL", "Read-only, one SELECT at a time, every query logged.")}
<div class="explore-grid">
<aside class="tray schema" aria-label="Tables">
<h2 class="tray-title">${sourceName ? `Tables in ${escapeHtml(sourceName)}` : "Tables"}</h2>
<div class="plate">${tables || `<p class="empty">No tables found.</p>`}</div>
</aside>
<div class="explore-main">
<div class="tray">
<form method="post" action="/explore" class="plate sql-form">
<label for="sql" class="visually-hidden">SQL</label>
<div class="editor">
<pre class="hl" aria-hidden="true"><code></code></pre>
<textarea id="sql" name="sql" rows="7" spellcheck="false" autocapitalize="off" autocomplete="off">${escapeHtml(sql)}</textarea>
</div>
<div class="sql-actions"><button type="submit" class="press">Run</button><span class="meta">Ctrl or ⌘ + Enter. Up to 1,000 rows; it runs on your app's database, so keep heavy queries for quiet moments.</span></div>
</form>
</div>
${result ? `<div class="tray result-tray">${renderResult(result, escapeHtml)}</div>` : ""}
${saving}
</div>
</div>`;

  return shell("SQL", who, nav, main, EXPLORE_SCRIPT);
}

// ---------------------------------------------------------------- people

function inviteText(email: string, role: Role, siteUrl: string, from: string): string {
  return `${from} added you to d1-metrics as ${role === "admin" ? "an admin" : role === "editor" ? "an editor" : "a viewer"}.\n\nOpen ${siteUrl} and sign in with ${email}. You'll get a one-time code by email.`;
}

const INVITE_SCRIPT = `
document.querySelectorAll("[data-invite]").forEach((button) => {
  button.addEventListener("click", async () => {
    const label = button.textContent;
    await navigator.clipboard.writeText(button.dataset.invite);
    button.textContent = "Copied";
    setTimeout(() => (button.textContent = label), 2000);
  });
});
`;

const ROLE_NAMES: Record<Role, string> = { viewer: "Viewer", editor: "Editor", admin: "Admin" };
const ROLE_HELP: Record<Role, string> = {
  viewer: "Sees dashboards, picks ranges and filters, presses Refresh.",
  editor: "Also explores with SQL (raw rows, on your app's database) and builds metrics.",
  admin: "Also manages people.",
};

export function peoplePage(
  who: Person,
  nav: Nav,
  rows: PersonRow[],
  adminEmails: string[],
  notice: { error?: string; done?: string },
  siteUrl: string,
  passkeys: { link: { email: string; url: string } | null } | null = null, // passkey sign-in: invite links
): string {
  const roleSelect = (name: string, selected: Role) =>
    `<select name="${name}" aria-label="Role">${ROLES.map((r) => `<option value="${r}"${r === selected ? " selected" : ""}>${ROLE_NAMES[r]}</option>`).join("")}</select>`;

  const list = rows
    .map((r) => {
      const fromSettings = adminEmails.includes(r.email);
      const seen = r.last_seen_at ? `Last here ${timeAgo(r.last_seen_at)}` : "Hasn't signed in yet";
      const changed = r.changed_by ? `, role set by ${escapeHtml(r.changed_by)}` : "";
      const controls = fromSettings
        ? `<span class="meta">Admin, set in ADMIN_EMAILS</span>`
        : `<form method="post" action="/people" class="person-form">
<input type="hidden" name="email" value="${escapeHtml(r.email)}">
<label class="pick"><span class="visually-hidden">Role for ${escapeHtml(r.email)}</span>${roleSelect("role", r.role)}</label>
<button type="submit" class="lift small">Save</button>
<button type="submit" name="role" value="remove" class="lift small quiet" title="They become a viewer again if Access still lets them in">Remove</button>
${
  passkeys
    ? `<button type="submit" name="role" value="invite" class="lift small" title="A one-time link to set up a passkey, for 7 days. Also how someone gets back in after losing theirs.">Sign-in link</button>`
    : r.last_seen_at
      ? ""
      : `<button type="button" class="lift small" data-invite="${escapeHtml(inviteText(r.email, r.role, siteUrl, who.email))}">Copy invite</button>`
}
</form>`;
      return `<tr>
<td><span class="person">${escapeHtml(r.email)}${r.email === who.email ? ` <span class="meta">(you)</span>` : ""}</span><span class="meta">${seen}${changed}</span></td>
<td class="actions">${controls}</td>
</tr>`;
    })
    .join("");

  const link = passkeys?.link;
  const linkCard = link
    ? `<div class="plate token-made" role="status">
<p><b>Sign-in link for ${escapeHtml(link.email)}.</b> Send it to them: it works once, for 7 days, and lets them create a passkey. It's only shown now.</p>
<div class="copy-row"><code id="invite-link">${escapeHtml(link.url)}</code><button type="button" class="press small" data-invite="${escapeHtml(`${who.email} added you to ${siteUrl.replace(/^https?:\/\//, "")}. Open this link to create your passkey (it works once, for 7 days):\n\n${link.url}`)}">Copy message</button></div>
</div>`
    : "";
  const main = `${pageHead("People", passkeys ? "Only people listed here can get in: each signs in with their own passkey." : "Cloudflare Access decides who gets in. Everyone new starts as a viewer.")}
${notice.error ? `<p class="toast error" role="alert">${escapeHtml(notice.error)}</p>` : ""}
${notice.done && !link ? `<p class="toast" role="status">${escapeHtml(notice.done)}</p>` : ""}
${linkCard}
<section class="group">
<h2 class="tray-title">Roles</h2>
<div class="tray"><div class="plates roles">${ROLES.map(
    (r) => `<div class="plate role-card"><h3>${ROLE_NAMES[r]}</h3><p class="desc">${ROLE_HELP[r]}</p></div>`,
  ).join("")}</div></div>
</section>
<section class="group">
<h2 class="tray-title">People</h2>
<div class="tray">
<div class="plate people">
<table><thead><tr><th>Person</th><th>Role</th></tr></thead><tbody>${list}</tbody></table>
</div>
<form method="post" action="/people" class="plate add-person">
<label class="wide-label">${passkeys ? "Add someone" : "Set someone's role before they first sign in"} <input type="email" name="email" placeholder="name@company.com" required></label>
<label class="pick"><span>Role</span>${roleSelect("role", "editor")}</label>
<button type="submit" class="press">Add</button>
${
  passkeys
    ? `<p class="meta">You get a one-time sign-in link to send them; no email is sent from here.</p>`
    : `<p class="meta">No email is sent. They also need to be allowed in by your Cloudflare Access policy (Zero Trust › Access › Applications › this app's policy › Include › Emails). Then send them the link with <b>Copy invite</b>.</p>`
}
</form>
</div>
</section>`;
  return shell("People", who, nav, main, INVITE_SCRIPT);
}

const STATUS_LABEL: Record<Check["status"], string> = { ok: "Done", todo: "To do", problem: "Needs fixing", optional: "Optional" };

export interface DatabasePicker {
  databases: D1Info[];
  chosenId: string | null; // null: the SOURCE_DB binding
  hasBinding: boolean;
}

// Over this, a careless query can read a lot of rows, and D1 bills by rows read.
const LARGE_BYTES = 1024 * 1024 * 1024;

const SWITCH_NOTICES: Record<string, [string, boolean]> = {
  done: ["Switched. Every metric is being recounted from it now: reload in a minute.", false],
  "not-found": ["That database isn't one your token can see any more. Nothing changed.", true],
  "no-token": ["Choosing a database needs CF_API_TOKEN and CF_ACCOUNT_ID. Nothing changed.", true],
  "no-binding": ["There's no SOURCE_DB binding to go back to. Nothing changed.", true],
  sample: ["Sample data added. Every metric is being counted from it now: reload in a minute.", false],
  "not-empty": ["That database already has tables, so nothing was added. Sample data only goes into an empty one.", true],
};

// Sits in the "Your app's database" card: what it reads, and a switch.
function databasePicker(p: DatabasePicker): string {
  const option = (value: string, label: string, selected: boolean) =>
    `<option value="${escapeHtml(value)}"${selected ? " selected" : ""}>${escapeHtml(label)}</option>`;
  const options = [
    p.hasBinding ? option("", "The SOURCE_DB binding", p.chosenId === null) : "",
    ...p.databases.map((d) =>
      option(d.id, `${d.name}${d.size === null ? "" : `, ${formatBytes(d.size)}`}${(d.size ?? 0) > LARGE_BYTES ? ", large" : ""}`, d.id === p.chosenId),
    ),
  ].join("");
  return `<form class="db-switch" method="post" action="/setup/source">
<label class="pick">Read<select name="database" aria-label="Database to read">${options}</select></label>
<button class="lift small" type="submit">Switch</button>
<span class="meta">Switching recounts 90 days from the new database. D1 bills by rows read, so keep queries on large ones narrow.</span>
</form>`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < LARGE_BYTES) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / LARGE_BYTES).toFixed(1)} GB`;
}

// The cost meter on Setup: rows d1-metrics read from your app's database.
export interface ReadsMeter {
  days: ReadDay[]; // oldest first, today last
  binding: boolean; // reading through the SOURCE_DB binding: Explore isn't measured
}

function readsMeter(m: ReadsMeter): string {
  const today = m.days[m.days.length - 1]!;
  const todayTotal = today.refresh + today.explore;
  const share = (todayTotal / FREE_ROWS_PER_DAY) * 100;
  const shareText = share === 0 ? "0%" : share < 0.1 ? "under 0.1%" : `${share < 10 ? share.toFixed(1) : Math.round(share)}%`;
  const totals = m.days.map((d) => ({ day: d.day, value: d.refresh + d.explore }));
  const stacks = [
    { name: "Refreshes", color: "var(--series-1)", values: m.days.map((d) => d.refresh) },
    { name: "SQL", color: "var(--series-2)", values: m.days.map((d) => d.explore) },
  ];
  const sum = (k: "refresh" | "explore") => m.days.reduce((n, d) => n + d[k], 0);
  return `<section class="group"><h2 class="tray-title">Rows read from your app's database</h2>
<div class="tray"><article class="plate metric reads">
<p class="figure"><span class="num">${formatNumber(todayTotal)}</span><span class="unit">today (UTC), ${shareText} of the 5 million a day D1's free plan includes</span></p>
<ul class="legend" aria-label="Rows read in the last ${m.days.length} days, by what read them">${stacks
    .map((st, i) => `<li><span class="swatch" style="background:${st.color}"></span>${st.name}<b>${formatNumber(sum(i === 0 ? "refresh" : "explore"))}</b></li>`)
    .join("")}</ul>
${
    totals.some((t) => t.value > 0)
      ? `<div class="plot">${columnChart(totals, "Rows read", stacks)}${columnChart(totals, "Rows read", stacks, undefined, undefined, 1440)}<div class="tooltip" hidden></div></div>`
      : `<p class="empty">Nothing read yet. This fills in from the next refresh.</p>`
  }
<p class="aside">Only what d1-metrics reads: refreshes, SQL queries and metric previews. Your app's own queries are in Cloudflare's dashboard, under D1.${
    m.binding ? " SQL queries through the SOURCE_DB binding aren't measured, since a binding doesn't report their rows read." : ""
  }</p>
</article></div></section>`;
}

export function setupPage(
  who: Person,
  nav: Nav,
  checks: Check[],
  welcome: boolean,
  picker: DatabasePicker | null = null,
  switched: string | null = null,
  reads: ReadsMeter | null = null,
  look: LookView | null = null,
  digest: DigestView | null = null,
): string {
  const extras = checks.filter((c) => c.status === "optional");
  const main_ = checks.filter((c) => c.status !== "optional");
  const open = main_.filter((c) => c.status !== "ok").length;
  const problems = main_.filter((c) => c.status === "problem").length;
  const status =
    open === 0
      ? "Everything's set up."
      : `${open} left to set up${problems ? `, ${problems} need${problems === 1 ? "s" : ""} fixing` : ", none blocking"}.`;
  const headline = welcome ? `Welcome: you're the admin. ${status}` : status;

  const item = (c: Check) => `<li class="plate check ${c.status}">
<span class="check-mark" aria-hidden="true">${c.status === "ok" ? CHECK_ICON : c.status === "problem" ? ALERT_ICON : c.status === "optional" ? OPTIONAL_ICON : TODO_ICON}</span>
<div class="check-body">
<h3>${escapeHtml(c.title)} <span class="status">${STATUS_LABEL[c.status]}</span></h3>
<p>${escapeHtml(c.summary)}</p>
${c.detail?.length ? `<ul class="check-detail">${c.detail.map((d) => `<li>${/^npx |^"[A-Z_]+"/.test(d) ? `<code>${escapeHtml(d)}</code>` : escapeHtml(d)}</li>`).join("")}</ul>` : ""}
${c.id === "source" && picker ? databasePicker(picker) : ""}
${c.canFill ? `<form method="post" action="/setup/sample" class="fill-sample"><button class="lift small">Fill with sample data</button><span class="meta">Adds two demo tables with 90 days of fake signups. Only ever into an empty database.</span></form>` : ""}
</div>
${c.link ? `<a class="lift small" href="${c.link.href}">${escapeHtml(c.link.label)}</a>` : ""}
</li>`;

  const notice = switched && SWITCH_NOTICES[switched];
  const main = `${pageHead("Setup", headline)}
${notice ? `<p class="toast${notice[1] ? " error" : ""}" role="status">${notice[0]}</p>` : ""}
<section class="group">
<div class="tray"><ol class="checks">${main_.map(item).join("")}</ol></div>
</section>
${reads ? readsMeter(reads) : ""}
${digest ? digestSection(digest) : ""}
${look ? lookSection(look) : ""}
${extras.length ? `<section class="group"><h2 class="tray-title">Optional</h2>
<div class="tray"><ul class="checks">${extras.map(item).join("")}</ul></div>
</section>` : ""}`;
  return shell("Setup", who, nav, main);
}

const ICON_CHART = `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 13V8M6.5 13V4M10 13V7M13.5 13V5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`;
const ICON_TABLE = `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="2.5" y="3" width="11" height="10" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M2.5 6.5h11M2.5 9.8h11M6.5 6.5V13" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>`;
const ICON_CONNECT = `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.5v2.5M10 3.5v2.5M4.5 6h7v2a3.5 3.5 0 0 1-7 0z"/><path d="M8 11.5v1.75"/></svg>`;
const ICON_PLUS = `<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 3.5v9M3.5 8h9"/></svg>`;
const ICON_BUILD = `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="8" cy="8" r="5.75"/><path d="M8 5.25v5.5M5.25 8h5.5"/></svg>`;
const ICON_MODEL = `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="1.75" y="2.5" width="5" height="4" rx="1.2"/><rect x="9.25" y="9.5" width="5" height="4" rx="1.2"/><path d="M4.25 6.5v3.5a1.5 1.5 0 0 0 1.5 1.5h3.5" stroke-linecap="round"/></svg>`;
const ICON_METRICS = `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M3 3.5h10M3 8h10M3 12.5h6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`;
const CHECK_ICON = `<svg viewBox="0 0 20 20" width="20" height="20"><circle cx="10" cy="10" r="9" fill="var(--good)"/><path d="M6 10.5l2.6 2.5L14 7.5" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const TODO_ICON = `<svg viewBox="0 0 20 20" width="20" height="20"><circle cx="10" cy="10" r="8.25" fill="none" stroke="var(--muted)" stroke-width="1.5" stroke-dasharray="3 2.4"/></svg>`;
const OPTIONAL_ICON = `<svg viewBox="0 0 20 20" width="20" height="20"><circle cx="10" cy="10" r="8.25" fill="none" stroke="var(--muted)" stroke-width="1.5"/><path d="M6.5 10h7M10 6.5v7" stroke="var(--muted)" stroke-width="1.5" stroke-linecap="round"/></svg>`;
const ALERT_ICON = `<svg viewBox="0 0 20 20" width="20" height="20"><circle cx="10" cy="10" r="9" fill="var(--warning)"/><path d="M10 5.5v5.5" stroke="#fff" stroke-width="2" stroke-linecap="round"/><circle cx="10" cy="14.2" r="1.2" fill="#fff"/></svg>`;

// The weekly digest: where it goes and when.
export interface DigestView {
  settings: { url: string; day: number; hour: number; tz: string; channel: "slack" | "discord" | "webhook"; host: string; lastAt?: number; lastError?: string | null; lastSent?: string } | null;
  note: string | null; // saved, sent, failed, off, bad
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const CHANNEL_NAMES = { slack: "Slack", discord: "Discord", webhook: "your webhook" } as const;

function digestSection(v: DigestView): string {
  const s = v.settings;
  const zones = (() => {
    try {
      return (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf("timeZone");
    } catch {
      return ["UTC"];
    }
  })();
  const tz = s?.tz ?? "";
  const zoneOptions = ["UTC", ...zones.filter((z) => z !== "UTC")].map((z) => `<option value="${escapeHtml(z)}"${z === tz ? " selected" : ""}>${escapeHtml(z.replace(/_/g, " "))}</option>`).join("");
  const hour = (h: number) => `${String(h).padStart(2, "0")}:00`;
  const notes: Record<string, [string, boolean]> = {
    saved: ["Saved.", false],
    sent: ["Sent a test. Check your channel.", false],
    failed: [`The test didn't go through${s?.lastError ? `: ${s.lastError}` : "."}`, true],
    off: ["The digest is off.", false],
    bad: ["That isn't a webhook address d1-metrics can post to: it must start with https://.", true],
  };
  const note = v.note && notes[v.note];
  const status = !s
    ? "Off. Paste a webhook to turn it on."
    : `Every ${WEEKDAYS[s.day]} at ${hour(s.hour)} (${s.tz.replace(/_/g, " ")}), to ${CHANNEL_NAMES[s.channel]} (${s.host}).${
        s.lastAt ? ` Last ${s.lastError ? `attempt failed ${timeAgo(s.lastAt)}: ${s.lastError}` : `sent ${timeAgo(s.lastAt)}`}.` : ""
      }`;
  return `<section class="group" id="digest"><h2 class="tray-title">Weekly digest</h2>
<div class="tray"><form method="post" action="/setup/digest" class="plate look digest">
${note ? `<p class="toast${note[1] ? " error" : ""}" role="status">${escapeHtml(note[0])}</p>` : ""}
<p class="meta">Each dashboard's numbers for the past week against the week before, posted to Slack, Discord or any webhook. Built from the stored counts: it reads nothing from your app's database.</p>
<div class="look-fields">
<label class="digest-url">Webhook <input name="url" type="url" inputmode="url" placeholder="${s ? `Saved (${escapeHtml(s.host)}). Paste a new one to change it.` : "https://hooks.slack.com/services/…"}" ${s ? "" : "required"} autocomplete="off"></label>
<label>Day <select name="day">${WEEKDAYS.map((d, i) => `<option value="${i}"${(s?.day ?? 1) === i ? " selected" : ""}>${d}</option>`).join("")}</select></label>
<label>Time <select name="hour">${Array.from({ length: 24 }, (_, h) => `<option value="${h}"${(s?.hour ?? 9) === h ? " selected" : ""}>${hour(h)}</option>`).join("")}</select></label>
<label>Time zone <select name="tz" data-local-tz="${s ? "" : "1"}">${zoneOptions}</select></label>
</div>
<div class="look-actions"><button type="submit" name="action" value="save" class="press small">Save</button><button type="submit" name="action" value="test" class="lift small">Send a test now</button>${s ? `<button type="submit" name="action" value="off" class="lift small danger" formnovalidate>Turn off</button>` : ""}</div>
<p class="meta">${escapeHtml(status)}</p>
<p class="meta">Slack: <b>Apps → Incoming Webhooks</b> on a channel. Discord: channel <b>Settings → Integrations → Webhooks</b>. The address is kept in d1-metrics' own database and only shown as its host.</p>
</form></div>
<script>(() => { const s = document.querySelector('select[data-local-tz="1"]'); if (!s) return; try { const z = Intl.DateTimeFormat().resolvedOptions().timeZone; if ([...s.options].some((o) => o.value === z)) s.value = z; } catch {} })();</script>
</section>`;
}

// Name and accent, for whoever runs this copy.
export interface LookView {
  name: string;
  accent: string;
  from: "setup" | "config" | "default";
  notes: string[];
  saved: boolean;
}

function lookSection(l: LookView): string {
  const where =
    l.from === "setup"
      ? "Set here. Reset goes back to BRAND_NAME and BRAND_ACCENT in wrangler.jsonc, or the defaults."
      : l.from === "config"
        ? "From BRAND_NAME and BRAND_ACCENT in wrangler.jsonc. Saving here takes over from them."
        : "The defaults. Set them here, or as BRAND_NAME and BRAND_ACCENT in wrangler.jsonc.";
  const swatches = [1, 2, 3, 4, 5].map((n) => `<i style="background: var(--series-${n})"></i>`).join("");
  return `<section class="group" id="look"><h2 class="tray-title">Look</h2>
<div class="tray"><form method="post" action="/setup/look" class="plate look">
${l.saved ? `<p class="toast" role="status">Saved. Everyone sees it on their next page.</p>` : ""}
<div class="look-fields">
<label>Name <input name="name" value="${escapeHtml(l.name)}" maxlength="40" required></label>
<label>Accent <span class="look-accent"><input type="color" name="accent" value="${escapeHtml(l.accent)}" aria-label="Accent colour" oninput="this.nextElementSibling.textContent = this.value"><code>${escapeHtml(l.accent)}</code></span></label>
<span class="look-actions"><button type="submit" class="press small">Save</button>${l.from === "setup" ? `<button type="submit" name="action" value="reset" class="lift small">Reset</button>` : ""}</span>
</div>
<div class="look-charts"><span class="look-swatches" aria-hidden="true">${swatches}</span><span class="meta">Chart colours, in order.</span></div>
${l.notes.map((n) => `<p class="meta">${escapeHtml(n)}</p>`).join("")}
<p class="meta">${where}</p>
</form></div>
</section>`;
}

// Shown before anything else works: d1-metrics' own database isn't ready.
// ---------------------------------------------------------------- sign-in

// The browser side of a passkey ceremony: ask for options, let the browser
// make or use the passkey, send the result back. JSON in WebAuthn's own
// shape, with binary fields as base64url.
const PASSKEY_SCRIPT = `
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");
const bin = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
async function passkey(kind, extra, button, status) {
  const say = (text, bad) => { status.textContent = text; status.classList.toggle("error", !!bad); status.hidden = !text; };
  if (!window.PublicKeyCredential) return say("This browser can't use passkeys. Try a recent Chrome, Safari, Edge or Firefox.", true);
  button.disabled = true; say("");
  try {
    const post = (path, body) => fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
    const got = await post("/auth/options", { kind, ...extra });
    if (got.problem) throw new Error(got.problem);
    const o = got.options;
    let response;
    if (kind === "signin") {
      const cred = await navigator.credentials.get({ publicKey: { ...o, challenge: bin(o.challenge), allowCredentials: (o.allowCredentials || []).map((c) => ({ ...c, id: bin(c.id) })) } });
      response = { id: cred.id, rawId: b64(cred.rawId), type: cred.type, clientExtensionResults: cred.getClientExtensionResults(), authenticatorAttachment: cred.authenticatorAttachment,
        response: { clientDataJSON: b64(cred.response.clientDataJSON), authenticatorData: b64(cred.response.authenticatorData), signature: b64(cred.response.signature), userHandle: cred.response.userHandle ? b64(cred.response.userHandle) : undefined } };
    } else {
      const cred = await navigator.credentials.create({ publicKey: { ...o, challenge: bin(o.challenge), user: { ...o.user, id: bin(o.user.id) }, excludeCredentials: (o.excludeCredentials || []).map((c) => ({ ...c, id: bin(c.id) })) } });
      response = { id: cred.id, rawId: b64(cred.rawId), type: cred.type, clientExtensionResults: cred.getClientExtensionResults(), authenticatorAttachment: cred.authenticatorAttachment,
        response: { clientDataJSON: b64(cred.response.clientDataJSON), attestationObject: b64(cred.response.attestationObject), transports: cred.response.getTransports ? cred.response.getTransports() : [] } };
    }
    const done = await post("/auth/verify", { kind, response, ...extra });
    if (done.problem) throw new Error(done.problem);
    location.href = done.next || "/";
  } catch (error) {
    const cancelled = error && (error.name === "NotAllowedError" || error.name === "AbortError");
    say(cancelled ? "Cancelled. Try again when you're ready." : error.name === "InvalidStateError" ? "This device already has a passkey for you here." : (error.message || String(error)), true);
    button.disabled = false;
  }
}
document.querySelectorAll("[data-passkey]").forEach((button) => {
  button.addEventListener("click", (e) => {
    e.preventDefault();
    const form = button.closest("form");
    if (form && !form.reportValidity()) return;
    const extra = JSON.parse(button.dataset.extra || "{}");
    const email = form && form.querySelector("[name=email]");
    if (email) extra.email = email.value;
    passkey(button.dataset.passkey, extra, button, document.getElementById(button.dataset.status || "auth-status"));
  });
});`;

export interface SigninView {
  mode: "signin" | "first" | "invite" | "invalid";
  name: string; // the app's name
  email?: string; // invite: whose
  hint?: string; // first: which email is expected
  invite?: string; // the invite token
  next: string;
  notice?: string | null;
}

// Sign in, set up the first admin, or accept an invite: one small card.
export function signinPage(v: SigninView): string {
  const extra = (o: Record<string, string>) => escapeHtml(JSON.stringify({ next: v.next, ...o }));
  const body =
    v.mode === "first"
      ? `<h1>Set up ${escapeHtml(v.name)}</h1>
<p>You're the first one here, so you'll be the admin. Create a passkey: it's stored on this device or in your password manager, and replaces passwords.</p>
<form class="auth-form"><label>Your email <input name="email" type="email" required autocomplete="username webauthn" placeholder="${escapeHtml(v.hint ?? "")}"></label>
<button type="submit" class="press" data-passkey="first" data-extra="${extra({})}">Create the admin passkey</button></form>`
      : v.mode === "invite"
        ? `<h1>Welcome to ${escapeHtml(v.name)}</h1>
<p>Create a passkey for <b>${escapeHtml(v.email ?? "")}</b>. It's stored on this device or in your password manager, and it's how you'll sign in from now on.</p>
<form class="auth-form"><button type="submit" class="press" data-passkey="invite" data-extra="${extra({ invite: v.invite ?? "" })}">Create my passkey</button></form>`
        : v.mode === "invalid"
          ? `<h1>This link doesn't work any more</h1>
<p>Sign-in links work once, for 7 days. Ask an admin for a new one on the People page.</p>
<p><a class="lift" href="/signin">Sign in with a passkey you already have</a></p>`
          : `<h1>Sign in to ${escapeHtml(v.name)}</h1>
<p>Use the passkey you made for this site.</p>
<form class="auth-form"><button type="submit" class="press" data-passkey="signin" data-extra="${extra({})}">Sign in with a passkey</button></form>
<p class="meta">New, or on a device without your passkey? Ask an admin for a sign-in link.</p>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign in | d1-metrics</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 18 18'%3E%3Crect width='18' height='18' rx='5' fill='%231b1d21'/%3E%3Cpath d='M4.75 5.75v6.5c0 1.1 1.9 2 4.25 2s4.25-.9 4.25-2v-6.5M4.75 9c0 1.1 1.9 2 4.25 2s4.25-.9 4.25-2' fill='none' stroke='%23e2702a' stroke-width='1.5'/%3E%3Cellipse cx='9' cy='5.75' rx='4.25' ry='1.9' fill='%23e2702a'/%3E%3C/svg%3E">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap">
<script>try{const t=localStorage.getItem("d1m-theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch{}</script>
<style>${STYLES}</style>
<!--brand-->
</head>
<body class="auth-body"><main class="auth">
<a class="brand" href="/signin"><svg class="mark" viewBox="0 0 18 18" aria-hidden="true"><rect width="18" height="18" rx="5" class="mark-tile"/><path class="mark-body" d="M4.75 5.75v6.5c0 1.1 1.9 2 4.25 2s4.25-.9 4.25-2v-6.5M4.75 9c0 1.1 1.9 2 4.25 2s4.25-.9 4.25-2"/><ellipse class="mark-top" cx="9" cy="5.75" rx="4.25" ry="1.9"/></svg><span class="brand-name">d1-metrics</span></a>
<div class="tray"><div class="plate auth-card">
${v.notice ? `<p class="toast" role="status">${escapeHtml(v.notice)}</p>` : ""}
${body}
<p id="auth-status" class="toast" role="alert" hidden></p>
</div></div>
</main><script>${PASSKEY_SCRIPT}</script></body></html>`;
}

export interface AccountView {
  mode: "access" | "passkeys";
  passkeys: { id: string; name: string; createdAt: number; lastUsedAt: number | null }[];
  notice: { error?: string; done?: string };
}

// Your sign-in: passkeys on this deploy, and signing out.
export function accountPage(who: Person, nav: Nav, v: AccountView): string {
  const list = v.passkeys
    .map(
      (p) => `<li><span class="token-name"><b>${escapeHtml(p.name)}</b><span class="meta">made ${timeAgo(p.createdAt)} · ${p.lastUsedAt ? `used ${timeAgo(p.lastUsedAt)}` : "not used yet"}</span></span>
${v.passkeys.length > 1 ? `<form method="post"><input type="hidden" name="id" value="${escapeHtml(p.id)}"><button type="submit" name="action" value="remove" class="lift small danger">Remove</button></form>` : ""}</li>`,
    )
    .join("");
  const main = `${pageHead("Your account", `${escapeHtml(who.email)}, ${ROLE_NAMES[who.role].toLowerCase()}.`)}
${v.notice.error ? `<p class="toast error" role="alert">${escapeHtml(v.notice.error)}</p>` : v.notice.done ? `<p class="toast" role="status">${escapeHtml(v.notice.done)}</p>` : ""}
${
  v.mode === "access"
    ? `<section class="group"><div class="tray"><div class="plate connect"><p>You sign in through Cloudflare Access. To sign out, close the browser or use your identity provider's sign-out.</p></div></div></section>`
    : `<section class="group"><h2 class="tray-title">Passkeys</h2>
<div class="tray"><div class="plate connect">
<ul class="token-list">${list}</ul>
<form><button type="button" class="press small" data-passkey="add" data-status="add-status">Add a passkey on this device</button></form>
<p id="add-status" class="toast" role="alert" hidden></p>
<p class="meta">Add one on each device you use, or keep it in a password manager that syncs. If you lose all of them, an admin can send you a new sign-in link.</p>
</div></div></section>
<section class="group"><div class="tray"><form method="post" action="/signout" class="plate connect"><p>Sign out on this browser.</p><div><button type="submit" class="lift small">Sign out</button></div></form></div></section>`
}`;
  return shell("Your account", who, nav, main, PASSKEY_SCRIPT);
}

export function storeNotReadyPage(error: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Setup needed | d1-metrics</title><style>${STYLES}</style></head>
<body><main class="page">${pageHead("Setup needed", "d1-metrics couldn't bring its own database up to date.")}
<div class="tray"><div class="plate check problem"><div class="check-body"><h3>Reload in a moment; if it stays, apply the migrations by hand</h3>
<ul class="check-detail"><li><code>npx wrangler d1 migrations list METRICS_DB --remote</code></li><li><code>npx wrangler d1 migrations apply METRICS_DB --remote</code></li><li>For a deployment folder, add <code>--config deployments/&lt;name&gt;/wrangler.jsonc</code>.</li></ul>
<p class="meta">The database said: ${escapeHtml(error)}</p></div></div></div></main></body></html>`;
}

// A page their role doesn't include: say what it needs and who can grant it.
export function notAllowedPage(who: Person, nav: Nav, needs: Role, admins: string[]): string {
  const ask = admins.length ? ` Ask an admin: ${admins.map(escapeHtml).join(", ")}.` : "";
  const main = `<section class="brief-row">
${pageHead(`This page needs ${needs === "admin" ? "an admin" : "an editor"}`, `You're signed in as a ${ROLE_NAMES[who.role].toLowerCase()}.${ask}`)}
<div class="view-row"><a class="lift" href="/">Back to dashboards</a></div>
</section>`;
  return shell("Not available", who, nav, main);
}

// ---------------------------------------------------------------- helpers

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
}

// ---------------------------------------------------------------- styles

const STYLES = `
/* Moving between pages fades instead of blanking (where the browser supports it). */
@media (prefers-reduced-motion: no-preference) {
  @view-transition { navigation: auto; }
}

:root {
  color-scheme: light;
  --sheet: #fafbfc;
  --tray: #eff1f4;
  --tray-edge: inset 0 1px 0 rgb(255 255 255 / 0.6), 0 0 0 1px rgb(18 22 28 / 0.03);
  --well: inset 0 1px 2px rgb(18 22 28 / 0.07), inset 0 0 0 1px rgb(18 22 28 / 0.025);
  --plate: #fefefe;
  --plate-shadow: 0 0 0 1px rgb(18 22 28 / 0.04), 0 1px 2px rgb(18 22 28 / 0.03), 0 12px 24px -16px rgb(18 22 28 / 0.08);
  --raised: #ffffff;
  --raised-shadow: 0 0 0 1px rgb(18 22 28 / 0.06), 0 2px 4px rgb(18 22 28 / 0.035), 0 8px 16px -4px rgb(18 22 28 / 0.06), 0 20px 40px -12px rgb(18 22 28 / 0.14);
  --control-shadow: 0 0 0 1px rgb(18 22 28 / 0.08), 0 1px 1px rgb(18 22 28 / 0.035), 0 2px 3px -1px rgb(18 22 28 / 0.05);
  --subtle: #f0f2f5;
  --border-soft: #e2e5e9;
  --ink: #060709;
  --ink-mid: #32363b;
  --muted: #585c63;
  --warning: #b42318; /* problems and destructive actions: red, apart from the orange accent */
  --accent: #d9651c; /* brand, current page, progress */
  --good: #4e7d34; /* done */
  --lift: linear-gradient(180deg, #ffffff 40%, #f4f5f8);
  --lift-shadow: inset 0 1px 0 #ffffff, inset 0 -1px 0 rgb(18 22 28 / 0.03), 0 0 0 1px rgb(18 22 28 / 0.07), 0 1px 2px rgb(18 22 28 / 0.06), 0 4px 10px -4px rgb(18 22 28 / 0.1);
  --press: linear-gradient(180deg, rgb(255 255 255 / 0.13), rgb(255 255 255 / 0) 52%), linear-gradient(180deg, #34373d, #121417);
  --press-ink: #ffffff;
  --press-shadow: inset 0 1px 0 rgb(255 255 255 / 0.24), inset 0 0 0 1px rgb(255 255 255 / 0.06), inset 0 -1px 1px rgb(0 0 0 / 0.3), 0 0 0 1px #0d0f12, 0 1px 2px rgb(10 13 18 / 0.16), 0 4px 8px -3px rgb(10 13 18 / 0.2);
  --press-down: inset 0 1px 3px rgb(0 0 0 / 0.5), 0 0 0 1px #0f1114;
  --focus: #32363b;
  /* Chart colours, in order; validated together (no blue): orange, teal, plum, green, rose. */
  --series-1: #d9651c;
  --series-2: #0f939c;
  --series-3: #6b3f80;
  --series-4: #6f8f47;
  --series-5: #b04a82;
  --series-other: #9ba1aa;
  --grid: #e2e5e9;
  --axis: #c4c8ce;
  --sans: "Inter", ui-sans-serif, system-ui, sans-serif;
  --serif: "Literata", ui-serif, Georgia, serif;
  --mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
}
/* Dark: by the system's setting unless the viewer picked a theme, or when they picked dark. */
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    color-scheme: dark;
    --sheet: #1e1f21;
    --tray: #262729;
    --tray-edge: inset 0 1px 0 rgb(255 255 255 / 0.045);
    --well: inset 0 1px 2px rgb(0 0 0 / 0.35);
    --plate: #2e2f32;
    --plate-shadow: inset 0 1px 0 rgb(255 255 255 / 0.05), 0 0 0 1px rgb(0 0 0 / 0.16), 0 10px 24px -14px rgb(0 0 0 / 0.4);
    --raised: #363739;
    --raised-shadow: inset 0 1px 0 rgb(255 255 255 / 0.07), 0 0 0 1px rgb(0 0 0 / 0.45), 0 8px 16px -4px rgb(0 0 0 / 0.3), 0 20px 40px -12px rgb(0 0 0 / 0.55);
    --control-shadow: inset 0 1px 0 rgb(255 255 255 / 0.06), 0 0 0 1px rgb(0 0 0 / 0.3), 0 1px 2px rgb(0 0 0 / 0.25);
    --subtle: #35363a;
    --border-soft: #3a3b3f;
    --ink: #f4f5f7;
    --ink-mid: #d1d3d6;
    --muted: #a7a9af;
    --warning: #ff7a6b;
    --accent: #e2702a;
    --good: #86ad4f;
    --lift: linear-gradient(180deg, #3a3b3f, #323336);
    --lift-shadow: inset 0 1px 0 rgb(255 255 255 / 0.08), 0 0 0 1px rgb(0 0 0 / 0.35), 0 1px 2px rgb(0 0 0 / 0.25);
    --press: linear-gradient(180deg, rgb(255 255 255 / 0.5), rgb(255 255 255 / 0) 60%), linear-gradient(180deg, #f4f5f7, #d9dbdf);
    --press-ink: #0b0c0e;
    --press-shadow: inset 0 1px 0 rgb(255 255 255 / 0.9), inset 0 -1px 1px rgb(0 0 0 / 0.1), 0 0 0 1px rgb(0 0 0 / 0.35), 0 1px 2px rgb(0 0 0 / 0.25);
    --press-down: inset 0 1px 3px rgb(0 0 0 / 0.35), 0 0 0 1px rgb(0 0 0 / 0.4);
    --focus: #d1d3d6;
    --series-1: #e2702a;
    --series-2: #1ea8af;
    --series-3: #946aad;
    --series-4: #86ad4f;
    --series-5: #d0679c;
    --series-other: #6c6e74;
    --grid: #3a3b3f;
    --axis: #4c4d51;
  }
}
:root[data-theme="dark"] {
    color-scheme: dark;
    --sheet: #1e1f21;
    --tray: #262729;
    --tray-edge: inset 0 1px 0 rgb(255 255 255 / 0.045);
    --well: inset 0 1px 2px rgb(0 0 0 / 0.35);
    --plate: #2e2f32;
    --plate-shadow: inset 0 1px 0 rgb(255 255 255 / 0.05), 0 0 0 1px rgb(0 0 0 / 0.16), 0 10px 24px -14px rgb(0 0 0 / 0.4);
    --raised: #363739;
    --raised-shadow: inset 0 1px 0 rgb(255 255 255 / 0.07), 0 0 0 1px rgb(0 0 0 / 0.45), 0 8px 16px -4px rgb(0 0 0 / 0.3), 0 20px 40px -12px rgb(0 0 0 / 0.55);
    --control-shadow: inset 0 1px 0 rgb(255 255 255 / 0.06), 0 0 0 1px rgb(0 0 0 / 0.3), 0 1px 2px rgb(0 0 0 / 0.25);
    --subtle: #35363a;
    --border-soft: #3a3b3f;
    --ink: #f4f5f7;
    --ink-mid: #d1d3d6;
    --muted: #a7a9af;
    --warning: #ff7a6b;
    --accent: #e2702a;
    --good: #86ad4f;
    --lift: linear-gradient(180deg, #3a3b3f, #323336);
    --lift-shadow: inset 0 1px 0 rgb(255 255 255 / 0.08), 0 0 0 1px rgb(0 0 0 / 0.35), 0 1px 2px rgb(0 0 0 / 0.25);
    --press: linear-gradient(180deg, rgb(255 255 255 / 0.5), rgb(255 255 255 / 0) 60%), linear-gradient(180deg, #f4f5f7, #d9dbdf);
    --press-ink: #0b0c0e;
    --press-shadow: inset 0 1px 0 rgb(255 255 255 / 0.9), inset 0 -1px 1px rgb(0 0 0 / 0.1), 0 0 0 1px rgb(0 0 0 / 0.35), 0 1px 2px rgb(0 0 0 / 0.25);
    --press-down: inset 0 1px 3px rgb(0 0 0 / 0.35), 0 0 0 1px rgb(0 0 0 / 0.4);
    --focus: #d1d3d6;
    --series-1: #e2702a;
    --series-2: #1ea8af;
    --series-3: #946aad;
    --series-4: #86ad4f;
    --series-5: #d0679c;
    --series-other: #6c6e74;
    --grid: #3a3b3f;
    --axis: #4c4d51;
  }
:root[data-theme="light"] { color-scheme: light; }


* { box-sizing: border-box; }
html { background: var(--sheet); }
body { margin: 0; font: 13px/1.5 var(--sans); color: var(--ink); background: var(--sheet); -webkit-font-smoothing: antialiased; font-feature-settings: "cv11", "ss01"; }
a { color: inherit; }
code, pre, textarea { font-family: var(--mono); font-variant-ligatures: none; }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.meta { font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }

/* Shell: a sidebar on the sheet, the page beside it */
.app { min-height: 100vh; display: grid; grid-template-columns: 236px minmax(0, 1fr); }
.sidebar { position: sticky; top: 0; height: 100vh; display: flex; flex-direction: column; gap: 20px; padding: 18px 12px 16px; overflow-y: auto; }
.brand-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 160px; }
.digest-url { flex: 1 1 320px; }
.digest-url input { width: 100% !important; }
.digest select { height: 34px; box-sizing: border-box; padding: 0 12px; border: 0; border-radius: 10px; font: 13px var(--sans); color: var(--ink); background: var(--subtle); box-shadow: var(--well); }
.digest select[name="tz"] { max-width: 260px; }
.look { padding: 16px; display: flex; flex-direction: column; gap: 10px; }
.look .toast { margin: 0; }
.look p.meta { margin: 0; }
.look-fields { display: flex; flex-wrap: wrap; align-items: end; gap: 12px 16px; }
.look-fields label { display: flex; flex-direction: column; gap: 6px; font-size: 12px; color: var(--muted); margin: 0; }
.look-fields input[name="name"] { width: 220px; }
.look-accent { display: inline-flex; align-items: center; gap: 8px; height: 34px; }
.look-accent input[type="color"] { width: 34px; height: 34px; padding: 0; border: 0; border-radius: 10px; background: none; cursor: pointer; box-shadow: none; }
.look-accent input[type="color"]::-webkit-color-swatch-wrapper { padding: 3px; }
.look-accent input[type="color"]::-webkit-color-swatch { border: 0; border-radius: 7px; }
.look-accent code { font: 500 12px var(--mono); color: var(--ink); }
.look-actions { display: inline-flex; gap: 8px; height: 34px; align-items: center; }
.look-charts { display: flex; align-items: center; gap: 10px; }
.look-swatches { display: inline-flex; gap: 4px; }
.look-swatches i { width: 18px; height: 18px; border-radius: 5px; display: block; }
.brand { display: inline-flex; align-items: center; gap: 8px; padding: 4px 10px; font-weight: 600; font-size: 14px; letter-spacing: -0.01em; text-decoration: none; }
.mark { width: 18px; height: 18px; flex: none; filter: drop-shadow(0 1px 1px rgb(10 13 18 / 0.25)); }
.mark .mark-tile { fill: #1b1d21; }
.mark .mark-body { fill: none; stroke: var(--accent); stroke-width: 1.5; }
.mark .mark-top { fill: var(--accent); }
.side-nav { display: flex; flex-direction: column; gap: 2px; }
.side-title { margin: 0 0 4px; padding: 0 10px; font-size: 11px; font-weight: 500; color: var(--muted); }
.side-nav a, .side-foot a, .setup-link { display: flex; align-items: center; gap: 10px; height: 34px; padding: 0 10px; border-radius: 10px; font: 500 13px var(--sans); color: var(--ink-mid); text-decoration: none; background: none; width: 100%; text-align: left; }
.side-nav a svg, .side-foot a svg { flex: none; color: var(--muted); fill: currentColor; }
.side-nav a svg[fill="none"] { fill: none; }
.side-nav a:hover, .side-foot a:hover, .setup-link:hover { background: var(--tray); color: var(--ink); }
.side-nav a[aria-current], .side-foot a[aria-current], .setup-link[aria-current] { background: var(--plate); color: var(--ink); box-shadow: var(--control-shadow); }
.side-nav a[aria-current] svg { color: var(--accent); }
.side-nav a span, .setup-link > span:first-of-type { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.side-foot { margin-top: auto; display: flex; flex-direction: column; gap: 2px; }
.side-count { margin-left: auto; font-size: 11px; font-weight: 500; color: var(--muted); font-variant-numeric: tabular-nums; }
.side-count.warn { color: var(--warning); }
.ring { flex: none; }
.ring-track { fill: none; stroke: var(--border-soft); stroke-width: 2.25; }
.ring-fill { fill: none; stroke: var(--accent); stroke-width: 2.25; stroke-linecap: round; }
.ring-fill.has-problem { stroke: var(--warning); }
.theme-switch { display: none; align-self: flex-start; margin: 6px 10px 0; padding: 2px; border-radius: 999px; background: var(--tray); box-shadow: var(--well); }
.js .theme-switch { display: inline-flex; }
.theme-switch button { all: unset; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 22px; border-radius: 999px; color: var(--muted); }
.theme-switch button:hover { color: var(--ink); }
.theme-switch button:focus-visible { outline: 2px solid var(--focus); }
.theme-switch button[aria-pressed="true"] { background: var(--plate); color: var(--ink); box-shadow: var(--control-shadow); }
.who { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 8px; padding: 10px 10px 0; border-top: 1px solid var(--border-soft); font-size: 12px; color: var(--muted); min-width: 0; }
a.who { text-decoration: none; border-radius: 0; }
a.who:hover .who-email { color: var(--ink); text-decoration: underline; text-underline-offset: 3px; }
.who-email { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.role { flex: none; height: 20px; display: inline-flex; align-items: center; padding: 0 8px; border-radius: 999px; background: var(--tray); box-shadow: var(--well); font-size: 11px; font-weight: 500; color: var(--ink-mid); }
.page { width: 100%; max-width: 1680px; padding: 16px 32px 56px 8px; display: flex; flex-direction: column; gap: 24px; min-width: 0; }
.page-bar { display: flex; justify-content: flex-end; min-height: 32px; margin-bottom: -16px; }

/* The setup popup, opened from the ring */
.setup-pop { position: fixed; inset: auto; margin: 0; width: 340px; max-width: calc(100vw - 24px); padding: 16px; border: 0; border-radius: 16px; background: var(--raised); color: var(--ink); box-shadow: var(--raised-shadow); }
.setup-pop::backdrop { background: transparent; }
.pop-title { margin: 0 0 10px; font-size: 13px; font-weight: 600; }
.setup-pop ul { list-style: none; margin: 0 0 14px; padding: 0; display: flex; flex-direction: column; gap: 10px; }
.setup-pop li { display: flex; gap: 10px; align-items: flex-start; font-size: 12px; }
.setup-pop li b { display: block; font-weight: 600; font-size: 13px; }
.pop-mark { flex: none; margin-top: 1px; }
.pop-mark svg { width: 16px; height: 16px; }
.pop-sum { display: block; color: var(--muted); margin-top: 1px; }
.press.small { height: 30px; padding: 0 14px; font-size: 12px; text-decoration: none; }

/* Segmented pill: a track sunk into the sheet, the current item a raised chip */
.seg { display: inline-flex; align-items: center; gap: 2px; height: 32px; padding: 2px; border-radius: 999px; background: var(--tray); box-shadow: var(--well); max-width: 100%; overflow-x: auto; scrollbar-width: none; }
.seg a { display: inline-flex; align-items: center; height: 100%; padding: 0 12px; border-radius: 999px; font-size: 12px; font-weight: 500; color: var(--muted); text-decoration: none; white-space: nowrap; transition: color .15s, background-color .15s; }
.seg a:hover { color: var(--ink); }
.plate.editing { outline: 1px dashed var(--axis); outline-offset: -1px; }
.edit-bar { display: flex; flex-wrap: wrap; gap: 4px; margin: -4px 0 10px; }
.edit-bar button { all: unset; white-space: nowrap; cursor: pointer; height: 26px; min-width: 26px; padding: 0 9px; box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; border-radius: 999px; font-size: 12px; font-weight: 500; color: var(--ink-mid); background: var(--tray); box-shadow: var(--well); }
.edit-bar button:hover:not([disabled]) { color: var(--ink); }
.edit-bar button:focus-visible { outline: 2px solid var(--focus); }
.edit-bar button[disabled] { opacity: .35; cursor: default; }
.edit-bar button[value="hide"] { margin-left: auto; }
.hidden-cards { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.hidden-cards li { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 16px; font-size: 13px; color: var(--ink-mid); }
.hidden-cards form { margin: 0; }
.tabs { align-self: flex-start; max-width: 100%; overflow-x: auto; }
.tabs a { font-size: 13px; padding: 0 14px; }
.move-to { display: inline-flex; align-items: center; gap: 4px; }
.tile .edit-bar button[value="hide"] { margin-left: 0; }
.move-to select { height: 26px; font: 500 12px var(--sans); color: var(--ink-mid); background: var(--tray); border: 0; border-radius: 999px; padding: 0 8px; box-shadow: var(--well); }
a.lift, a.press { text-decoration: none; }
.view-end { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-left: auto; }
/* No tabs: the range and filters start on the left, under the title. */
.view-row > .view-end:first-child { margin-left: 0; }
.tabs-wrap { display: flex; align-items: center; gap: 4px; min-width: 0; }
.edit-state { display: inline-flex; align-items: center; gap: 8px; }
.edit-state form { margin: 0; }
.pop { position: relative; }
.pop > summary { list-style: none; }
.pop > summary::-webkit-details-marker { display: none; }
.tab-tool { display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; border-radius: 999px; cursor: pointer; font-size: 16px; line-height: 1; color: var(--muted); background: var(--tray); box-shadow: var(--well); }
.tab-tool:hover, .pop[open] > .tab-tool { color: var(--ink); }
.tab-tool:focus-visible { outline: 2px solid var(--focus); }
.pop-panel { position: absolute; z-index: 20; top: calc(100% + 6px); left: 0; display: flex; flex-direction: column; gap: 10px; padding: 10px; border-radius: 14px; background: var(--plate); box-shadow: var(--plate-shadow), 0 8px 24px rgb(0 0 0 / 0.18); }
form.pop-panel { flex-direction: row; align-items: center; }
.pop-row { display: flex; align-items: center; gap: 6px; margin: 0; }
.pop-panel form { margin: 0; }
.pop-panel input { height: 30px; width: 12rem; box-sizing: border-box; padding: 0 12px; border: 0; border-radius: 999px; font: 13px var(--sans); color: var(--ink); background: var(--tray); box-shadow: var(--well); }
.pop-panel input:focus-visible { outline: 2px solid var(--focus); }
.danger-text { color: var(--warning) !important; }
.empty-page { margin: 0; padding: 32px 20px; border-radius: 20px; background: var(--tray); box-shadow: var(--well); text-align: center; color: var(--muted); font-size: 13px; }
.empty-page b { color: var(--ink-mid); font-weight: 600; }
.chart-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin-top: 14px; }
.chart-row .legend { margin: 0; }
.chart-pick { height: 28px; margin-left: auto; }
.chart-pick button { all: unset; cursor: pointer; display: inline-flex; align-items: center; height: 100%; padding: 0 10px; border-radius: 999px; font-size: 11px; font-weight: 500; color: var(--muted); white-space: nowrap; }
.chart-pick button:hover { color: var(--ink); }
.chart-pick button:focus-visible { outline: 2px solid var(--focus); }
.chart-pick button[aria-current] { background: var(--plate); color: var(--ink); box-shadow: var(--control-shadow); }
.seg a[aria-current] { background: var(--plate); color: var(--ink); box-shadow: var(--control-shadow); }

/* Buttons: lift (secondary, raised light) and press (primary, dark) */
button { font: inherit; cursor: pointer; border: 0; }
.lift, .press { display: inline-flex; align-items: center; justify-content: center; gap: 6px; border-radius: 999px; font-weight: 500; white-space: nowrap; transition: filter .15s, transform .1s; }
.lift { height: 32px; padding: 0 14px; font-size: 12px; color: var(--ink); background-image: var(--lift); box-shadow: var(--lift-shadow); }
.lift:hover { filter: brightness(0.98); }
.press { height: 36px; padding: 0 18px; font-size: 13px; color: var(--press-ink); background-image: var(--press); box-shadow: var(--press-shadow); }
.press:hover { filter: brightness(1.2); }
.lift:active, .press:active { transform: scale(0.97); }
.press:active { box-shadow: var(--press-down); }
button[disabled] { opacity: 0.6; cursor: progress; }

/* Brief: the page's sentence, in the serif, words a step back from the ink */
.brief-row { display: flex; flex-direction: column; gap: 14px; }
.page-head { display: flex; flex-direction: column; gap: 2px; padding-top: 6px; min-height: 32px; justify-content: center; max-width: 60rem; }
.page-head h1 { margin: 0; font-size: 18px; font-weight: 600; letter-spacing: -0.01em; color: var(--ink); }
.page-head p { margin: 0; font-size: 13px; color: var(--muted); text-wrap: pretty; }
.view-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.refresh { display: flex; align-items: center; gap: 10px; }
.lift.small { height: 28px; padding: 0 12px 0 10px; }
.filters { display: flex; gap: 8px; }
.pick { display: inline-flex; align-items: center; gap: 0; height: 32px; border-radius: 999px; background: var(--tray); box-shadow: var(--well); padding: 2px 2px 2px 12px; font-size: 12px; color: var(--muted); }
.pick select { font: 500 12px var(--sans); color: var(--ink); background: var(--plate); border: 0; border-radius: 999px; height: 100%; padding: 0 12px; margin-left: 8px; box-shadow: var(--control-shadow); cursor: pointer; }
.toast { margin: 0; align-self: flex-start; padding: 8px 14px; border-radius: 12px; background: var(--raised); box-shadow: var(--raised-shadow); font-size: 12px; font-weight: 500; }
/* Drill-down */
.sidebar > .dash-switch { margin: 2px 0 10px; }
.dash-go .mark { width: 18px; height: 18px; flex: none; }
.dash-switch { position: relative; display: flex; align-items: stretch; height: 34px; border-radius: 10px; background: var(--raised); box-shadow: var(--raised-shadow); }
.dash-go { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; padding: 0 10px; border-radius: 10px 0 0 10px; font: 500 13px var(--sans); color: var(--ink); text-decoration: none; }
.dash-go:hover { background: var(--subtle); }
.dash-go span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dash-more > summary { list-style: none; cursor: pointer; display: flex; align-items: center; justify-content: center; width: 34px; height: 100%; border-radius: 0 10px 10px 0; border-left: 1px solid var(--border-soft); color: var(--muted); }
.dash-more > summary::-webkit-details-marker { display: none; }
.dash-more > summary:hover, .dash-more[open] > summary { background: var(--subtle); color: var(--ink); }
.dash-switch .chev { width: 12px; height: 12px; transition: transform 0.15s; }
.dash-more[open] .chev { transform: rotate(180deg); }
.dash-go:focus-visible, .dash-more > summary:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
.dash-menu { position: absolute; z-index: 30; left: 0; right: 0; top: calc(100% + 6px); max-height: 60vh; overflow: auto; padding: 6px; border-radius: 14px; background: var(--plate); box-shadow: var(--plate-shadow), 0 8px 24px rgb(0 0 0 / 0.18); display: flex; flex-direction: column; gap: 2px; }
.dash-menu a { display: flex; align-items: center; gap: 10px; height: 32px; padding: 0 10px; border-radius: 8px; font: 500 13px var(--sans); color: var(--ink-mid); text-decoration: none; }
.dash-menu a:hover, .dash-menu a[aria-current] { color: var(--ink); background: var(--subtle); }
.dash-menu a[aria-current] svg { color: var(--accent); }
.dash-menu-sep { height: 1px; margin: 4px 6px; background: var(--border-soft); }
.dash-menu a span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.side-add { display: flex; align-items: center; gap: 10px; height: 30px; padding: 0 10px; border-radius: 10px; font: 500 12px var(--sans); color: var(--muted); text-decoration: none; }
.side-add:hover, .side-add[aria-current] { color: var(--ink); background: var(--subtle); }
.side-add svg { width: 14px; height: 14px; }
.tokens-other > summary { cursor: pointer; list-style: none; }
.tokens-other > summary::-webkit-details-marker { display: none; }
.tokens-other > summary::before { content: "▸ "; }
.tokens-other[open] > summary::before { content: "▾ "; }
.tokens-other[open] { display: flex; flex-direction: column; gap: 8px; }
.auth-body { min-height: 100vh; display: grid; place-items: center; padding: 24px; box-sizing: border-box; }
.auth { width: min(420px, 100%); display: flex; flex-direction: column; gap: 16px; }
.auth > .brand { align-self: center; }
.auth-card { padding: 28px; display: flex; flex-direction: column; gap: 14px; }
.auth-card h1 { margin: 0; font-size: 19px; font-weight: 600; letter-spacing: -0.01em; }
.auth-card p { margin: 0; font-size: 13px; line-height: 1.5; color: var(--ink-mid); }
.auth-card .toast { align-self: stretch; }
.auth-form { display: flex; flex-direction: column; gap: 12px; }
.auth-form label { display: flex; flex-direction: column; gap: 6px; font-size: 12px; color: var(--muted); }
.auth-form input { width: 100%; box-sizing: border-box; }
.auth-form .press { align-self: stretch; height: 40px; justify-content: center; }
.consent { max-width: 520px; margin: 32px auto 0; width: 100%; }
.consent .plate { padding: 24px; display: flex; flex-direction: column; gap: 12px; }
.consent h1 { margin: 0; font-size: 18px; font-weight: 600; letter-spacing: -0.01em; }
.consent p, .consent li { margin: 0; font-size: 13px; color: var(--ink-mid); line-height: 1.5; }
.consent ul { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; }
.consent-actions { display: flex; gap: 8px; margin-top: 4px; }
.pop-panel.share-panel { width: min(400px, calc(100vw - 32px)); gap: 12px; }
.share-panel p { margin: 0; font-size: 12.5px; line-height: 1.45; color: var(--ink-mid); }
.share-new { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.share-made { display: flex; flex-direction: column; gap: 8px; padding: 10px; border-radius: 12px; box-shadow: 0 0 0 1.5px var(--accent); }
.share-made code { font-size: 11.5px; word-break: break-all; }
.share-links { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.share-links li { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 6px 4px; }
.share-links li > span { display: flex; flex-direction: column; gap: 2px; font-size: 12.5px; min-width: 0; }
.share-links b { font-weight: 500; }
.share-links form { margin: 0; }
.shared-bar { display: flex; align-items: center; gap: 12px; padding: 14px 32px 0; }
.shared-tag { font-size: 11px; font-weight: 500; color: var(--muted); padding: 2px 8px; border-radius: 999px; background: var(--tray); box-shadow: var(--well); }
.shared-end { margin-left: auto; display: flex; align-items: center; gap: 10px; }
.shared-page { max-width: 1680px; margin: 0 auto; padding: 8px 32px 48px; box-sizing: border-box; }
.shared-foot { margin: 8px 0 0; font-size: 12px; }
@media (max-width: 640px) { .shared-bar { padding: 12px 16px 0; } .shared-page { padding: 8px 12px 40px; } }
.connect { padding: 16px; display: flex; flex-direction: column; gap: 12px; }
.connect p { margin: 0; font-size: 13px; color: var(--ink-mid); max-width: 72ch; }
.connect .steps { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: var(--ink-mid); }
.token-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.token-list li { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 10px; border-radius: 10px; }
.token-list li:hover { background: var(--subtle); }
.token-name { display: flex; flex-direction: column; gap: 2px; font-size: 13px; min-width: 0; }
.token-name b { font-weight: 500; }
.token-name .meta { font-size: 12px; }
.token-list form { margin: 0; }
.token-new { display: flex; gap: 8px; flex-wrap: wrap; }
.token-new input { flex: 1; min-width: 220px; max-width: 360px; }
.token-made { padding: 16px; display: flex; flex-direction: column; gap: 10px; box-shadow: var(--plate-shadow), 0 0 0 1.5px var(--accent); }
.token-made p { margin: 0; font-size: 13px; }
.copy-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.copy-row code { flex: 1; min-width: 0; overflow-wrap: anywhere; padding: 8px 12px; border-radius: 10px; background: var(--tray); box-shadow: var(--well); font-size: 12.5px; }
.snippet { display: flex; flex-direction: column; gap: 6px; }
.snippet-head { display: flex; align-items: center; justify-content: space-between; font-size: 13px; }
.snippet-head b { font-weight: 500; }
.snippet pre { margin: 0; padding: 12px 14px; border-radius: 12px; background: var(--tray); box-shadow: var(--well); font-size: 12px; line-height: 1.5; overflow-x: auto; white-space: pre; }
.dash-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 280px), 1fr)); gap: 8px; }
.dash-card { display: flex; flex-direction: column; gap: 8px; padding: 16px; color: var(--ink); text-decoration: none; min-height: 96px; }
.dash-card:hover { box-shadow: var(--plate-shadow), 0 0 0 1px var(--border-soft); }
.dash-card:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.dash-card-head { display: flex; align-items: center; gap: 10px; font-size: 14px; }
.dash-card-head svg { width: 16px; height: 16px; color: var(--accent); flex: none; }
.dash-card-head b { font-weight: 600; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dash-card-brief { font-size: 12.5px; line-height: 1.45; color: var(--ink-mid); flex: 1; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.dash-card .meta { font-size: 12px; }
.dash-new { align-items: flex-start; justify-content: center; background: var(--tray); box-shadow: inset 0 0 0 1.5px var(--border-soft); }
.dash-new svg { width: 16px; height: 16px; color: var(--muted); }
.tpl-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 290px), 1fr)); gap: 12px; }
.tpl { display: flex; flex-direction: column; border-radius: 18px; background: var(--plate); box-shadow: var(--plate-shadow); color: var(--ink); text-decoration: none; overflow: hidden; }
.tpl:hover { box-shadow: var(--plate-shadow), 0 10px 28px -12px rgb(0 0 0 / 0.35); }
.tpl:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
@media (prefers-reduced-motion: no-preference) {
  .tpl { transition: transform 0.18s ease, box-shadow 0.18s ease; }
  .tpl:hover { transform: translateY(-2px); }
}
.tpl-none .tpl-art, .tpl-none h3, .tpl-none p { opacity: 0.55; }
.tpl-art { margin: 6px 6px 0; border-radius: 13px; background-color: var(--tray); background-image: radial-gradient(color-mix(in oklab, var(--ink) 9%, transparent) 1px, transparent 1.2px); background-size: 14px 14px; background-position: 7px 7px; }
.tpl-body { padding: 14px 16px 16px; display: flex; flex-direction: column; gap: 6px; flex: 1; }
.tpl-body h3 { margin: 0; font-size: 14px; font-weight: 600; letter-spacing: -0.01em; }
.tpl-body p { margin: 0; font-size: 12.5px; line-height: 1.45; color: var(--ink-mid); flex: 1; }
.tpl-fit { align-self: flex-start; margin-top: 6px; display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 500; color: var(--ink-mid); }
.tpl-fit::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: var(--muted); }
.tpl-fit.ok::before { background: var(--good); }
.tpl-fit.part::before { background: var(--accent); }
.tpl-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 24px; }
.tpl-head > div:first-child { display: flex; flex-direction: column; gap: 12px; align-items: flex-start; }
.tpl-art-head { flex: none; width: 240px; margin: 0; }
@media (max-width: 720px) { .tpl-art-head { display: none; } }
.il { display: block; width: 100%; height: auto; }
.il-card { fill: var(--plate); stroke: color-mix(in oklab, var(--ink) 9%, transparent); stroke-width: 1; }
.il-field { fill: var(--tray); }
.il-line { fill: color-mix(in oklab, var(--ink) 14%, var(--plate)); }
.il-line-strong { fill: color-mix(in oklab, var(--ink) 34%, var(--plate)); }
.il-mute { fill: color-mix(in oklab, var(--ink) 30%, var(--tray)); }
.il-a { fill: var(--accent); }
.il-a-soft { fill: color-mix(in oklab, var(--accent) 24%, var(--tray)); }
.il-a-faint { fill: color-mix(in oklab, var(--accent) 13%, var(--tray)); }
.il-2 { fill: var(--series-2); }
.il-2-soft { fill: color-mix(in oklab, var(--series-2) 30%, var(--tray)); }
.il-3 { fill: var(--series-3); }
.il-3-soft { fill: color-mix(in oklab, var(--series-3) 30%, var(--tray)); }
.il-ring { stroke: var(--tray); stroke-width: 3; }
.il-face { fill: rgb(255 255 255 / 0.88); }
.il-link { fill: none; stroke: color-mix(in oklab, var(--ink) 28%, transparent); stroke-width: 1.5; stroke-dasharray: 3 3; }
.il-dot { fill: color-mix(in oklab, var(--ink) 45%, transparent); }
.il-trend { fill: none; stroke: var(--accent); stroke-width: 2.5; stroke-linecap: round; }
.il-stem { stroke: color-mix(in oklab, var(--ink) 20%, transparent); stroke-width: 2; stroke-linecap: round; }
.il-base { stroke: color-mix(in oklab, var(--ink) 18%, transparent); stroke-width: 1.5; }
.starter { padding: 16px; display: flex; flex-direction: column; gap: 14px; }
.starter-title { display: flex; flex-direction: column; gap: 6px; font-size: 12px; color: var(--muted); margin: 0; }
.starter-title input { width: min(320px, 100%); }
.starter-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.starter-item label { display: flex; align-items: flex-start; gap: 10px; padding: 8px 10px; border-radius: 10px; cursor: pointer; margin: 0; }
.starter-item label:hover { background: var(--subtle); }
.starter-item input[type="checkbox"] { accent-color: var(--accent); margin: 3px 0 0; width: 14px; height: 14px; min-height: 0; padding: 0; box-shadow: none; flex: none; }
.starter-item.off label { cursor: default; opacity: 0.6; }
.starter-text { display: flex; flex-direction: column; gap: 2px; font-size: 13px; color: var(--ink); }
.starter-text b { font-weight: 500; }
.starter-text .meta { font-size: 12px; }
.starter-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
.starter-actions .meta { font-size: 12px; }
.pop-right { left: auto; right: 0; width: 260px; }
form.pop-panel.pop-right { flex-direction: column; align-items: flex-start; }
.drill-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
.drill-groups a b { font-weight: 600; margin-left: 4px; }
.drill { padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
.drill .meta, .drill .empty { margin: 0; }
.drill-table { max-height: 70vh; }
.drill-cols { position: relative; margin-left: auto; }
.drill-cols > summary { list-style: none; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
.drill-cols > summary::-webkit-details-marker { display: none; }
.drill-cols-menu { position: absolute; right: 0; top: calc(100% + 6px); z-index: 20; width: min(320px, 86vw); padding: 12px; border-radius: 14px; background: var(--plate); box-shadow: var(--plate-shadow), 0 8px 24px rgb(0 0 0 / 0.18); display: flex; flex-direction: column; gap: 10px; }
.drill-cols-list { display: flex; flex-direction: column; gap: 2px; max-height: 50vh; overflow: auto; }
.drill-cols-list label { display: flex; align-items: center; gap: 8px; margin: 0; min-height: 30px; padding: 0 6px; color: var(--ink); border-radius: 8px; font-size: 13px; cursor: pointer; }
.drill-cols-list label:hover { background: var(--subtle); }
.drill-cols-list input { accent-color: var(--accent); margin: 0; width: 14px; height: 14px; min-height: 0; padding: 0; border: 0; box-shadow: none; background: none; flex: none; }
.drill-cols-actions { display: flex; gap: 8px; }
.drill-cols-menu .meta { margin: 0; font-size: 12px; }
/* Builder */
.builder { padding: 18px 20px; display: flex; flex-direction: column; gap: 14px; }
.build-row { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 10px 14px; }
.field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--muted); }
.field.grow { flex: 1; min-width: 14rem; }
.builder select, .builder input { height: 32px; box-sizing: border-box; padding: 0 12px; border: 0; border-radius: 10px; font: 13px var(--sans); color: var(--ink); background: var(--tray); box-shadow: var(--well); max-width: 22rem; }
.builder input { width: 100%; max-width: none; }
.builder select:focus-visible, .builder input:focus-visible { outline: 2px solid var(--focus); }
.build-filters { border: 0; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.build-filters legend { font-size: 12px; color: var(--muted); padding: 0 0 4px; }
.filter-row { display: flex; flex-wrap: wrap; gap: 6px; }
.filter-row input { width: 12rem; }
.builder .meta { margin: 0; }
.show-sql { padding: 12px 16px; }
.show-sql summary { cursor: pointer; font-size: 12px; font-weight: 500; color: var(--muted); }
.show-sql pre { margin: 10px 0 0; font: 12px/1.6 var(--mono); color: var(--ink-mid); white-space: pre-wrap; font-variant-ligatures: none; }
/* Data model */
.model-summary { margin: 0; font-size: 13px; color: var(--ink-mid); max-width: 72ch; }
.links { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.link-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: 12px 16px; font-size: 13px; }
.link-row .meta { font-size: 12px; }
.link-actions { display: inline-flex; gap: 6px; margin-left: auto; }
.link-actions form, .row-action form { margin: 0; }
.link-end { font: 12px var(--mono); color: var(--ink-mid); font-variant-ligatures: none; }
.link-end b { color: var(--ink); font-weight: 500; }
.arrow { color: var(--muted); }
.links-list { padding: 8px 8px 4px; }
.links-list .table-wrap { max-height: none; }
.links-list th, .links-list td { text-align: left !important; vertical-align: middle; }
.links-list td.row-action { text-align: right !important; width: 1%; white-space: nowrap; }
.source { font-size: 11px; font-weight: 500; padding: 2px 8px; border-radius: 999px; background: var(--tray); color: var(--muted); white-space: nowrap; }
.source.confirmed, .source.added { color: var(--ink-mid); }
.add-link { padding: 16px 20px; display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.add-link .meta { flex-basis: 100%; margin: 0; }
.add-link select { max-width: 16rem; }
/* Metrics */
.import-form { padding: 16px 20px; display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
.import-form .meta { flex-basis: 100%; margin: 0; }
.file-pick { display: inline-flex; align-items: center; gap: 10px; font-size: 12px; color: var(--muted); }
.file-pick input { font: 12px var(--sans); color: var(--ink-mid); }
.file-pick input::file-selector-button { font: 500 12px var(--sans); color: var(--ink); background: var(--plate); border: 0; border-radius: 999px; height: 30px; padding: 0 14px; margin-right: 10px; box-shadow: var(--control-shadow); cursor: pointer; }
.import-results { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.import-results li { display: flex; gap: 10px; align-items: flex-start; padding: 10px 14px; border-radius: 12px; background: var(--plate); box-shadow: var(--plate-shadow); font-size: 13px; color: var(--ink-mid); }
.import-results b { font-weight: 600; color: var(--ink); margin-right: 4px; }
.metrics-list { padding: 8px 8px 4px; }
.metrics-list .table-wrap { max-height: none; }
.list-actions { display: flex; align-items: center; justify-content: space-between; padding: 4px 8px 10px; }
.metrics-list td { text-align: left !important; vertical-align: top; }
.metrics-list th { text-align: left !important; }
.metrics-list a { color: var(--ink); text-decoration: none; font-weight: 500; }
.metrics-list a:hover { text-decoration: underline; }
.metric-id { display: block; font: 11px var(--mono); color: var(--muted); margin-top: 2px; }
.metrics-list .none { color: var(--muted); }
/* Setup and People */
.db-switch { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; margin-top: 12px; }
.db-switch .meta { flex-basis: 100%; }
.toast.error { color: var(--warning); }
.toast a { color: inherit; }
.checks { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.check { display: flex; align-items: flex-start; gap: 14px; padding: 16px 20px; }
.check-mark { flex: none; margin-top: 1px; }
.check-body { flex: 1; min-width: 0; }
.check h3 { margin: 0; font-size: 14px; font-weight: 600; display: flex; align-items: center; gap: 10px; }
.check .status { font-size: 11px; font-weight: 500; color: var(--muted); padding: 2px 8px; border-radius: 999px; background: var(--subtle); }
.check.problem .status { color: var(--warning); }
.check p { margin: 4px 0 0; color: var(--ink-mid); max-width: 72ch; }
.check-detail { margin: 8px 0 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--muted); }
.check-detail code { font-size: 12px; color: var(--ink-mid); background: var(--subtle); padding: 2px 6px; border-radius: 6px; }
.check > .lift { flex: none; align-self: center; text-decoration: none; }
.plates.roles { grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr)); }
.role-card { padding: 16px 20px; }
.role-card h3 { margin: 0; font-size: 14px; font-weight: 600; }
.people { overflow: hidden; }
.people td { vertical-align: middle; padding: 10px 16px; }
.people td:not(:first-child), .people th:not(:first-child) { text-align: left; }
.people .person { display: block; font-weight: 500; color: var(--ink); }
.people .actions { text-align: right !important; }
.person-form { display: inline-flex; align-items: center; gap: 8px; }
.person-form .pick { padding-left: 2px; }
.person-form .pick select { margin-left: 0; }
.lift.quiet { color: var(--muted); }
.add-person { margin-top: 8px; padding: 16px 20px; display: flex; flex-wrap: wrap; align-items: flex-end; gap: 12px; }
.add-person .wide-label { display: flex; flex-direction: column; gap: 4px; flex: 1 1 260px; font-size: 12px; font-weight: 500; color: var(--muted); }
.add-person .meta { flex-basis: 100%; margin: 0; }

/* Trays and plates */
.group { display: flex; flex-direction: column; gap: 8px; }
.tray-title { margin: 0; padding: 0 20px; font-size: 12px; font-weight: 500; color: var(--muted); }
.notes { padding: 0 20px; max-width: 46rem; color: var(--muted); font-size: 13px; }
.notes p { margin: 0; }
.tray { border-radius: 24px; background: var(--tray); padding: 8px; box-shadow: var(--tray-edge); }
.plates { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 460px), 1fr)); gap: 8px; }
.figure-row { display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.figure-row .figure { margin-bottom: 0; }
.plate { border-radius: 16px; background: var(--plate); box-shadow: var(--plate-shadow); }

/* A metric */
.metric { padding: 20px 20px 12px; display: flex; flex-direction: column; min-width: 0; }
.saved-note { display: flex; align-items: center; gap: 12px; margin-top: 4px; }
.remove summary { list-style: none; cursor: pointer; font-size: 12px; color: var(--muted); }
.remove summary::-webkit-details-marker { display: none; }
.remove summary:hover { color: var(--ink); }
.remove[open] summary { display: none; }
.lift.danger { color: var(--warning); }
.tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 210px), 1fr)); gap: 8px; }
.tile { padding: 16px 20px 14px; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.tile h3 { margin: 0 0 6px; font-size: 13px; font-weight: 500; color: var(--ink-mid); }
.tile-num { margin: 0; font-size: 30px; font-weight: 600; letter-spacing: -0.02em; color: var(--ink); font-variant-numeric: tabular-nums; line-height: 1.15; overflow-wrap: anywhere; }
.tile-num.none { color: var(--muted); }
.tile-note { margin: 0; font-size: 12px; color: var(--muted); }
.tile-change { margin: 8px 0 0; font-size: 12px; font-weight: 500; color: var(--ink-mid); }
.tile-change span { display: inline-block; width: 1em; color: var(--ink); }
.tile-foot { margin: 10px 0 0; display: flex; gap: 10px; align-items: center; font-size: 11px; color: var(--muted); }
.fill-sample { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin: 12px 0 0; }
.fill-sample .meta { font-size: 12px; }
.link-button { all: unset; cursor: pointer; font-size: 12px; color: var(--muted); }
.link-button:hover { color: var(--ink); text-decoration: underline; }
.tile-foot .link-button { font-size: 11px; }
.list-table { margin-top: 12px; max-height: none; }
.list-table th, .list-table td { text-align: left !important; }
.list-table td.cell-num, .list-table th.cell-num { text-align: right !important; font-variant-numeric: tabular-nums; }
.list-card .aside { margin-top: 8px; }
.metric-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.metric h3 { margin: 0; font-size: 14px; font-weight: 600; letter-spacing: -0.01em; }
.metric .meta.warn { color: var(--warning); }
.desc { margin: 2px 0 0; font-size: 12px; color: var(--muted); max-width: 60ch; }
.figure { margin: 16px 0 0; display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.num { font-size: 32px; font-weight: 600; letter-spacing: -0.025em; line-height: 1; font-variant-numeric: tabular-nums; }
.unit { font-size: 12px; color: var(--muted); }
.aside { margin: 8px 0 0; font-size: 12px; color: var(--muted); }
.empty { margin: 16px 0 8px; font-size: 13px; color: var(--muted); }
.legend { list-style: none; display: flex; flex-wrap: wrap; gap: 6px; margin: 14px 0 0; padding: 0; font-size: 12px; }
.legend li { display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 10px 0 8px; border-radius: 999px; background: var(--subtle); color: var(--ink-mid); }
.legend b { font-weight: 500; color: var(--muted); font-variant-numeric: tabular-nums; }
.swatch { width: 8px; height: 8px; border-radius: 2px; flex: none; }

/* Chart */
.plot { position: relative; margin-top: 12px; container-type: inline-size; }
/* Next to a taller card (one with a legend), the chart sits at the bottom, so
   charts in a row line up and the spare room is above the chart, not below. */
.metric > .plot { margin-top: auto; padding-top: 12px; }
.chart { width: 100%; height: auto; display: block; overflow: visible; }
/* Each chart is drawn twice, regular and wide; a card shows the one that
   fits its own width, so text and bars keep their size at any layout. */
.plot .chart-wide { display: none; }
@container (min-width: 860px) {
  .plot .chart-wide { display: block; }
  /* Only where a wide drawing exists: previews and Explore draw just one. */
  .plot:has(.chart-wide) .chart-narrow { display: none; }
}
.mobile-bar, .scrim { display: none; }
@media (max-width: 900px) {
  .app { grid-template-columns: 1fr; }
  /* With the page's script: a bar with the menu button, and the sidebar as a drawer. */
  /* Refresh sits in the menu bar. */
  .js .page-bar { position: fixed; top: 8px; right: 12px; z-index: 31; margin: 0; }
  .js .page-bar .refresh .meta { display: none; }
  .js .mobile-bar { display: flex; align-items: center; gap: 6px; position: sticky; top: 0; z-index: 30; padding: 8px 12px; background: var(--sheet); border-bottom: 1px solid var(--grid); }
  .menu-button { all: unset; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; border-radius: 10px; color: var(--ink); }
  .menu-button:hover { background: var(--subtle); }
  .menu-button:focus-visible { outline: 2px solid var(--focus); }
  .js .sidebar { box-sizing: border-box; position: fixed; inset: 0 auto 0 0; z-index: 50; width: min(280px, 84vw); height: 100dvh; flex-direction: column; flex-wrap: nowrap; align-items: stretch; gap: 20px; padding: 18px 12px 16px; background: var(--sheet); box-shadow: 0 0 0 1px var(--grid), 8px 0 32px rgb(0 0 0 / 0.25); transform: translateX(-100%); visibility: hidden; transition: transform .22s ease, visibility 0s linear .22s; }
  .js body.menu-open .sidebar { transform: none; visibility: visible; transition: transform .22s ease; }
  .js .sidebar .side-nav, .js .sidebar .side-foot { flex-direction: column; flex-wrap: nowrap; gap: 2px; }
  .js .sidebar .side-foot { margin-top: auto; }
  .js .sidebar .side-title { display: block; }
  .js .sidebar .side-nav a, .js .sidebar .side-foot a, .js .sidebar .setup-link { width: 100%; }
  .js .sidebar .who { display: flex !important; border-top: 1px solid var(--grid); margin-top: 8px; padding: 12px 10px 0; }
  .js .scrim:not([hidden]) { display: block; position: fixed; inset: 0; z-index: 40; background: rgb(0 0 0 / 0.4); }
  .js body.menu-open { overflow: hidden; }
  @media (prefers-reduced-motion: reduce) { .js .sidebar, .js body.menu-open .sidebar { transition: none; } }
  .sidebar { position: static; height: auto; flex-direction: row; flex-wrap: wrap; align-items: center; gap: 4px 8px; padding: 10px 12px; }
  .side-nav, .side-foot { flex-direction: row; flex-wrap: wrap; gap: 2px; margin: 0; }
  .side-title { display: none; }
  .side-nav a, .side-foot a, .setup-link { width: auto; }
  .who { border: 0; margin: 0; padding: 0 0 0 6px; }
  .page { padding: 8px 16px 48px; } .tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); } .tile { padding: 14px 14px 12px; } .tile-num { font-size: 24px; } }
.grid { stroke: var(--grid); stroke-width: 1; }
.axis { stroke: var(--axis); stroke-width: 1; }
.tick { fill: var(--muted); font: 13px var(--sans); font-variant-numeric: tabular-nums; }
.bar { fill: var(--series-1); }
.hit { fill: transparent; }
a.col.drill { cursor: pointer; }
a.col.drill:hover .hit, a.col.drill:focus .hit { fill: var(--subtle); }
.line { fill: none; stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; pointer-events: none; }
.dot { stroke: var(--plate); stroke-width: 2; pointer-events: none; }
.cross { stroke: var(--muted); stroke-width: 1; stroke-dasharray: 2 3; opacity: 0; }
.col:hover .cross, .col:focus .cross { opacity: 1; }
.col:hover .hit, .col:focus .hit { fill: var(--subtle); }
.col:focus { outline: none; }
.col:focus-visible .hit { stroke: var(--focus); stroke-width: 1; }
.tooltip { position: absolute; z-index: 3; pointer-events: none; background: var(--raised); color: var(--ink); box-shadow: var(--raised-shadow); font-size: 12px; line-height: 1.5; padding: 8px 12px; border-radius: 12px; white-space: pre; font-variant-numeric: tabular-nums; transform: translate(-50%, calc(-100% - 10px)); }
.tooltip::first-line { font-weight: 600; }

/* Tables */
.table-toggle { margin-top: 8px; }
.head-end { display: inline-flex; align-items: center; gap: 10px; flex: none; }
.view-switch { display: none; align-items: center; height: 26px; padding: 2px; border-radius: 999px; background: var(--tray); box-shadow: var(--well); }
.js .view-switch { display: inline-flex; }
.view-switch button { all: unset; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 22px; border-radius: 999px; color: var(--muted); }
.view-switch button:hover { color: var(--ink); }
.view-switch button:focus-visible { outline: 2px solid var(--focus); }
.view-switch button[aria-pressed="true"] { background: var(--plate); color: var(--ink); box-shadow: var(--control-shadow); }
/* With the switch, the table replaces the chart rather than opening under it. */
.js article.metric[data-switch] .table-toggle summary { display: none; }
.js article.metric[data-switch] .table-toggle { margin-top: 12px; }
article.metric[data-view="table"] .plot, article.metric[data-view="table"] .chart-pick, article.metric[data-view="table"] .chart-row + .aside { display: none; }
.table-toggle summary { display: inline-flex; align-items: center; gap: 6px; list-style: none; cursor: pointer; font-size: 12px; font-weight: 500; color: var(--muted); padding: 4px 0; }
.table-toggle summary::-webkit-details-marker { display: none; }
.table-toggle summary::before { content: ""; width: 6px; height: 6px; border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor; transform: rotate(-45deg); transition: transform .15s; }
.table-toggle[open] summary::before { transform: rotate(45deg); }
.table-toggle summary:hover { color: var(--ink); }
.table-wrap { overflow: auto; max-height: 360px; margin-top: 8px; border-radius: 12px; background: var(--plate); }
table { border-collapse: collapse; width: 100%; font-size: 12px; font-variant-numeric: tabular-nums; }
th { position: sticky; top: 0; background: var(--subtle); color: var(--muted); font-weight: 500; text-align: left; height: 32px; padding: 0 12px; white-space: nowrap; }
td { padding: 6px 12px; border-top: 1px solid var(--border-soft); white-space: nowrap; }
tbody tr:hover td { background: var(--subtle); }
table:not(.result) td:not(:first-child), table:not(.result) th:not(:first-child) { text-align: right; }
.result td.cell-num, .result th.cell-num { text-align: right; }
td.none, .null { color: var(--muted); font-style: italic; }

/* Every dropdown: the same chevron, with the same room on its right. */
select { appearance: none; -webkit-appearance: none; cursor: pointer; background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6'%3E%3Cpath d='M1 1l4 4 4-4' fill='none' stroke='%23888' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") !important; background-repeat: no-repeat !important; background-position: right 12px center !important; background-size: 10px 6px !important; padding-right: 32px !important; }
select:disabled { cursor: default; opacity: 0.6; }

/* Explore */
.explore-grid { display: grid; grid-template-columns: 260px minmax(0, 1fr); gap: 16px; align-items: start; }
.schema { position: sticky; top: 64px; display: flex; flex-direction: column; gap: 8px; padding-top: 12px; }
.schema .plate { max-height: calc(100vh - 160px); overflow: auto; padding: 6px; }
.schema details { border-radius: 10px; }
.schema summary { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 10px; border-radius: 10px; cursor: pointer; list-style: none; font-weight: 500; }
.schema summary::-webkit-details-marker { display: none; }
.schema summary:hover, .schema details[open] summary { background: var(--subtle); }
.schema ul { list-style: none; margin: 2px 0 6px; padding: 0 10px 0 18px; }
.schema li { display: flex; justify-content: space-between; gap: 8px; padding: 2px 0; }
.schema code { font-size: 12px; color: var(--ink-mid); }
.explore-main { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.sql-form { padding: 12px; }
textarea { display: block; width: 100%; min-height: 150px; resize: vertical; font-size: 13px; line-height: 1.6; color: var(--ink); background: var(--subtle); border: 0; border-radius: 10px; padding: 12px 14px; box-shadow: var(--well); white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 2; }
textarea:focus-visible { outline: 2px solid var(--focus); outline-offset: 0; }
/* Highlighting: the coloured copy sits under a see-through textarea, so typing,
   selecting and undo stay the browser's own. Without JavaScript it's a plain box. */
.editor { position: relative; }
.editor .hl { display: none; position: absolute; inset: 0; margin: 0; padding: 12px 14px; border-radius: 10px; background: var(--subtle); box-shadow: var(--well); font: 13px/1.6 var(--mono); white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 2; overflow: hidden; pointer-events: none; color: var(--ink); }
.editor.on .hl { display: block; }
.editor.on textarea { position: relative; background: transparent; box-shadow: none; color: transparent; caret-color: var(--ink); }
.editor.on textarea::selection { color: transparent; background: color-mix(in oklab, var(--accent) 30%, transparent); }
.t-kw { font-weight: 600; color: var(--ink); }
.t-fn { color: var(--series-2); }
.t-key { color: var(--series-2); }
.t-str { color: var(--accent); }
.t-num { color: var(--series-3); }
.t-id { color: var(--series-4); }
.t-com { color: var(--muted); font-style: italic; }
.t-op { color: var(--muted); }
.sql-actions { display: flex; align-items: center; gap: 12px; margin-top: 12px; flex-wrap: wrap; }
.result-tray { display: flex; flex-direction: column; gap: 8px; }
.result-tray > .meta { padding: 6px 12px 0; margin: 0; }
.result-tray .table-wrap { margin: 0; max-height: 60vh; box-shadow: var(--plate-shadow); border-radius: 16px; }
.result-chart { padding: 16px 20px 12px; }
.result-chart > .meta { margin: 0; }
.result-error { margin: 0; padding: 14px 16px; border-radius: 16px; background: var(--plate); box-shadow: var(--plate-shadow); font-size: 13px; }
.result-error strong { font-weight: 600; }
.result-warning { margin: 0; padding: 10px 14px; border-radius: 12px; background: var(--subtle); color: var(--warning); font-size: 12px; font-weight: 500; }

/* Save as metric */
.save { border-radius: 24px; background: var(--tray); padding: 8px; box-shadow: var(--tray-edge); }
.save > summary { display: flex; align-items: center; gap: 8px; list-style: none; cursor: pointer; padding: 8px 12px; font-size: 13px; font-weight: 500; color: var(--ink-mid); }
.save > summary::before { content: ""; width: 6px; height: 6px; border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor; transform: rotate(-45deg); transition: transform .15s; }
.save[open] > summary::before { transform: rotate(45deg); }
.save > summary::after { content: "Turn this query into a dashboard metric"; font-weight: 400; font-size: 12px; color: var(--muted); }
.save > summary::-webkit-details-marker { display: none; }
.save > summary:hover { color: var(--ink); }
.save-body { padding: 16px 20px 20px; }
.save-body > .meta { margin: 0 0 12px; max-width: 70ch; }
.save-form { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 12px 16px; }
.save-form label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; font-weight: 500; color: var(--muted); }
.save-form .wide { grid-column: 1 / -1; }
input, .save-form select { font: 13px var(--sans); color: var(--ink); background: var(--subtle); border: 0; border-radius: 10px; height: 34px; padding: 0 10px; box-shadow: var(--well); }
.problems { margin: 0 0 12px; padding: 10px 14px 10px 30px; border-radius: 12px; background: var(--subtle); font-size: 13px; color: var(--warning); }
.preview, .file { margin-top: 8px; padding: 20px; }
.preview h3, .file h3 { margin: 0; font-size: 14px; font-weight: 600; }
.preview .hero { margin: 12px 0 0; font-size: 32px; font-weight: 600; letter-spacing: -0.025em; line-height: 1; font-variant-numeric: tabular-nums; }
.preview > .muted, .file > .muted { margin: 6px 0 0; font-size: 12px; color: var(--muted); }
pre { margin: 12px 0 0; font-size: 12px; line-height: 1.6; background: var(--subtle); border-radius: 12px; padding: 12px 14px; overflow: auto; box-shadow: var(--well); }
.muted { color: var(--muted); }

@media (max-width: 900px) {
  .explore-grid { grid-template-columns: 1fr; }
  .schema { position: static; }
}
@media (max-width: 640px) {
  .who, .refresh .meta { display: none; }
  .page { padding: 8px 12px 40px; }

  .metric { padding: 16px 16px 10px; }
}
@media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
`;

// ---------------------------------------------------------------- scripts

// Hovering a link fetches the page ahead, so the click feels instant: only
// pages that read d1-metrics' own database (dashboards, Metrics, People), never
// ones that read your app's database or change anything.
const SPECULATION = JSON.stringify({
  prefetch: [
    {
      where: {
        and: [
          { href_matches: "/*" },
          { not: { href_matches: ["/explore*", "/build*", "/model*", "/setup*", "/refresh*", "/api/*", "/metrics/*"] } },
        ],
      },
      eagerness: "moderate",
    },
  ],
});

const SCRIPT = `
document.documentElement.classList.add("js");

// Theme: match the system, or a choice kept in this browser.
const themeButtons = document.querySelectorAll("[data-theme-pick]");
function markTheme() {
  const now = document.documentElement.dataset.theme || "system";
  for (const b of themeButtons) b.setAttribute("aria-pressed", String(b.dataset.themePick === now));
}
for (const b of themeButtons) {
  b.addEventListener("click", () => {
    const pick = b.dataset.themePick;
    if (pick === "system") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = pick;
    try { pick === "system" ? localStorage.removeItem("d1m-theme") : localStorage.setItem("d1m-theme", pick); } catch {}
    markTheme();
  });
}
markTheme();

// Copy a value shown on the page (a share link).
document.querySelectorAll("[data-copy-text]").forEach((button) => {
  button.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(document.getElementById(button.dataset.copyText).textContent); button.textContent = "Copied"; } catch {}
  });
});

// The dashboard dropdown closes on a click elsewhere, or Escape.
document.addEventListener("click", (e) => {
  for (const d of document.querySelectorAll("details.dash-more[open]")) if (!d.closest(".dash-switch").contains(e.target)) d.open = false;
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") for (const d of document.querySelectorAll("details.dash-more[open]")) d.open = false;
});

// Small screens: the sidebar is a drawer from the left, behind the menu button.
const menuButton = document.querySelector(".menu-button");
const drawer = document.getElementById("sidebar");
const scrim = document.querySelector(".scrim");
function setMenu(open) {
  document.body.classList.toggle("menu-open", open);
  menuButton.setAttribute("aria-expanded", String(open));
  menuButton.setAttribute("aria-label", open ? "Close menu" : "Open menu");
  scrim.hidden = !open;
  if (open) drawer.querySelector("a, button")?.focus();
  else if (drawer.contains(document.activeElement)) menuButton.focus();
}
if (menuButton && drawer && scrim) {
  menuButton.addEventListener("click", () => setMenu(!document.body.classList.contains("menu-open")));
  scrim.addEventListener("click", () => setMenu(false));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && document.body.classList.contains("menu-open")) setMenu(false); });
  matchMedia("(min-width: 901px)").addEventListener("change", (e) => { if (e.matches) setMenu(false); });
}

// Chart or table, per card: a viewing choice, remembered in this browser only.
const VIEW_KEY = "d1m-view:";
function showView(card, view) {
  card.dataset.view = view;
  const details = card.querySelector(".table-toggle");
  if (details) details.open = view === "table";
  for (const b of card.querySelectorAll(".view-switch button")) b.setAttribute("aria-pressed", String(b.dataset.show === view));
}
for (const card of document.querySelectorAll("article.metric[data-switch]")) {
  let saved = null;
  try { saved = localStorage.getItem(VIEW_KEY + card.id); } catch {}
  if (saved === "table") showView(card, "table");
  for (const b of card.querySelectorAll(".view-switch button")) {
    b.addEventListener("click", () => {
      showView(card, b.dataset.show);
      try { localStorage.setItem(VIEW_KEY + card.id, b.dataset.show); } catch {}
    });
  }
}

// The setup popup opens beside the ring (above it on small screens).
const pop = document.getElementById("setup-pop");
if (pop) {
  pop.addEventListener("toggle", (e) => {
    if (e.newState !== "open") return;
    const button = document.querySelector('[popovertarget="setup-pop"]').getBoundingClientRect();
    const box = pop.getBoundingClientRect();
    const wide = window.innerWidth > 900;
    const left = wide ? button.right + 10 : Math.max(12, Math.min(button.left, window.innerWidth - box.width - 12));
    const top = wide ? Math.max(12, Math.min(button.bottom - box.height, window.innerHeight - box.height - 12)) : button.bottom + 8;
    pop.style.left = left + "px";
    pop.style.top = top + "px";
  });
}
document.querySelectorAll("form.filters select").forEach((select) => {
  select.addEventListener("change", () => select.form.submit());
});
// Drop ?refreshed / ?wait from the address, so reloading doesn't repeat the notice.
const params = new URLSearchParams(location.search);
if (params.has("refreshed") || params.has("wait")) {
  params.delete("refreshed");
  params.delete("wait");
  history.replaceState(null, "", location.pathname + (params.size ? "?" + params : ""));
}
document.querySelectorAll('form[action="/refresh"]').forEach((form) => {
  form.addEventListener("submit", () => {
    const button = form.querySelector("button");
    button.disabled = true;
    button.textContent = "Recounting…";
  });
});
document.querySelectorAll(".plot").forEach((plot) => {
  const tip = plot.querySelector(".tooltip");
  function show(col) {
    const box = col.querySelector(".hit").getBoundingClientRect();
    const outer = plot.getBoundingClientRect();
    // Sit above the top of the column (its last mark), or the baseline on an empty day.
    const marks = col.querySelectorAll("path");
    const top = marks.length ? marks[marks.length - 1].getBoundingClientRect().top : box.bottom;
    tip.textContent = col.dataset.tip;
    tip.hidden = false;
    // Keep the tooltip inside the plot at the edges.
    const half = tip.offsetWidth / 2;
    const x = Math.min(Math.max(box.left + box.width / 2 - outer.left, half), outer.width - half);
    tip.style.left = x + "px";
    tip.style.top = (top - outer.top) + "px";
  }
  plot.querySelectorAll(".col").forEach((col) => {
    col.addEventListener("mouseenter", () => show(col));
    col.addEventListener("focus", () => show(col));
    col.addEventListener("mouseleave", () => (tip.hidden = true));
    col.addEventListener("blur", () => (tip.hidden = true));
  });
});
`;

const EXPLORE_SCRIPT = String.raw`
// A small SQLite highlighter: enough to read a query at a glance, not a parser.
const KEYWORDS = new Set(("select from where group by order having limit offset as and or not in is null like glob between case when then else end join left right inner outer cross on using with recursive union all intersect except distinct asc desc exists cast collate escape values over partition window filter rows range current row preceding following unbounded natural").split(" "));
const TOKEN = /(--[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|('(?:[^']|'')*'?)|("(?:[^"]|"")*"?|\x60[^\x60]*\x60?|\[[^\]]*\]?)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_][A-Za-z0-9_]*)(?=\s*\()|([A-Za-z_][A-Za-z0-9_]*)|([-+*\/%<>=!|,;().]+)/g;
const esc = (t) => t.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
function highlight(sql) {
  let out = "", last = 0;
  for (const m of sql.matchAll(TOKEN)) {
    out += esc(sql.slice(last, m.index));
    const [text, com, str, id, num, fn, word, op] = m;
    const cls = com ? "com" : str ? "str" : id ? "id" : num ? "num" : fn ? (KEYWORDS.has(fn.toLowerCase()) ? "kw" : "fn") : word ? (KEYWORDS.has(word.toLowerCase()) ? "kw" : "") : op ? "op" : "";
    out += cls ? '<span class="t-' + cls + '">' + esc(text) + "</span>" : esc(text);
    last = m.index + text.length;
  }
  return out + esc(sql.slice(last));
}
const box = document.getElementById("sql");
const editor = box.closest(".editor");
const code = editor.querySelector(".hl code");
// A trailing newline needs a character after it, or the copy is one line short.
const paint = () => {
  code.innerHTML = highlight(box.value) + "\n ";
  // Grow with the query, up to about 20 lines; past that it scrolls.
  box.style.height = "auto";
  box.style.height = Math.min(box.scrollHeight + 2, 520) + "px";
  editor.querySelector(".hl").scrollTop = box.scrollTop;
};
editor.classList.add("on");
paint();
box.addEventListener("input", paint);
box.addEventListener("scroll", () => (editor.querySelector(".hl").scrollTop = box.scrollTop));
const file = document.getElementById("metric-file");
if (file) file.innerHTML = highlight(file.textContent);
box.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); box.form.requestSubmit(); }
});
box.form.addEventListener("submit", () => {
  const button = box.form.querySelector("button");
  button.disabled = true;
  button.textContent = "Running…";
});
document.querySelectorAll("[data-copy]").forEach((button) => {
  button.addEventListener("click", async () => {
    await navigator.clipboard.writeText(document.getElementById(button.dataset.copy).textContent);
    button.textContent = "Copied";
  });
});
document.querySelectorAll("[data-download]").forEach((button) => {
  button.addEventListener("click", () => {
    const blob = new Blob([document.getElementById(button.dataset.download).textContent], { type: "text/plain" });
    const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: button.dataset.filename });
    link.click();
    URL.revokeObjectURL(link.href);
  });
});
document.querySelector(".preview, .problems")?.scrollIntoView({ behavior: "smooth", block: "start" });
`;
