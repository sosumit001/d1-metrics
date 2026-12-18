// d1-metrics
//
// Cloudflare Access signs the visitor in before a request reaches this code;
// src/access.ts checks Access's signed token on every request.

import { accessConfig, verifiedEmail } from "./access";
import {
  authMode,
  CHALLENGE_COOKIE,
  clearCookie,
  cookie,
  createInvite,
  createSession,
  deviceName,
  endAllSessions,
  endSession,
  finishRegistration,
  finishSignin,
  firstRun,
  listPasskeys,
  readCookie,
  readInvite,
  registrationOptions,
  removePasskey,
  SESSION_COOKIE,
  sessionEmail,
  signinOptions,
  useInvite,
} from "./passkeys";
import { lastDays, type Dashboard } from "./content";
import { readSchema, readTables, runQuery, type ExploreResult } from "./explore";
import { sqliteParser } from "./parser";
import { dashboards as fileDashboards, metrics } from "./generated/content";
import { migrations, sample } from "./generated/migrations";
import { fillSample } from "./sample";
import { ensureMigrated } from "./migrate";
import { asDashboard, freeSlug, parseStored, sampleQuery, starterTitle, type Proposal, type StoredDashboard } from "./starter";
import { planTemplate, templateById, TEMPLATES, type Template } from "./templates";
import { createShare, EXPIRIES, listShares, openShare, revokeShare } from "./share";
import { createToken, listTokens, revokeToken, tokenOwner } from "./tokens";
import { ACCESS_PREFIX, approve, authorizationServer, deny, grantOwner, listApps, protectedResource, readAuthorize, register, revokeApp, token as oauthToken } from "./oauth";
import { handleMcp, int, oneOf, str, ToolProblem, type Tool } from "./mcp";
import { channelOf, isDue, localNow, messageFor, okHook, parseDigest, validTz, weekFigures, type Digest, type DigestDashboard, type DigestMetric, type DigestSettings } from "./digest";
import type { Metric } from "./content";
import { CHART_STYLES, type ChartStyle } from "./chart";
import { countNow, manualRefresh, readSeries, scheduledRefresh } from "./rollups";
import { can, changePerson, listPeople, normalizeEmail, parseEmails, whoIs, type Person, type Role } from "./roles";
import { readsByDay, recordReads } from "./reads";
import { listSaved, removeSaved, saveMetric, setDisplay, type SavedMetric } from "./saved";
import { tileFigures } from "./tile";
import { readList } from "./lists";
import { buildModel, editModel, parseModelEdits, type ModelEdit, type Table } from "./model";
import { buildQuery, FILTER_OPS, optionsFor, quoteId, suggestName, type Choice } from "./builder";
import { plainError } from "./errors";
import { applyTheme, cleanName, DEFAULT_ACCENT, DEFAULT_NAME, parseHex, pickBrand, resolveTheme } from "./theme";
import { DRILL_LIMIT, drillQuery, parsePicked, shownColumns, widenQuery } from "./drill";
import { checkQuery } from "./guard";
import { clampLimit, FORMATS, guessUnit, LIST_LIMIT, metricFromDraft, slug as slugOf, type Draft } from "./metric-file";
import { arrange, cleanTitle, edit, isEdited, NO_EDITS, parseLayout, type Display, type Edit, type Layout } from "./layout";
import { exportZip, filesFromUpload, importFiles, placements } from "./transfer";
import { apiDatabase, checkToken, listDatabases, type D1Info } from "./cloudflare";
import { type ChosenDatabase, checkSource, chooseDatabase, chosenDatabase, failingCount, progressOf, rememberCheck, rememberedCheck, runChecks } from "./setup";
import { checkDraft, draftFromForm, metricFile, previewDraft, renderAddToDashboard, renderPreview, renderSaveForm, suggestDraft } from "./save";
import {
  dashboardPage,
  escapeHtml,
  explorePage,
  metricPlate,
  numberTile,
  drillPage,
  starterPage,
  dashboardsPage,
  sharedGonePage,
  signinPage,
  accountPage,
  authorizePage,
  connectPage,
  templateGallery,
  builderPage,
  modelPage,
  listCard,
  editBar,
  metricsPage,
  type ImportOutcome,
  notAllowedPage,
  peoplePage,
  setupPage,
  storeNotReadyPage,
  type Nav,
  type Piece,
} from "./ui";

interface Env {
  // Your app's database, read only by refreshes and Explore. Optional once a
  // database is chosen on Setup with an API token.
  SOURCE_DB?: D1Database;
  METRICS_DB: D1Database; // d1-metrics' own database: the rollups
  // From the Worker's Access tab (see wrangler.jsonc).
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  // Emails that are always admins, comma-separated. Optional: with none, the
  // first person to sign in becomes the admin.
  ADMIN_EMAILS?: string;
  // Local development only: set in .dev.vars, which is never deployed.
  DEV_USER_EMAIL?: string;
  // Optional, both as secrets: a read-only Cloudflare API token (D1 Read) and
  // your account ID, so d1-metrics can see the D1 databases in your account.
  CF_API_TOKEN?: string;
  CF_ACCOUNT_ID?: string;
  // Optional: your name and accent colour (a hex like "#2f6fde"). Admins can
  // also set them on Setup, which takes over from these.
  BRAND_NAME?: string;
  BRAND_ACCENT?: string;
}

// The brand, read at most every 30 seconds per Worker instance.
let brandCache: { at: number; saved: string | null } | null = null;
async function savedBrand(store: D1Database): Promise<string | null> {
  if (brandCache && Date.now() - brandCache.at < 30_000) return brandCache.saved;
  const row = await store.prepare("SELECT value FROM settings WHERE key = 'brand'").first<{ value: string }>().catch(() => null);
  brandCache = { at: Date.now(), saved: row?.value ?? null };
  return brandCache.saved;
}

// The time ranges a dashboard can show. The rollups keep 90 days.
const RANGES = [7, 30, 90] as const;
const DEFAULT_RANGE = 30;

function rangeFrom(value: string | null | undefined): number {
  const days = Number(value);
  return (RANGES as readonly number[]).includes(days) ? days : DEFAULT_RANGE;
}

// What a dashboard page shows: the time range, and the value each filter
// picked (null: all values). Read from the address, so any view can be shared.
interface View {
  range: number;
  picks: Map<string, string | null>;
  page: string | null; // a page of the dashboard, when it has pages
}

function viewFrom(params: URLSearchParams, dashboard: Dashboard): View {
  const picks = new Map<string, string | null>();
  for (const f of dashboard.filters) {
    const value = params.get(f.segment);
    // Not in the address: the dashboard's default. Empty: all values.
    picks.set(f.segment, value === null ? f.default : value === "" ? null : value.slice(0, 200));
  }
  const page = params.get("page");
  return { range: rangeFrom(params.get("range")), picks, page: page && /^[a-z0-9-]{1,80}$/.test(page) ? page : null };
}

// The address for a view, with every filter spelled out.
function viewQuery(view: View, changes: { range?: number; page?: string } = {}): string {
  const params = new URLSearchParams({ range: String(changes.range ?? view.range) });
  for (const [segment, value] of view.picks) params.set(segment, value ?? "");
  const page = changes.page ?? view.page;
  if (page) params.set("page", page);
  return params.toString();
}

export default {
  // Every page goes out with your name and accent.
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return keepOutOfSearch(await themed(await handle(request, env, ctx), env));
  },

  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    return scheduled(controller, env);
  },
} satisfies ExportedHandler<Env>;

async function handle(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  {
    const url = new URL(request.url);
    // d1-metrics brings its own database up to date (once per instance), so a
    // fresh deploy needs no migration step.
    try {
      await ensureMigrated(env.METRICS_DB, migrations);
    } catch (error) {
      console.error("Migrations", error);
      return html(storeNotReadyPage((error instanceof Error ? error.message : String(error)).replace(/^D1_ERROR:\s*/, "")), 503);
    }
    // AI clients: a personal token instead of Cloudflare Access (see /connect).
    // Share links: a read-only dashboard for anyone with the link.
    if (url.pathname.startsWith("/s/")) return sharedView(request, url, env);
    if (url.pathname === "/mcp") {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
      return mcpEndpoint(request, env);
    }
    const mode = authMode(env);
    // Without Access, d1-metrics signs people in itself, with passkeys.
    if (mode === "passkeys") {
      const oauth = await oauthEndpoint(request, url, env);
      if (oauth) return oauth;
    }
    if (mode === "passkeys" && !isDevSignIn(request, url, env)) {
      const handled = await passkeyRoutes(request, url, env);
      if (handled) return handled;
    }
    const email = await signedInEmail(request, url, env);
    if (email === MISCONFIGURED) {
      return text("d1-metrics' sign-in is half set up: set both ACCESS_TEAM_DOMAIN and ACCESS_AUD in wrangler.jsonc for Cloudflare Access, or neither for passkeys.", 500);
    }
    if (!email) {
      if (mode !== "passkeys") return text("Sign-in required: put Cloudflare Access in front of this Worker.", 401);
      if (request.method !== "GET") return text("Sign in first.", 401);
      return Response.redirect(`${url.origin}/signin?next=${encodeURIComponent(url.pathname + url.search)}`, 302);
    }
    const adminEmails = parseEmails(env.ADMIN_EMAILS);
    let who: Person;
    try {
      who = await whoIs(env.METRICS_DB, email, adminEmails);
    } catch (error) {
      // Nothing works until d1-metrics' own database has its tables: say how.
      return html(storeNotReadyPage((error instanceof Error ? error.message : String(error)).replace(/^D1_ERROR:\s*/, "")), 503);
    }
    // The first person into a fresh deploy lands on Setup once.
    if (who.source === "first" && url.pathname === "/") return Response.redirect(`${url.origin}/setup?welcome=1`, 303);
    const checkInput = {
      who,
      adminEmails,
      devSignIn: isDevSignIn(request, url, env),
      accessTeam: accessConfig(env)?.teamDomain ?? null,
      passkeys: mode === "passkeys",
      store: env.METRICS_DB,
      metrics: (await metricsNow(env.METRICS_DB)).all,
    };
    // The dashboard visited last, so the sidebar's switcher can go back to it.
    const lastDashboard = request.headers.get("Cookie")?.match(/(?:^|;\s*)d1m_last=([a-z0-9-]{1,60})/)?.[1] ?? null;
    // Dashboards from files, then any made in the browser (starter dashboards).
    const stored = await storedDashboards(env.METRICS_DB);
    const dashboards: Dashboard[] = [...fileDashboards, ...stored.map((d) => asDashboard(d, escapeHtml))];
    const nav = (here: Dashboard | "explore" | "build" | "metrics" | "model" | "setup" | "people" | "starter" | "connect" | "dashboards" | null, range: number | null = null) =>
      buildNav(who, dashboards, lastDashboard, here, range, async () =>
        runChecks({ ...checkInput, sourceCheck: await rememberedCheck(env.METRICS_DB, "source"), tokenCheck: await rememberedCheck(env.METRICS_DB, "token") }),
      );
    const notAllowed = async (needs: Role) =>
      html(notAllowedPage(who, await nav(null), needs, await adminList(env.METRICS_DB, adminEmails)), 403);

    if (url.pathname === "/setup/source") {
      if (!can(who.role, "manage_people")) return notAllowed("admin");
      if (request.method !== "POST") return Response.redirect(`${url.origin}/setup`, 303);
      if (request.headers.get("Origin") !== url.origin) return text("Changes must come from this site.", 403);
      const id = String((await request.formData()).get("database") ?? "");
      let next: D1Info | null = null;
      if (id) {
        if (!env.CF_API_TOKEN || !env.CF_ACCOUNT_ID) return Response.redirect(`${url.origin}/setup?switch=no-token`, 303);
        // Only a database the token can see right now.
        const found = await listDatabases(env.CF_API_TOKEN.trim(), env.CF_ACCOUNT_ID.trim()).catch(() => null);
        next = found?.find((d) => d.id === id) ?? null;
        if (!next) return Response.redirect(`${url.origin}/setup?switch=not-found`, 303);
      } else if (!env.SOURCE_DB) {
        return Response.redirect(`${url.origin}/setup?switch=no-binding`, 303);
      }
      if (await chooseDatabase(env.METRICS_DB, next)) {
        // Recount from the new database after answering, so the page comes back at once.
        ctx.waitUntil(
          (async () => {
            const source = await sourceOf(env);
            await scheduledRefresh(source.db, env.METRICS_DB, (await metricsNow(env.METRICS_DB)).all, "switch", who.email);
            await rememberCheck(env.METRICS_DB, await checkSource(source.connected ? source.db : undefined, source.chosen));
          })().catch(() => {}),
        );
        return Response.redirect(`${url.origin}/setup?switch=done`, 303);
      }
      return Response.redirect(`${url.origin}/setup`, 303);
    }

    if (url.pathname === "/setup/digest" && request.method === "POST") {
      if (!can(who.role, "manage_people")) return notAllowed("admin");
      if (request.headers.get("Origin") !== url.origin) return text("Changes must come from this site.", 403);
      const form = await request.formData();
      const action = String(form.get("action") ?? "");
      const current = await digestSettings(env.METRICS_DB);
      let note = "";
      if (action === "off") {
        await writeDigestSettings(env.METRICS_DB, null);
        note = "off";
      } else {
        const typed = String(form.get("url") ?? "").trim();
        const next: DigestSettings = {
          url: typed || current?.url || "",
          day: Number(form.get("day") ?? 1),
          hour: Number(form.get("hour") ?? 9),
          tz: validTz(form.get("tz")) ? String(form.get("tz")) : "UTC",
          origin: url.origin,
          lastSent: current?.lastSent,
          lastAt: current?.lastAt,
          lastError: current?.lastError ?? null,
        };
        if (!okHook(next.url)) return Response.redirect(`${url.origin}/setup?digest=bad#digest`, 303);
        const saved = parseDigest(JSON.stringify(next))!;
        if (action === "test") {
          const error = await sendDigest(env, saved, true);
          await writeDigestSettings(env.METRICS_DB, { ...saved, lastAt: Date.now(), lastError: error });
          note = error ? "failed" : "sent";
        } else {
          await writeDigestSettings(env.METRICS_DB, saved);
          note = "saved";
        }
      }
      return Response.redirect(`${url.origin}/setup?digest=${note}#digest`, 303);
    }

    if (url.pathname === "/setup/look" && request.method === "POST") {
      if (!can(who.role, "manage_people")) return notAllowed("admin");
      if (request.headers.get("Origin") !== url.origin) return text("Changes must come from this site.", 403);
      const form = await request.formData();
      if (form.get("action") === "reset") await env.METRICS_DB.prepare("DELETE FROM settings WHERE key = 'brand'").run();
      else {
        const name = cleanName(String(form.get("name") ?? "")) ?? DEFAULT_NAME;
        const accent = parseHex(String(form.get("accent") ?? "")) ?? DEFAULT_ACCENT;
        await env.METRICS_DB.prepare(
          `INSERT INTO settings (key, value, updated_at) VALUES ('brand', ?1, ?2)
           ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        )
          .bind(JSON.stringify({ name, accent }), Date.now())
          .run();
      }
      brandCache = null;
      return Response.redirect(`${url.origin}/setup?look=1#look`, 303);
    }

    if (url.pathname === "/setup/sample") {
      if (!can(who.role, "manage_people")) return notAllowed("admin");
      if (request.method !== "POST") return Response.redirect(`${url.origin}/setup`, 303);
      if (request.headers.get("Origin") !== url.origin) return text("Changes must come from this site.", 403);
      // Only the SOURCE_DB binding, never a database chosen through the API token.
      const source = await sourceOf(env);
      if (source.chosen || !env.SOURCE_DB) return Response.redirect(`${url.origin}/setup?switch=not-empty`, 303);
      if ((await fillSample(env.SOURCE_DB, sample)) !== "filled") return Response.redirect(`${url.origin}/setup?switch=not-empty`, 303);
      ctx.waitUntil(
        (async () => {
          await scheduledRefresh(env.SOURCE_DB!, env.METRICS_DB, (await metricsNow(env.METRICS_DB)).all, "switch", who.email);
          await rememberCheck(env.METRICS_DB, await checkSource(env.SOURCE_DB));
        })().catch((error) => console.error("Sample refresh", error)),
      );
      return Response.redirect(`${url.origin}/setup?switch=sample`, 303);
    }

    if (url.pathname === "/setup") {
      if (!can(who.role, "manage_people")) return notAllowed("admin");
      // The one page that checks your app's database live, and remembers the answer.
      const source = await sourceOf(env);
      let databases: D1Info[] = [];
      const [sourceCheck, tokenCheck] = await Promise.all([
        checkSource(source.connected ? source.db : undefined, source.chosen),
        checkToken(env.CF_API_TOKEN, env.CF_ACCOUNT_ID, async (token, account) => (databases = await listDatabases(token, account))),
      ]);
      await Promise.all([rememberCheck(env.METRICS_DB, sourceCheck), rememberCheck(env.METRICS_DB, tokenCheck)]);
      const checks = await runChecks({ ...checkInput, sourceCheck, tokenCheck });
      const picker = databases.length ? { databases, chosenId: source.chosen?.id ?? null, hasBinding: Boolean(env.SOURCE_DB) } : null;
      const reads = { days: await readsByDay(env.METRICS_DB, 14), binding: !source.chosen };
      const brand = pickBrand(await savedBrand(env.METRICS_DB), env);
      const theme = resolveTheme(brand);
      const look = { name: theme.name, accent: theme.accent, from: brand.from, notes: theme.notes, saved: url.searchParams.has("look") };
      const digest = await digestSettings(env.METRICS_DB);
      const digestView = {
        settings: digest ? { ...digest, channel: channelOf(digest.url), host: new URL(digest.url).host } : null,
        note: url.searchParams.get("digest"),
      };
      return html(setupPage(who, await nav("setup"), checks, url.searchParams.has("welcome"), picker, url.searchParams.get("switch"), reads, look, digestView));
    }

    if (url.pathname === "/authorize") {
      // An AI app asks to connect (passkey sign-in): the person is signed in, and approves.
      if (mode !== "passkeys") return text("With Cloudflare Access, AI apps sign in through Access (Managed OAuth).", 404);
      const q = request.method === "POST" ? new URLSearchParams(await request.text()) : url.searchParams;
      const ask = await readAuthorize(env.METRICS_DB, q).catch(() => ({ page: "OAuth isn't set up yet: an admin needs to run the latest migration." }));
      if ("redirect" in ask) return Response.redirect(ask.redirect, 302);
      if ("page" in ask) return html(authorizePage(who, await nav(null), { problem: ask.page }), 400);
      if (request.method === "POST") {
        if (request.headers.get("Origin") !== url.origin) return text("Approvals must come from this site.", 403);
        return Response.redirect(q.get("decision") === "allow" ? await approve(env.METRICS_DB, ask, who.email) : deny(ask), 302);
      }
      const page = html(
        authorizePage(who, await nav(null), {
          app: ask.client.name,
          returnsTo: new URL(ask.redirectUri).host,
          role: who.role,
          fields: [...url.searchParams.entries()],
        }),
      );
      // Nobody frames the approval page.
      page.headers.set("X-Frame-Options", "DENY");
      page.headers.set("Content-Security-Policy", "frame-ancestors 'none'");
      return page;
    }

    if (url.pathname === "/dashboards") {
      const known = await metricsNow(env.METRICS_DB);
      const cards = dashboards.map((d) => {
        const opening = d.blocks.find((b) => b.type === "html" && b.html.startsWith("<p>"));
        const owner = d.stored ? stored.find((x) => x.slug === d.slug)?.createdBy : null;
        return {
          title: d.title,
          href: d.slug === "main" ? "/" : `/d/${d.slug}`,
          brief: opening && opening.type === "html" ? opening.html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'") : "",
          metrics: dashboardMetricIds(d, known.saved).length,
          from: d.stored ? `Made here${owner ? ` by ${owner}` : ""}` : "File in the repo",
          current: d.slug === (lastDashboard ?? "main"),
        };
      });
      return html(dashboardsPage(who, await nav("dashboards"), cards, can(who.role, "explore")));
    }

    if (url.pathname === "/connect") {
      const notice: { error?: string; done?: string } = {};
      let made: string | null = null;
      if (request.method === "POST") {
        if (request.headers.get("Origin") !== url.origin) return text("Changes must come from this site.", 403);
        const form = await request.formData();
        try {
          if (form.get("action") === "revoke") {
            notice.done = (await revokeToken(env.METRICS_DB, who.email, String(form.get("id") ?? ""))) ? "Revoked. Clients using it stop working now." : "That token was already gone.";
          } else if (form.get("action") === "disconnect") {
            notice.done = (await revokeApp(env.METRICS_DB, who.email, String(form.get("id") ?? ""))) ? "Disconnected. The app stops working now." : "That app was already disconnected.";
          } else {
            const result = await createToken(env.METRICS_DB, who.email, String(form.get("name") ?? ""));
            if ("token" in result) made = result.token;
            else notice.error = result.problem;
          }
        } catch {
          notice.error = "Tokens need the latest migration: ask an admin to run npx wrangler d1 migrations apply METRICS_DB --remote.";
        }
      }
      const tokens = await listTokens(env.METRICS_DB, who.email).catch(() => []);
      const page = html(connectPage(who, await nav("connect"), { origin: url.origin, tokens, apps: mode === "passkeys" ? await listApps(env.METRICS_DB, who.email).catch(() => []) : [], made, notice, role: who.role, admin: can(who.role, "manage_people"), access: mode === "access" }));
      // A page holding a new token is never cached.
      page.headers.set("Cache-Control", "no-store");
      return page;
    }

    if (url.pathname === "/account") {
      const notice: { error?: string; done?: string } = {};
      if (url.searchParams.has("added")) notice.done = "Added a passkey for this device.";
      if (request.method === "POST" && mode === "passkeys") {
        if (request.headers.get("Origin") !== url.origin) return text("Changes must come from this site.", 403);
        const form = await request.formData();
        const problem = await removePasskey(env.METRICS_DB, who.email, String(form.get("id") ?? ""));
        if (problem) notice.error = problem;
        else notice.done = "Removed that passkey.";
      }
      const passkeys = mode === "passkeys" ? await listPasskeys(env.METRICS_DB, who.email).catch(() => []) : [];
      return html(accountPage(who, await nav(null), { mode: mode === "passkeys" ? "passkeys" : "access", passkeys, notice }));
    }

    if (url.pathname === "/people") {
      if (!can(who.role, "manage_people")) return notAllowed("admin");
      const notice: { error?: string; done?: string } = {};
      let link: { email: string; url: string } | null = null;
      if (request.method === "POST") {
        if (request.headers.get("Origin") !== url.origin) return text("Changes must come from this site.", 403);
        const form = await request.formData();
        const target = String(form.get("email") ?? "");
        const email = normalizeEmail(target);
        // The row's Remove and Sign-in link buttons send role too, after its
        // dropdown: the button that was pressed wins.
        const roles = form.getAll("role").map(String);
        const role = (roles.includes("remove") ? "remove" : roles.includes("invite") ? "invite" : (roles[0] ?? "")) as Role | "remove" | "invite";
        if (role === "invite") {
          // Passkeys: a one-time link for someone listed, new or locked out.
          if (mode !== "passkeys" || !(await stillListed(env, email))) notice.error = "Add them first.";
          else link = { email, url: `${url.origin}/invite/${await createInvite(env.METRICS_DB, email, who.email)}` };
        } else {
          const isNew = !(await stillListed(env, email));
          const error = await changePerson(env.METRICS_DB, who, adminEmails, { email: target, role });
          if (error) notice.error = error;
          else {
            notice.done = role === "remove" ? `Removed ${email}.` : `${email} is now ${role === "viewer" ? "a viewer" : `an ${role}`}.`;
            if (mode === "passkeys" && role === "remove") {
              // Their passkeys, sessions and links go with them.
              await env.METRICS_DB.batch([
                env.METRICS_DB.prepare("DELETE FROM passkeys WHERE email = ?1").bind(email),
                env.METRICS_DB.prepare("DELETE FROM invites WHERE email = ?1").bind(email),
              ]);
              await endAllSessions(env.METRICS_DB, email);
            } else if (mode === "passkeys" && isNew) {
              link = { email, url: `${url.origin}/invite/${await createInvite(env.METRICS_DB, email, who.email)}` };
            }
          }
        }
      }
      const response = html(
        peoplePage(who, await nav("people"), await listPeople(env.METRICS_DB), adminEmails, notice, url.origin, mode === "passkeys" ? { link } : null),
      );
      if (link) response.headers.set("Cache-Control", "no-store");
      return response;
    }

    if (url.pathname === "/explore") {
      if (!can(who.role, "explore")) return notAllowed("editor");
      const source = await sourceOf(env);
      let result: ExploreResult | null = null;
      let saving = "";
      if (request.method === "POST") {
        // Only from our own page, so another site can't make a signed-in browser run queries.
        if (request.headers.get("Origin") !== url.origin) return text("Queries must come from this site.", 403);
        const form = await request.formData();
        const sql = String(form.get("sql") ?? "");
        result = await runQuery(source.db, env.METRICS_DB, sql, who.email);
        if (result.outcome === "ok") {
          const panel = await savePanel(source.db, env.METRICS_DB, form, result, who.email, dashboards);
          if ("redirect" in panel) return Response.redirect(`${url.origin}${panel.redirect}`, 303);
          saving = panel.html;
        }
      }
      return html(explorePage(who, await nav("explore"), result, saving, await readSchema(source.db).catch(() => []), source.name));
    }

    const drilling = url.pathname.match(/^\/drill\/([A-Za-z0-9_]+)$/);
    if (drilling) {
      // Raw rows from your app's database: editors and admins, as with Explore.
      if (!can(who.role, "explore")) return notAllowed("editor");
      const metric = (await metricsNow(env.METRICS_DB)).all.find((m) => m.id === drilling[1]);
      if (!metric) return text("Unknown metric", 404);
      const q = url.searchParams;
      const day = q.get("day") ?? "";
      const group = q.has("group") ? q.get("group")! : null;
      const segment = metric.segment && q.has("segment") ? q.get("segment")! : null;
      // Back to the dashboard as it was, and only ever to this site.
      const backParam = q.get("back") ?? "/";
      const back = backParam.startsWith("/") && !backParam.startsWith("//") ? backParam : "/";
      const href = (g: string | null) => {
        const next = new URLSearchParams({ day, back });
        if (segment !== null) next.set("segment", segment);
        if (g !== null) next.set("group", g);
        return `/drill/${metric.id}?${next}`;
      };
      // The day's numbers as the dashboard has them, per group.
      const counts = await env.METRICS_DB.prepare(
        "SELECT group_key, value FROM rollups WHERE metric_id = ?1 AND day = ?2 AND segment_key = ?3",
      )
        .bind(metric.id, day, segment ?? "")
        .all<{ group_key: string; value: number }>()
        .catch(() => ({ results: [] as { group_key: string; value: number }[] }));
      const total = counts.results.find((r) => r.group_key === "")?.value ?? null;
      const groups = metric.groupBy
        ? counts.results.filter((r) => r.group_key !== "").sort((a, b) => b.value - a.value).map((r) => ({ key: r.group_key, value: r.value }))
        : [];
      // Which columns this editor picked for the metric, if any.
      const pickKey = `drill:${metric.id}`;
      if (request.method === "POST") {
        if (request.headers.get("Origin") !== url.origin) return text("Changes must come from this site.", 403);
        const form = await request.formData();
        if (form.get("action") === "reset") await env.METRICS_DB.prepare("DELETE FROM settings WHERE key = ?1").bind(pickKey).run();
        else {
          const picked = form.getAll("column").map(String).slice(0, 200);
          await env.METRICS_DB.prepare(
            `INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
          )
            .bind(pickKey, JSON.stringify(picked), Date.now())
            .run();
        }
        return Response.redirect(`${url.origin}${href(group)}`, 303);
      }
      const picked = parsePicked(
        (await env.METRICS_DB.prepare("SELECT value FROM settings WHERE key = ?1").bind(pickKey).first<{ value: string }>().catch(() => null))?.value,
      );
      const found = await readDayRows(env, metric, { day, group, segment });
      let { columns, rows } = found;
      const { problem, whole } = found;
      const pick = shownColumns(columns, picked);
      const allColumns = columns;
      columns = pick.shown.map((i) => allColumns[i]!);
      rows = rows.map((r) => pick.shown.map((i) => r[i]));
      const filter = metric.segment && segment !== null ? dashboards.flatMap((d) => d.filters).find((f) => f.segment === metric.segment) : null;
      return html(
        drillPage(who, await nav(null), {
          metric,
          day,
          group,
          groups,
          total: group === null ? total : (groups.find((g) => g.key === group)?.value ?? null),
          columns,
          rows: rows.slice(0, DRILL_LIMIT),
          more: rows.length > DRILL_LIMIT,
          problem,
          back,
          href,
          filtered: filter ? `${filter.label}: ${segment}` : null,
          whole,
          offered: pick.offered,
          picked: picked !== null && pick.shown.length < pick.offered.length,
          secret: pick.secret,
        }),
      );
    }

    if (url.pathname === "/build") {
      if (!can(who.role, "explore")) return notAllowed("editor");
      const source = await sourceOf(env);
      let tables: Table[] = [];
      try {
        tables = await readTables(source.db);
      } catch {
        // no database yet: the table menu is empty, and Setup says why
      }
      const edits = parseModelEdits(
        (await env.METRICS_DB.prepare("SELECT value FROM settings WHERE key = ?1").bind(`model:${source.chosen?.id ?? "binding"}`).first<{ value: string }>().catch(() => null))?.value,
      );
      const model = buildModel(tables, await sqliteParser(), edits);
      // Only settled links: a suggestion is used once it's confirmed.
      const links = model.links.filter((l) => l.source !== "suggested");
      const q = url.searchParams;
      const table = tables.some((t) => t.name === q.get("table")) ? q.get("table")! : "";
      const options = table ? optionsFor(tables, links, table) : null;
      // A new table starts with its most likely time column.
      const time = q.has("time") ? q.get("time")! : (options?.times.find((t) => t === "created_at") ?? options?.times[0] ?? "");
      const choice: Choice = {
        table,
        measure: q.get("measure") ?? "",
        time,
        split: q.get("split") ?? "",
        filters: [0, 1].map((i) => ({
          column: q.get(`f${i}c`) ?? "",
          op: (FILTER_OPS.some(([op]) => op === q.get(`f${i}o`)) ? q.get(`f${i}o`) : "is") as Choice["filters"][number]["op"],
          value: q.get(`f${i}v`) ?? "",
        })),
      };
      const splitLabel = options?.splits.find((x) => x.value === choice.split)?.label ?? null;
      // The name follows the choices until someone types their own.
      const suggested = table ? suggestName(choice, splitLabel) : "";
      const typed = (q.get("name") ?? "").trim();
      const name = typed && typed !== (q.get("autoname") ?? "") ? typed : suggested;
      const built = table ? buildQuery(tables, links, choice) : null;
      const problems: string[] = built && "problem" in built ? [built.problem] : [];
      let preview = "";
      if (built && "sql" in built && q.get("preview") === "1") {
        const checked = checkQuery(await sqliteParser(), built.sql);
        if (!checked.ok) problems.push(checked.reason);
        else {
          try {
            // How times are stored, from a few values.
            let timeUnit: Draft["timeUnit"] = "ms";
            if (built.timeColumn) {
              const sample = source.db.prepare(`SELECT ${quoteId(built.timeColumn)} AS v FROM ${quoteId(table)} WHERE ${quoteId(built.timeColumn)} IS NOT NULL LIMIT 20`);
              const { results } = await sample.all<{ v: unknown }>();
              const unit = guessUnit(results.map((r) => r.v));
              if (!unit) problems.push(`${built.timeColumn} doesn't hold times d1-metrics can read (Unix seconds, milliseconds, or dates as text).`);
              timeUnit = unit ?? "ms";
            }
            const draft: Draft = {
              name: name.slice(0, 80),
              id: slugOf(name),
              description: "",
              kind: built.kind,
              timeColumn: built.timeColumn,
              timeUnit,
              groupBy: built.groupBy,
              sum: built.sum,
              segment: "",
              format: "number",
            };
            // Every column the query returns: the table's own, plus a joined split.
            const columns = [...tables.find((t) => t.name === table)!.columns.map((col) => col.name), built.groupBy].filter(Boolean);
            problems.push(...checkDraft(draft, built.sql, columns));
            if (!problems.length) {
              const counted = await previewDraft(source.db, draft, built.sql);
              await recordReads(env.METRICS_DB, "explore", counted.rowsRead);
              const known = await metricsNow(env.METRICS_DB);
              if (known.all.some((m) => m.id === draft.id)) problems.push(`There's already a metric called "${draft.id}": give this one another name.`);
              else preview = renderPreview(counted, metricFile(draft, built.sql), escapeHtml, renderAddToDashboard(draft, built.sql, dashboards, escapeHtml));
            }
          } catch (error) {
            problems.push(`Counting it failed: ${plainError(error instanceof Error ? error.message : String(error))}`);
          }
        }
      }
      return html(
        builderPage(who, await nav("build"), {
          tables: tables.map((t) => t.name),
          choice,
          options,
          name,
          suggested,
          sql: built && "sql" in built ? built.sql : null,
          problems,
          preview,
          suggestions: model.links.filter((l) => l.source === "suggested").length,
        }),
      );
    }

    if (url.pathname === "/starter") {
      // A dashboard drawn up from the database's tables: editors and admins.
      if (!can(who.role, "explore")) return notAllowed("editor");
      const source = await sourceOf(env);
      let tables: Table[] = [];
      let problem: string | null = null;
      try {
        tables = await readTables(source.db);
      } catch (error) {
        problem = plainError(error instanceof Error ? error.message : String(error));
      }
      const parse = await sqliteParser();
      const edits = parseModelEdits(
        (await env.METRICS_DB.prepare("SELECT value FROM settings WHERE key = ?1").bind(`model:${source.chosen?.id ?? "binding"}`).first<{ value: string }>().catch(() => null))?.value,
      );
      const links = buildModel(tables, parse, edits).links.filter((l) => l.source !== "suggested");
      const known = await metricsNow(env.METRICS_DB);
      const takenIds = known.all.map((m) => m.id);
      const form = request.method === "POST" ? await request.formData() : null;
      const template = templateById(form ? String(form.get("template") ?? "") : url.searchParams.get("template"));

      // No template picked yet: the gallery, each card saying how much of it fits.
      if (!template) {
        return html(
          templateGallery(who, await nav("starter"), {
            database: source.name,
            problem,
            cards: TEMPLATES.map((t) => {
              const fit = planTemplate(t, tables, links, takenIds);
              return { id: t.id, title: t.title, blurb: t.blurb, picture: t.picture(), fits: fit.proposals.length, of: t.recipes.length ? fit.proposals.length + fit.missing.length : null };
            }),
          }),
        );
      }
      const { proposals: plan, missing } = planTemplate(template, tables, links, takenIds);

      if (form) {
        if (request.headers.get("Origin") !== url.origin) return text("Changes must come from this site.", 403);
        const picked = new Set(form.getAll("pick").map(String));
        const title = cleanTitle(String(form.get("title") ?? "")) || (template.recipes.length ? template.title : starterTitle(source.name));
        const chosen = plan.flatMap((p) => {
          const unit = String(form.get(`unit:${p.id}`) ?? "");
          return picked.has(p.id) && ["ms", "s", "text"].includes(unit) ? [{ proposal: p, unit: unit as Draft["timeUnit"] }] : [];
        });
        const { slug, made } = await makeDashboard(env, who.email, source, tables, template, title, chosen);
        if (!made.length) return Response.redirect(`${url.origin}/starter?template=${template.id}&none=1`, 303);
        return Response.redirect(`${url.origin}/d/${slug}?made=${made.length}`, 303);
      }

      // How each table stores its times: a few values from each.
      const proposals = await sampleUnits(env, source, plan);
      return html(
        starterPage(who, await nav("starter"), {
          template: { id: template.id, title: template.title, blurb: template.blurb, picture: template.picture(), auto: !template.recipes.length },
          title: template.recipes.length ? template.title : starterTitle(source.name),
          database: source.name,
          proposals,
          missing,
          problem: problem ?? (url.searchParams.has("none") ? "None of those could be saved. Pick at least one that can be counted." : null),
        }),
      );
    }

    if (url.pathname === "/model") {
      if (!can(who.role, "explore")) return notAllowed("editor");
      const source = await sourceOf(env);
      // Edits are kept per database: another database gets its own model.
      const modelKey = `model:${source.chosen?.id ?? "binding"}`;
      const stored = await env.METRICS_DB.prepare("SELECT value FROM settings WHERE key = ?1").bind(modelKey).first<{ value: string }>().catch(() => null);
      const edits = parseModelEdits(stored?.value);
      if (request.method === "POST") {
        if (request.headers.get("Origin") !== url.origin) return text("Changes must come from this site.", 403);
        const form = await request.formData();
        const action = String(form.get("action") ?? "");
        const split = (v: unknown) => {
          const [table, ...rest] = String(v ?? "").split(".");
          return { table: table ?? "", column: rest.join(".") };
        };
        const change: ModelEdit | null =
          action === "add"
            ? { action: "add", link: { from: split(form.get("from")), to: split(form.get("to")) } }
            : ["confirm", "reject", "restore", "remove"].includes(action)
              ? ({ action, key: String(form.get("key") ?? "") } as ModelEdit)
              : null;
        let notice = "";
        if (change?.action === "add" && change.link.from.table === change.link.to.table && change.link.from.column === change.link.to.column) {
          notice = "A column can't point at itself.";
        } else if (change) {
          await env.METRICS_DB.prepare(
            `INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
          )
            .bind(modelKey, JSON.stringify(editModel(edits, change)), Date.now())
            .run();
          notice = { add: "Added the link.", confirm: "Confirmed.", reject: "Set aside.", restore: "Brought back.", remove: "Removed." }[change.action];
        }
        return Response.redirect(`${url.origin}/model${notice ? `?done=${encodeURIComponent(notice)}` : ""}`, 303);
      }
      let tables: Table[] = [];
      try {
        tables = await readTables(source.db);
      } catch {
        // no database connected yet: an empty model, and Setup says why
      }
      const model = buildModel(tables, await sqliteParser(), edits);
      return html(
        modelPage(
          who,
          await nav("model"),
          model,
          tables.map((t) => ({ name: t.name, columns: t.columns.map((c) => c.name) })),
          source.name,
          url.searchParams.get("done"),
        ),
      );
    }

    if (url.pathname === "/metrics/export.zip") {
      if (!can(who.role, "explore")) return notAllowed("editor");
      const known = await metricsNow(env.METRICS_DB);
      const zip = exportZip(known.all, placements(dashboards, known.saved));
      return new Response(zip, {
        headers: {
          "content-type": "application/zip",
          "content-disposition": `attachment; filename="d1-metrics-${new Date().toISOString().slice(0, 10)}.zip"`,
        },
      });
    }

    if (url.pathname === "/metrics") {
      if (!can(who.role, "explore")) return notAllowed("editor");
      let outcome: ImportOutcome | null = null;
      if (request.method === "POST") {
        if (request.headers.get("Origin") !== url.origin) return text("Imports must come from this site.", 403);
        const form = await request.formData();
        const uploads = form.getAll("files").filter((f): f is File => typeof f !== "string");
        const { files, problems } = await filesFromUpload(uploads);
        const chosen = String(form.get("dashboard") ?? "");
        const known = await metricsNow(env.METRICS_DB);
        const results = files.length
          ? await importFiles((await sourceOf(env)).db, env.METRICS_DB, files, {
              dashboard: dashboards.some((d) => d.slug === chosen) ? chosen : null,
              email: who.email,
              metricIds: known.all.map((m) => m.id),
              dashboards: dashboards.map((d) => ({ slug: d.slug, title: d.title })),
            })
          : [];
        if (!files.length && !problems.length) problems.push("Pick one or more .sql metric files, or a .zip of them.");
        outcome = { problems, results };
      }
      const known = await metricsNow(env.METRICS_DB);
      const at = placements(dashboards, known.saved);
      const savedBy = new Map(known.saved.map((s) => [s.metric.id, s.createdBy]));
      const rows = known.all.map((metric) => {
        const slug = at.get(metric.id);
        const d = dashboards.find((x) => x.slug === slug);
        return { metric, dashboard: d ? { slug: d.slug, title: d.title } : null, savedBy: savedBy.get(metric.id) ?? null };
      });
      return html(metricsPage(who, await nav("metrics"), rows, dashboards, outcome));
    }

    const charting = url.pathname.match(/^\/metrics\/([A-Za-z0-9_]+)\/chart$/);
    if (charting) {
      if (!can(who.role, "explore")) return notAllowed("editor");
      if (request.method !== "POST") return text("Use the chart style buttons.", 405);
      if (request.headers.get("Origin") !== url.origin) return text("Changes must come from this site.", 403);
      const id = charting[1]!;
      const known = await metricsNow(env.METRICS_DB);
      if (!known.all.some((m) => m.id === id)) return text("Unknown metric", 404);
      const style = String((await request.formData()).get("chart") ?? "");
      if ((CHART_STYLES as string[]).includes(style)) {
        await env.METRICS_DB.prepare(
          `INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
           ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        )
          .bind(`chart:${id}`, style, Date.now())
          .run();
      }
      // Back to the page it was changed on, at the same card.
      const from = request.headers.get("Referer");
      const back = from && new URL(from).origin === url.origin ? new URL(from) : new URL("/", url.origin);
      back.hash = id;
      return Response.redirect(back.toString(), 303);
    }

    const displaying = url.pathname.match(/^\/metrics\/([A-Za-z0-9_]+)\/display$/);
    if (displaying) {
      if (!can(who.role, "explore")) return notAllowed("editor");
      if (request.method !== "POST") return text("Use the Show as button.", 405);
      if (request.headers.get("Origin") !== url.origin) return text("Changes must come from this site.", 403);
      const display = (await request.formData()).get("display") === "number" ? "number" : "chart";
      await setDisplay(env.METRICS_DB, displaying[1]!, display);
      const back = (await listSaved(env.METRICS_DB)).find((s) => s.metric.id === displaying[1])?.dashboard;
      return Response.redirect(`${url.origin}${!back || back === "main" ? "/" : `/d/${back}`}#${displaying[1]}${display === "number" ? "-number" : ""}`, 303);
    }

    const removing = url.pathname.match(/^\/metrics\/([A-Za-z0-9_]+)\/remove$/);
    if (removing) {
      if (!can(who.role, "explore")) return notAllowed("editor");
      if (request.method !== "POST") return text("Use the Remove button.", 405);
      if (request.headers.get("Origin") !== url.origin) return text("Changes must come from this site.", 403);
      const back = (await listSaved(env.METRICS_DB)).find((s) => s.metric.id === removing[1])?.dashboard;
      const removed = await removeSaved(env.METRICS_DB, removing[1]!);
      const path = !back || back === "main" ? "/" : `/d/${back}`;
      return Response.redirect(`${url.origin}${path}${removed ? `?removed=${encodeURIComponent(removing[1]!)}` : ""}`, 303);
    }

    if (url.pathname === "/refresh") {
      if (!can(who.role, "refresh")) return notAllowed("editor");
      return refreshNow(request, url, env, who.email);
    }

    const api = url.pathname.match(/^\/api\/metrics\/([A-Za-z0-9_]+)$/);
    if (api) {
      const metric = (await metricsNow(env.METRICS_DB)).all.find((m) => m.id === api[1]);
      if (!metric) return text("Unknown metric", 404);
      if (metric.kind === "list") {
        const result = await readList(env.METRICS_DB, metric.id);
        return Response.json({
          metric: metric.id,
          name: metric.name,
          kind: "list",
          refreshed_at: result ? new Date(result.refreshedAt).toISOString() : null,
          columns: result?.columns ?? [],
          rows: result?.rows ?? [],
        });
      }
      const range = rangeFrom(url.searchParams.get("range"));
      const pick = metric.segment ? url.searchParams.get(metric.segment) || null : null;
      const series = await readSeries(env.METRICS_DB, metric, range, pick);
      return Response.json({
        metric: metric.id,
        name: metric.name,
        timezone: "UTC",
        days: range,
        ...(metric.segment ? { segment: { column: metric.segment, value: pick } } : {}),
        refreshed_at: series.refreshedAt ? new Date(series.refreshedAt).toISOString() : null,
        kind: metric.kind,
        // A snapshot day that wasn't recorded is null, not 0.
        rows: series.rows.map((r, i) => ({ day: r.day, value: series.recorded[i] ? r.value : null })),
      });
    }

    // The home page is dashboards/main.md; any other file is served at /d/<name>.
    // No dashboards/main.md: home is the dashboard opened last (or the first),
    // and with none at all, New dashboard (or the list, for viewers).
    if (url.pathname === "/" && !dashboards.some((d) => d.slug === "main")) {
      const home = dashboards.find((d) => d.slug === lastDashboard) ?? dashboards[0];
      const to = home ? `/d/${home.slug}` : can(who.role, "explore") ? "/starter" : "/dashboards";
      return Response.redirect(`${url.origin}${to}${home ? url.search : ""}`, 302);
    }
    const slug = url.pathname === "/" ? "main" : url.pathname.match(/^\/d\/([a-z0-9-]+)$/)?.[1];
    const dashboard = dashboards.find((d) => d.slug === slug && !(slug === "main" && url.pathname !== "/"));
    if (dashboard) {
      const view = viewFrom(url.searchParams, dashboard);
      const known = await metricsNow(env.METRICS_DB);
      const options = await filterOptions(env.METRICS_DB, dashboard, known.all);
      const canEdit = can(who.role, "explore");
      const editing = canEdit && url.searchParams.has("edit");
      const layout = await layoutOf(env.METRICS_DB, dashboard.slug);

      let madeShare: string | null = null;
      // A layout change from edit mode: save it, then come back to the same card.
      if (request.method === "POST") {
        if (!canEdit) return notAllowed("editor");
        if (request.headers.get("Origin") !== url.origin) return text("Changes must come from this site.", 403);
        const form = await request.formData();
        const action = String(form.get("action") ?? "");
        const key = String(form.get("key") ?? "");
        // Share links: admins only, since they make numbers public.
        if (action === "share" || action === "unshare") {
          if (!can(who.role, "manage_people")) return notAllowed("admin");
          if (action === "unshare") {
            await revokeShare(env.METRICS_DB, String(form.get("id") ?? ""));
            return Response.redirect(`${url.origin}${url.pathname}${url.search}${url.search ? "&" : "?"}unshared=1`, 303);
          }
          const days = EXPIRIES.find(([label]) => label === String(form.get("expires") ?? ""))?.[1];
          madeShare = `${url.origin}/s/${await createShare(env.METRICS_DB, dashboard.slug, who.email, days === undefined ? 30 : days)}`;
        }
        // A dashboard made in the browser can be deleted, with its metrics.
        if (action === "deletedashboard" && dashboard.stored) {
          await env.METRICS_DB.prepare("DELETE FROM saved_metrics WHERE dashboard = ?1").bind(dashboard.slug).run();
          await env.METRICS_DB.prepare("DELETE FROM settings WHERE key = ?1").bind(`layout:${dashboard.slug}`).run();
          await writeStoredDashboards(env.METRICS_DB, stored.filter((d) => d.slug !== dashboard.slug));
          return Response.redirect(`${url.origin}/?deleted=${encodeURIComponent(dashboard.title)}`, 303);
        }
        const change: Edit | null = madeShare
          ? null
          : action === "reset"
            ? { action: "reset" }
            : action === "to"
              ? { action: "to", key, page: String(form.get("page") ?? "") }
              : action === "addpage"
                ? { action: "addpage", title: String(form.get("title") ?? "") }
                : action === "renamepage"
                  ? { action: "renamepage", page: String(form.get("page") ?? ""), title: String(form.get("title") ?? "") }
                  : action === "removepage"
                    ? { action: "removepage", page: String(form.get("page") ?? "") }
              : ["up", "down", "hide", "show", "chart", "number"].includes(action)
                ? ({ action, key } as Edit)
                : null;
        if (change) {
          const { order } = await renderBlocks(env.METRICS_DB, dashboard, view, known, canEdit, new Map(), layout, false, true);
          const next = edit(layout, order, change);
          await env.METRICS_DB.prepare(
            `INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
          )
            .bind(`layout:${dashboard.slug}`, JSON.stringify(next), Date.now())
            .run();
          // Back to where the card now is: as a chart, or as a number.
          const id = key.replace(/^[a-z]+:/, "").replace(/#\d+$/, "");
          const shownAs = next.display[key] ?? (key.startsWith("number:") ? "number" : "chart");
          // A new page opens; a removed one leaves for the first.
          if (change.action === "addpage" || change.action === "removepage") {
            const back = new URL(url.toString());
            const added = next.pages.find((p) => !layout.pages.some((q) => q.slug === p.slug));
            if (added) back.searchParams.set("page", added.slug);
            else back.searchParams.delete("page");
            return Response.redirect(back.toString(), 303);
          }
          const anchor = ["reset", "hide", "to", "renamepage"].includes(change.action) ? "" : `#${id}${shownAs === "number" ? "-number" : ""}`;
          return Response.redirect(`${url.origin}${url.pathname}${url.search}${anchor}`, 303);
        }
        // A new share link is shown on the page itself, once: no redirect.
        if (!madeShare) return Response.redirect(`${url.origin}${url.pathname}${url.search}`, 303);
      }
      const { pieces, oldestRefresh, hiddenCards, pages, page, brief } = await renderBlocks(
        env.METRICS_DB, dashboard, view, known, canEdit, await chartStyles(env.METRICS_DB), layout, editing,
      );
      const path = dashboard.slug === "main" ? "/" : `/d/${dashboard.slug}`;
      const wait = Number(url.searchParams.get("wait"));
      const response = html(
        dashboardPage({
          who,
          dashboard,
          nav: await nav(dashboard, view.range),
          path,
          range: view.range,
          ranges: RANGES,
          rangeHref: (days) => `${path}?${viewQuery(view, { range: days })}`,
          viewQuery: viewQuery(view),
          picks: view.picks,
          options,
          notice: url.searchParams.has("refreshed")
            ? "refreshed"
            : wait > 0
              ? { wait }
              : url.searchParams.get("added")
                ? { message: `Added ${known.all.find((m) => m.id === url.searchParams.get("added"))?.name ?? "the metric"}, counted from the last 90 days.` }
                : url.searchParams.get("removed")
                  ? { message: "Removed the metric and its counts." }
                  : url.searchParams.get("deleted")
                    ? { message: `Deleted ${url.searchParams.get("deleted")!.slice(0, 60)}.` }
                    : url.searchParams.get("made")
                      ? { message: `Made with ${url.searchParams.get("made")} metrics, counted from the last 90 days. Edit layout to rearrange, hide or delete.` }
                      : null,
          oldestRefresh,
          pieces,
          failing: can(who.role, "manage_people") ? await failingCount(env.METRICS_DB, known.all) : 0,
          layout: { canEdit, editing, edited: isEdited(layout), hidden: hiddenCards, stored: dashboard.stored ? known.saved.filter((x) => x.dashboard === dashboard.slug).length : null },
          share: can(who.role, "manage_people") && !editing
            ? { made: madeShare, links: await listShares(env.METRICS_DB, dashboard.slug).catch(() => []), access: mode === "access", revoked: url.searchParams.has("unshared") }
            : null,
          pages: pages.map((t) => ({ ...t, href: `${path}?${viewQuery(view, { page: t.slug })}${editing ? "&edit=1" : ""}` })),
          page,
          brief,
        }),
      );
      if (madeShare) response.headers.set("Cache-Control", "no-store");
      // Remembered for the sidebar's switcher: one click back here from any page.
      response.headers.append("Set-Cookie", `d1m_last=${dashboard.slug}; Path=/; Max-Age=31536000; SameSite=Lax; Secure; HttpOnly`);
      return response;
    }

    return text("Not found", 404);
  }
}

// The hourly cron (see wrangler.jsonc). Locally: `npm run refresh`.
async function scheduled(_controller: ScheduledController, env: Env): Promise<void> {
  await ensureMigrated(env.METRICS_DB, migrations);
  const source = await sourceOf(env);
  await scheduledRefresh(source.db, env.METRICS_DB, (await metricsNow(env.METRICS_DB)).all);
  // A refresh reads your app's database anyway: re-check it for Setup.
  await rememberCheck(env.METRICS_DB, await checkSource(source.connected ? source.db : undefined, source.chosen));
  // The weekly digest, once, in the hour chosen, after the counts are fresh.
  const digest = await digestSettings(env.METRICS_DB);
  const now = new Date();
  if (digest && isDue(digest, now)) {
    const error = await sendDigest(env, digest, false);
    await writeDigestSettings(env.METRICS_DB, { ...digest, lastSent: localNow(now, digest.tz).date, lastAt: now.getTime(), lastError: error });
  }
}

// "Refresh now": recount every metric, then go back to the page it was pressed on.
async function refreshNow(request: Request, url: URL, env: Env, email: string): Promise<Response> {
  if (request.method !== "POST") return text("Use the Refresh now button.", 405);
  // Only from our own pages, so another site can't make a signed-in browser press it.
  if (request.headers.get("Origin") !== url.origin) return text("Refresh must come from this site.", 403);

  const form = await request.formData();
  const back = String(form.get("back") ?? "/");
  const target = back === "/" || /^\/d\/[a-z0-9-]+$/.test(back) ? back : "/";
  // Go back to the same view: the range and filters, nothing else.
  const kept = new URLSearchParams();
  for (const [key, value] of new URLSearchParams(String(form.get("view") ?? ""))) {
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && !["refreshed", "wait", "added", "removed"].includes(key)) kept.set(key, value.slice(0, 200));
  }

  const source = await sourceOf(env);
  const result = await manualRefresh(source.db, env.METRICS_DB, (await metricsNow(env.METRICS_DB)).all, email);
  if (result.ok) await rememberCheck(env.METRICS_DB, await checkSource(source.connected ? source.db : undefined, source.chosen));
  kept.set(result.ok ? "refreshed" : "wait", result.ok ? "1" : String(result.retryInSeconds));
  return Response.redirect(`${url.origin}${target}?${kept}`, 303);
}

// How each metric is drawn, as chosen on its card. Default: bars.
async function chartStyles(store: D1Database): Promise<Map<string, ChartStyle>> {
  try {
    const { results } = await store.prepare("SELECT key, value FROM settings WHERE key LIKE 'chart:%'").all<{ key: string; value: string }>();
    return new Map(
      results.filter((r) => (CHART_STYLES as string[]).includes(r.value)).map((r) => [r.key.slice("chart:".length), r.value as ChartStyle]),
    );
  } catch {
    return new Map();
  }
}

// Every metric: the files built in at deploy, then those saved from Explore.
// ---------------------------------------------------------------- share links

async function sharedView(request: Request, url: URL, env: Env): Promise<Response> {
  const parts = url.pathname.split("/");
  const token = decodeURIComponent(parts[2] ?? "");
  const gone = () => {
    const r = html(sharedGonePage(), 404);
    r.headers.set("X-Robots-Tag", "noindex");
    return r;
  };
  if (request.method !== "GET" || parts.length !== 3) return gone();
  const link = await openShare(env.METRICS_DB, token).catch(() => null);
  if (!link) return gone();
  const stored = await storedDashboards(env.METRICS_DB);
  const dashboard = [...fileDashboards, ...stored.map((d) => asDashboard(d, escapeHtml))].find((d) => d.slug === link.dashboard);
  if (!dashboard) return gone();
  const view = viewFrom(url.searchParams, dashboard);
  const known = await metricsNow(env.METRICS_DB);
  const options = await filterOptions(env.METRICS_DB, dashboard, known.all);
  const layout = await layoutOf(env.METRICS_DB, dashboard.slug);
  const { pieces, oldestRefresh, pages, page, brief } = await renderBlocks(env.METRICS_DB, dashboard, view, known, false, await chartStyles(env.METRICS_DB), layout, false, false, true);
  const path = `/s/${encodeURIComponent(token)}`;
  const response = html(
    dashboardPage({
      who: { email: "", role: "viewer", source: "people" },
      dashboard,
      nav: null as unknown as Nav,
      path,
      range: view.range,
      ranges: RANGES,
      rangeHref: (days) => `${path}?${viewQuery(view, { range: days })}`,
      viewQuery: viewQuery(view),
      picks: view.picks,
      options,
      notice: null,
      failing: 0,
      oldestRefresh,
      pieces,
      layout: { canEdit: false, editing: false, edited: false, hidden: [], stored: null },
      share: null,
      shared: { name: resolveTheme(pickBrand(await savedBrand(env.METRICS_DB), env)).name, expiresAt: link.expiresAt },
      pages: pages.map((t) => ({ ...t, href: `${path}?${viewQuery(view, { page: t.slug })}` })),
      page,
      brief,
    }),
  );
  // Not for search engines, and the link never leaks through a Referer.
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

// ---------------------------------------------------------------- MCP

async function mcpEndpoint(request: Request, env: Env): Promise<Response> {
  const origin = new URL(request.url).origin;
  // With passkeys, d1-metrics is its own OAuth server: the 401 tells apps
  // where to sign in (RFC 9728). With Access, Access answers that itself.
  const unauthorized = (message: string) =>
    Response.json(
      { jsonrpc: "2.0", id: null, error: { code: -32001, message } },
      {
        status: 401,
        headers: {
          ...CORS,
          "WWW-Authenticate":
            authMode(env) === "passkeys" ? `Bearer realm="d1-metrics", resource_metadata="${origin}/.well-known/oauth-protected-resource"` : 'Bearer realm="d1-metrics"',
        },
      },
    );
  const adminEmails = parseEmails(env.ADMIN_EMAILS);
  // Signed in through Cloudflare Access: with Managed OAuth turned on, Access
  // signs AI apps in itself (Claude's connectors, Claude Code) and passes the
  // same signed identity a browser gets. Treated exactly like a browser visit.
  const config = accessConfig(env);
  const viaAccess = config ? await verifiedEmail(request, config) : null;
  if (viaAccess) {
    const who = await whoIs(env.METRICS_DB, viaAccess, adminEmails);
    return handleMcp(request, who.role, mcpTools(env, who, new URL(request.url).origin));
  }
  // Otherwise a personal token (deployments without Access in front of /mcp).
  let email: string | null;
  try {
    const header = request.headers.get("Authorization");
    const bearer = header?.match(/^Bearer\s+(\S+)$/i)?.[1] ?? "";
    email = bearer.startsWith(ACCESS_PREFIX) ? await grantOwner(env.METRICS_DB, bearer) : await tokenOwner(env.METRICS_DB, header);
  } catch {
    return unauthorized("Tokens aren't set up yet: an admin needs to run the latest migration.");
  }
  if (!email) return unauthorized("Sign in (OAuth), or send a d1-metrics token as Authorization: Bearer <token>.");
  // Still someone here? A removed person's tokens stop working.
  const listed = await env.METRICS_DB.prepare("SELECT 1 FROM people WHERE email = ?1").bind(email).first().catch(() => null);
  if (!listed && !adminEmails.includes(email)) return unauthorized("This token's owner no longer has access.");
  const who = await whoIs(env.METRICS_DB, email, adminEmails);
  const response = await handleMcp(request, who.role, mcpTools(env, who, new URL(request.url).origin));
  for (const [k, v] of Object.entries(CORS)) response.headers.set(k, v);
  return response;
}

// Clients may call these from a browser page, so they answer any origin.
// None of them uses cookies: each request carries its own token or code.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id",
  "Access-Control-Expose-Headers": "WWW-Authenticate",
};

// OAuth for AI apps (Claude's custom connectors) when d1-metrics signs people
// in with passkeys: discovery, registration and the token exchange. People
// approve on /authorize, signed in. With Access, Managed OAuth does all this.
async function oauthEndpoint(request: Request, url: URL, env: Env): Promise<Response | null> {
  const p = url.pathname;
  const known = p === "/register" || p === "/token" || p.startsWith("/.well-known/oauth-protected-resource") || p.startsWith("/.well-known/oauth-authorization-server") || p === "/.well-known/openid-configuration";
  if (!known) return null;
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers: CORS });
  if (p.startsWith("/.well-known/oauth-protected-resource")) return json(protectedResource(url.origin));
  if (p.startsWith("/.well-known/oauth-authorization-server") || p === "/.well-known/openid-configuration") return json(authorizationServer(url.origin));
  if (request.method !== "POST") return json({ error: "invalid_request", error_description: "Use POST." }, 405);
  try {
    let response: Response;
    if (p === "/register") {
      let body: Record<string, unknown> = {};
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return json({ error: "invalid_client_metadata", error_description: "Send the app's details as JSON." }, 400);
      }
      response = await register(env.METRICS_DB, body);
    } else {
      response = await oauthToken(env.METRICS_DB, request);
    }
    for (const [k, v] of Object.entries(CORS)) response.headers.set(k, v);
    return response;
  } catch (error) {
    console.error("OAuth", error);
    return json({ error: "server_error", error_description: "OAuth isn't set up yet: an admin needs to run the latest migration." }, 500);
  }
}

function mcpTools(env: Env, who: Person, origin: string): Tool[] {
  const store = env.METRICS_DB;
  const metricById = async (id: string) => {
    const metric = (await metricsNow(store)).all.find((m) => m.id === id);
    if (!metric) throw new ToolProblem(`There's no metric with the id ${id}. list_dashboards shows them.`);
    return metric;
  };
  const describeMetric = (m: Metric) => ({
    id: m.id,
    name: m.name,
    description: m.description || undefined,
    kind: m.kind === "events" ? "per day" : m.kind === "snapshot" ? "snapshot (how things stand each day)" : "list of rows",
    split_by: m.groupBy || undefined,
    filter_column: m.segment || undefined,
    adds_up: m.sum || undefined,
    format: m.format.style === "currency" ? `currency ${m.format.currency}` : m.format.style,
  });
  return [
    {
      name: "list_dashboards",
      title: "List dashboards and metrics",
      description: "Every dashboard with its metrics (id, name, what it counts, how it's split) and filters, plus metrics on no dashboard. Start here.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      run: async () => {
        const known = await metricsNow(store);
        const all = [...fileDashboards, ...(await storedDashboards(store)).map((d) => asDashboard(d, escapeHtml))];
        const placed = new Set<string>();
        const dashboards = all.map((d) => {
          const unique = dashboardMetricIds(d, known.saved);
          unique.forEach((id) => placed.add(id));
          return {
            slug: d.slug,
            title: d.title,
            filters: d.filters.map((f) => ({ column: f.segment, label: f.label, default: f.default })),
            metrics: unique.flatMap((id) => {
              const m = known.all.find((x) => x.id === id);
              return m ? [describeMetric(m)] : [];
            }),
          };
        });
        return { dashboards, other_metrics: known.all.filter((m) => !placed.has(m.id)).map(describeMetric) };
      },
    },
    {
      name: "get_metric",
      title: "Get a metric's numbers",
      description:
        "A metric's value per day (UTC) for the last 1 to 90 days, from the stored counts (cheap: doesn't read the app's database). Split metrics include each group per day. For a metric with a filter column, pass filter to narrow to one value. List metrics return their rows as of the last refresh.",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", description: "The metric's id, from list_dashboards." },
          days: { type: "integer", minimum: 1, maximum: 90, description: "How many days back, ending today. Default 30." },
          filter: { type: "string", description: "One value of the metric's filter column, like real. Leave out for all." },
        },
        required: ["id"],
        additionalProperties: false,
      },
      run: async (args) => {
        const metric = await metricById(str(args, "id", true)!);
        if (metric.kind === "list") {
          const list = await readList(store, metric.id);
          if (!list) return { ...describeMetric(metric), note: "Not read yet: it fills in at the next refresh." };
          const shown = shownColumns(list.columns, null);
          return { ...describeMetric(metric), read_at: new Date(list.refreshedAt).toISOString(), columns: shown.shown.map((i) => list.columns[i]), rows: list.rows.map((r) => shown.shown.map((i) => r[i])) };
        }
        const days = int(args, "days", 30, 1, 90);
        const filter = str(args, "filter");
        if (filter !== null && !metric.segment) throw new ToolProblem(`${metric.name} has no filter column.`);
        const series = await readSeries(store, metric, days, filter);
        if (series.refreshedAt === null) return { ...describeMetric(metric), note: "Not counted yet: it fills in at the next hourly refresh." };
        const snapshot = metric.kind === "snapshot";
        const perDay = series.rows.map((r, i) => ({
          day: r.day,
          value: series.recorded[i] ? r.value : null,
          ...(series.groups.length && series.recorded[i] ? { groups: Object.fromEntries(series.groups.map((g) => [g.name, g.values[i]])) } : {}),
        }));
        const latest = series.recorded.lastIndexOf(true);
        return {
          ...describeMetric(metric),
          days,
          filter: filter ?? undefined,
          counted_at: new Date(series.refreshedAt).toISOString(),
          ...(snapshot ? { latest: latest >= 0 ? series.rows[latest]!.value : null } : { total: series.rows.reduce((a, r) => a + r.value, 0) }),
          ...(series.groups.length ? { group_totals: Object.fromEntries(series.groups.map((g) => [g.name, g.total])) } : {}),
          per_day: perDay,
          ...(series.current ? {} : { note: "The metric's query changed since these were counted; the next refresh recounts." }),
        };
      },
    },
    {
      name: "describe_tables",
      title: "Describe the app's tables",
      description: "The app database's tables, their columns, and how tables link (from foreign keys and the data model). Reads only the schema.",
      editorsOnly: true,
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      run: async () => {
        const source = await sourceOf(env);
        const tables = await readTables(source.db);
        const edits = parseModelEdits(
          (await store.prepare("SELECT value FROM settings WHERE key = ?1").bind(`model:${source.chosen?.id ?? "binding"}`).first<{ value: string }>().catch(() => null))?.value,
        );
        const model = buildModel(tables, await sqliteParser(), edits);
        return {
          database: source.name ?? "SOURCE_DB",
          tables: tables.map((t) => ({ name: t.name, columns: t.columns.map((c) => ({ name: c.name, type: c.type || undefined, primary_key: c.pk || undefined })) })),
          links: model.links.map((l) => ({ from: `${l.from.table}.${l.from.column}`, to: `${l.to.table}.${l.to.column}`, ...(l.source === "suggested" ? { guessed: true } : {}) })),
        };
      },
    },
    {
      name: "run_query",
      title: "Run a read-only query",
      description:
        "Runs one SQLite SELECT on the app's database, like the SQL page: anything that writes is refused, it's logged, and the rows D1 reads count on the cost meter, so filter and LIMIT. Returns up to 200 rows. Times are often Unix milliseconds: date(col / 1000, 'unixepoch') makes them dates. Columns that may hold secrets are left out.",
      editorsOnly: true,
      inputSchema: { type: "object", properties: { sql: { type: "string", description: "One SELECT (or WITH … SELECT)." } }, required: ["sql"], additionalProperties: false },
      run: async (args) => {
        const source = await sourceOf(env);
        const result = await runQuery(source.db, store, str(args, "sql", true)!, `${who.email} (AI)`);
        if (result.outcome !== "ok") throw new ToolProblem(result.message ?? "That query didn't run.");
        const columns = result.columns ?? [];
        const shown = shownColumns(columns, null);
        const rows = (result.rows ?? []).slice(0, 200);
        return {
          columns: shown.shown.map((i) => columns[i]),
          rows: rows.map((r) => shown.shown.map((i) => r[i])),
          row_count: rows.length,
          more_rows: (result.rows?.length ?? 0) > 200 || result.more ? true : undefined,
          rows_read: result.rowsRead,
          ...(shown.secret ? { left_out: `${shown.secret} column${shown.secret === 1 ? "" : "s"} that may hold secrets` } : {}),
        };
      },
    },
    {
      name: "day_rows",
      title: "Rows behind one day",
      description:
        "The rows behind one day of a per-day metric (drill-down), newest first, up to 50: whole rows when the metric reads one table. Narrow to one group of a split metric, or one filter value. Columns that may hold secrets are left out.",
      editorsOnly: true,
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", description: "The metric's id." },
          day: { type: "string", description: "The day, YYYY-MM-DD (UTC)." },
          group: { type: "string", description: "One group of a split metric, like starter. Empty text means rows with no group." },
          filter: { type: "string", description: "One value of the metric's filter column." },
        },
        required: ["id", "day"],
        additionalProperties: false,
      },
      run: async (args) => {
        const metric = await metricById(str(args, "id", true)!);
        const group = typeof args.group === "string" ? args.group : null;
        const found = await readDayRows(env, metric, { day: str(args, "day", true)!, group, segment: metric.segment ? str(args, "filter") : null });
        if (found.problem) throw new ToolProblem(found.problem);
        const shown = shownColumns(found.columns, null);
        return {
          metric: metric.name,
          day: args.day,
          from_table: found.whole ?? undefined,
          columns: shown.shown.map((i) => found.columns[i]),
          rows: found.rows.slice(0, DRILL_LIMIT).map((r) => shown.shown.map((i) => r[i])),
          more_rows: found.rows.length > DRILL_LIMIT ? true : undefined,
          ...(shown.secret ? { left_out: `${shown.secret} column${shown.secret === 1 ? "" : "s"} that may hold secrets` } : {}),
        };
      },
    },
    ...changeTools(env, who, origin, metricById, describeMetric),
  ];
}

// ---------------------------------------------------------------- MCP: changes
// What editors' AI clients can change: metrics, dashboards, their layout and
// chart styles, and (admins) share links. All of it lives in d1-metrics' own
// database; the app's database is only ever read. People, sign-in, tokens,
// the digest's webhook and the database connection stay out on purpose: a
// misled AI must not be able to let anyone in or send numbers elsewhere.

const METRIC_SPEC = {
  sql: { type: "string", description: "One SELECT (or WITH … SELECT) returning one row per event, not per day: d1-metrics does the counting. No semicolon." },
  name: { type: "string", description: "The metric's name on the dashboard, like New leads." },
  id: { type: "string", description: "Optional id (letters, numbers, underscores). Made from the name if left out." },
  description: { type: "string", description: "One short line shown under the name." },
  kind: { type: "string", enum: ["events", "snapshot", "list"], description: "events (default): counted per day by time_column. snapshot: how things stand now, recorded each day. list: the query's rows as a small table." },
  time_column: { type: "string", description: "For events: the column holding each row's time." },
  time_unit: { type: "string", enum: ["ms", "s", "text"], description: "How time_column stores time: Unix milliseconds, seconds, or ISO text. Guessed from the data if left out." },
  split_by: { type: "string", description: "Optional column to split each day by (plan, status…). The query must return it." },
  sum: { type: "string", description: "Optional number column to add up instead of counting rows." },
  filter_column: { type: "string", description: "Optional column dashboard filters can pick a value of." },
  format: { type: "string", enum: ["number", "currency USD", "currency EUR", "currency INR", "percent"], description: "How values show. percent only fits a snapshot." },
  limit: { type: "integer", minimum: 1, maximum: 50, description: "For a list: how many rows (default 10)." },
} as const;

function changeTools(
  env: Env,
  who: Person,
  origin: string,
  metricById: (id: string) => Promise<Metric>,
  describeMetric: (m: Metric) => Record<string, unknown>,
): Tool[] {
  const store = env.METRICS_DB;
  const allDashboards = async () => [...fileDashboards, ...(await storedDashboards(store)).map((d) => asDashboard(d, escapeHtml))];
  const dashboardBySlug = async (slug: string) => {
    const all = await allDashboards();
    const found = all.find((d) => d.slug === slug);
    if (!found) {
      throw new ToolProblem(
        all.length ? `There's no dashboard ${slug}. list_dashboards shows them.` : "There are no dashboards yet: make one with create_dashboard or create_from_template first.",
      );
    }
    return found;
  };
  // The home page's dashboard: main.md if there is one, else the first made here.
  const homeSlug = async () => {
    const all = await allDashboards();
    return (all.find((d) => d.slug === "main") ?? all[0])?.slug ?? "main";
  };
  const link = (slug: string) => `${origin}${slug === "main" ? "/" : `/d/${slug}`}`;
  const by = `${who.email} (AI)`;

  // A metric from the tool's arguments: run once through the read-only guard
  // (logged, like the SQL page), checked like Save as metric, then counted.
  const draftFrom = async (args: Record<string, unknown>) => {
    const sql = str(args, "sql", true)!.trim().replace(/;\s*$/, "");
    const source = await sourceOf(env);
    const result = await runQuery(source.db, store, sql, by);
    if (result.outcome !== "ok") throw new ToolProblem(result.message ?? "That query didn't run.");
    const columns = result.columns ?? [];
    const suggested = suggestDraft(columns, result.rows ?? []);
    const name = (str(args, "name", true) ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
    const kind = oneOf(args, "kind", ["events", "snapshot", "list"] as const, "events");
    const timeColumn = str(args, "time_column") ?? (kind === "events" ? suggested.timeColumn : "");
    const timeIndex = columns.indexOf(timeColumn);
    const guessed = timeIndex >= 0 ? guessUnit((result.rows ?? []).map((r) => r[timeIndex])) : null;
    const draft: Draft = {
      name,
      id: str(args, "id") ?? slugOf(name),
      description: (str(args, "description") ?? "").replace(/\s+/g, " ").slice(0, 300),
      kind,
      timeColumn: kind === "events" ? timeColumn : "",
      timeUnit: oneOf(args, "time_unit", ["ms", "s", "text"] as const, guessed ?? "ms"),
      groupBy: str(args, "split_by") ?? "",
      sum: str(args, "sum") ?? "",
      segment: str(args, "filter_column") ?? "",
      format: oneOf(args, "format", FORMATS as readonly string[], "number"),
      limit: clampLimit(int(args, "limit", LIST_LIMIT.default, 1, LIST_LIMIT.max)),
    };
    const problems = checkDraft(draft, sql, columns);
    if (problems.length) throw new ToolProblem(problems.join(" "));
    return { draft, sql, source };
  };
  const previewOf = async (draft: Draft, sql: string, source: Source) => {
    const counted = await previewDraft(source.db, draft, sql);
    await recordReads(store, "explore", counted.rowsRead);
    if (counted.list) return { columns: counted.list.columns, rows: counted.list.rows.slice(0, 10) };
    const all = counted.cells.filter((c) => c.segment === "");
    const total = (day: string) => all.filter((c) => c.day === day && c.group === "").reduce((a, c) => a + c.value, 0);
    const groups = [...new Set(all.map((c) => c.group).filter((g) => g !== ""))];
    return {
      ...(draft.kind === "snapshot"
        ? { now: all.filter((c) => c.group === "").reduce((a, c) => a + c.value, 0) }
        : { last_30_days: counted.days.reduce((a, d) => a + total(d), 0), per_day: counted.days.slice(-14).map((d) => ({ day: d, value: total(d) })) }),
      ...(groups.length ? { groups: groups.slice(0, 12) } : {}),
      rows_read: counted.rowsRead,
    };
  };

  // Rewrites a dashboard's layout with one change, as Edit layout does.
  const changeLayout = async (dashboard: Dashboard, change: Edit) => {
    const known = await metricsNow(store);
    const layout = await layoutOf(store, dashboard.slug);
    const { order } = await renderBlocks(store, dashboard, viewFrom(new URLSearchParams(), dashboard), known, true, new Map(), layout, false, true);
    const next = edit(layout, order, change);
    if (JSON.stringify(next) === JSON.stringify(layout) && change.action !== "reset") {
      throw new ToolProblem("That changed nothing: check the key with get_layout (cards move within their page; headings and text can't move).");
    }
    await store
      .prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .bind(`layout:${dashboard.slug}`, JSON.stringify(next), Date.now())
      .run();
  };

  return [
    {
      name: "refresh_counts",
      title: "Recount every metric now",
      description: "Recounts every metric from the app's database now, as the Refresh button does, instead of waiting for the hourly refresh. At most once a minute.",
      changes: "adds",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      run: async () => {
        const source = await sourceOf(env);
        const result = await manualRefresh(source.db, store, (await metricsNow(store)).all, by);
        if (!result.ok) throw new ToolProblem(`Counted less than a minute ago. Try again in ${result.retryInSeconds} seconds.`);
        return { refreshed: true };
      },
    },
    {
      name: "preview_metric",
      title: "Preview a metric",
      description:
        "Checks a metric before it's made, with the same rules and counting code as the dashboards, and returns what it would show (last 30 days per day, or the snapshot's value now). Reads the app's database: keep the query narrow. Use describe_tables first.",
      editorsOnly: true,
      inputSchema: { type: "object", properties: METRIC_SPEC, required: ["sql", "name"], additionalProperties: false },
      run: async (args) => {
        const { draft, sql, source } = await draftFrom(args);
        return { id: draft.id, kind: draft.kind, time_column: draft.timeColumn || undefined, time_unit: draft.kind === "events" ? draft.timeUnit : undefined, ...(await previewOf(draft, sql, source)) };
      },
    },
    {
      name: "create_metric",
      title: "Create a metric",
      description:
        "Makes a metric from a query and puts it on a dashboard (the home dashboard by default), counted from the last 90 days at once. Same checks as preview_metric; preview first. Kept in d1-metrics' own database; no deploy.",
      editorsOnly: true,
      changes: "adds",
      inputSchema: {
        type: "object",
        properties: { ...METRIC_SPEC, dashboard: { type: "string", description: "The dashboard's slug, from list_dashboards. Default: the home dashboard." } },
        required: ["sql", "name"],
        additionalProperties: false,
      },
      run: async (args) => {
        const dashboard = await dashboardBySlug(str(args, "dashboard") ?? (await homeSlug()));
        const { draft, sql, source } = await draftFrom(args);
        const known = await metricsNow(store);
        const problem = await saveMetric(store, draft, sql, dashboard.slug, by, {
          metricIds: known.all.map((m) => m.id),
          dashboards: (await allDashboards()).map((d) => d.slug),
        });
        if (problem) throw new ToolProblem(problem);
        const metric = await metricFromDraft(draft, sql);
        let counted = true;
        try {
          await countNow(source.db, store, metric);
        } catch {
          counted = false; // the hourly refresh tries again
        }
        return { created: describeMetric(metric), dashboard: dashboard.slug, url: `${link(dashboard.slug)}#${metric.id}`, ...(counted ? {} : { note: "Saved, but counting failed for now; the hourly refresh tries again." }) };
      },
    },
    {
      name: "delete_metric",
      title: "Delete a metric",
      description: "Deletes a metric made in d1-metrics (from the SQL page, a template or create_metric), with its counts. Metrics from files in the repo can't be deleted here; hide them with edit_layout instead.",
      editorsOnly: true,
      changes: "removes",
      inputSchema: { type: "object", properties: { id: { type: "string", description: "The metric's id." } }, required: ["id"], additionalProperties: false },
      run: async (args) => {
        const metric = await metricById(str(args, "id", true)!);
        if (!(await removeSaved(store, metric.id))) throw new ToolProblem(`${metric.name} comes from a file in the repo, so it can't be deleted here. Hide it with edit_layout.`);
        return { deleted: metric.id };
      },
    },
    {
      name: "set_chart_style",
      title: "Change how a chart is drawn",
      description: "How a per-day metric's chart is drawn, for everyone: bars, lines, or side (a split metric's groups side by side instead of stacked).",
      editorsOnly: true,
      changes: "adds",
      inputSchema: {
        type: "object",
        properties: { id: { type: "string", description: "The metric's id." }, style: { type: "string", enum: CHART_STYLES } },
        required: ["id", "style"],
        additionalProperties: false,
      },
      run: async (args) => {
        const metric = await metricById(str(args, "id", true)!);
        const style = oneOf(args, "style", CHART_STYLES);
        await store
          .prepare(
            `INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
          )
          .bind(`chart:${metric.id}`, style, Date.now())
          .run();
        return { id: metric.id, style };
      },
    },
    {
      name: "create_dashboard",
      title: "Create an empty dashboard",
      description: "Makes a new, empty dashboard. Then add metrics to it with create_metric (dashboard: its slug), or use create_from_template for a full one.",
      editorsOnly: true,
      changes: "adds",
      inputSchema: {
        type: "object",
        properties: { title: { type: "string", description: "Like Sales pipeline." }, intro: { type: "string", description: "Optional one sentence shown under the title." } },
        required: ["title"],
        additionalProperties: false,
      },
      run: async (args) => {
        const title = cleanTitle(str(args, "title", true)!);
        if (!title) throw new ToolProblem("Give the dashboard a title.");
        const stored = await storedDashboards(store);
        const slug = freeSlug(title, (await allDashboards()).map((d) => d.slug));
        const intro = (str(args, "intro") ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
        await writeStoredDashboards(store, [...stored, { slug, title, intro, createdBy: by, createdAt: Date.now() }]);
        return { slug, title, url: link(slug) };
      },
    },
    {
      name: "delete_dashboard",
      title: "Delete a dashboard",
      description: "Deletes a dashboard made in d1-metrics, with every metric on it and their counts. Dashboards from files in the repo can't be deleted here.",
      editorsOnly: true,
      changes: "removes",
      inputSchema: { type: "object", properties: { dashboard: { type: "string", description: "The dashboard's slug." } }, required: ["dashboard"], additionalProperties: false },
      run: async (args) => {
        const dashboard = await dashboardBySlug(str(args, "dashboard", true)!);
        if (!dashboard.stored) throw new ToolProblem(`${dashboard.title} comes from a file in the repo, so it can't be deleted here.`);
        const metricsOn = (await metricsNow(store)).saved.filter((x) => x.dashboard === dashboard.slug);
        for (const m of metricsOn) await removeSaved(store, m.metric.id);
        await store.prepare("DELETE FROM settings WHERE key = ?1").bind(`layout:${dashboard.slug}`).run();
        await writeStoredDashboards(store, (await storedDashboards(store)).filter((d) => d.slug !== dashboard.slug));
        return { deleted: dashboard.slug, metrics_deleted: metricsOn.map((m) => m.metric.id) };
      },
    },
    {
      name: "list_templates",
      title: "List dashboard templates",
      description: "The dashboard templates, each with the charts the app's tables can fill and what the rest would need. Reads the schema and a few rows per table.",
      editorsOnly: true,
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      run: async () => {
        const { tables, links, takenIds } = await schemaForTemplates();
        return {
          templates: TEMPLATES.map((t) => {
            const fit = planTemplate(t, tables, links, takenIds);
            return {
              id: t.id,
              title: t.title,
              about: t.blurb,
              charts: fit.proposals.map((p) => ({ id: p.id, name: p.name, table: p.table, split_by: p.groupBy || undefined })),
              missing: fit.missing.length ? fit.missing.map((m) => `${m.name}: ${m.hint}`) : undefined,
            };
          }),
        };
      },
    },
    {
      name: "create_from_template",
      title: "Create a dashboard from a template",
      description: "Makes a dashboard from a template (ids from list_templates), with all the charts it can fill or only the ones named, each counted from the last 90 days at once.",
      editorsOnly: true,
      changes: "adds",
      inputSchema: {
        type: "object",
        properties: {
          template: { type: "string", description: "The template's id." },
          charts: { type: "array", items: { type: "string" }, description: "Optional: only these chart ids from list_templates." },
          title: { type: "string", description: "Optional title; the template's own by default." },
        },
        required: ["template"],
        additionalProperties: false,
      },
      run: async (args) => {
        const template = templateById(str(args, "template", true));
        if (!template) throw new ToolProblem(`There's no template ${String(args.template)}. list_templates shows them.`);
        const only = Array.isArray(args.charts) ? new Set(args.charts.map(String)) : null;
        const source = await sourceOf(env);
        const { tables, links, takenIds } = await schemaForTemplates();
        const plan = planTemplate(template, tables, links, takenIds).proposals.filter((p) => !only || only.has(p.id));
        if (!plan.length) throw new ToolProblem("None of that template's charts fit the app's tables. list_templates says what each would need.");
        const sampled = await sampleUnits(env, source, plan);
        const chosen = sampled.flatMap((p) => (p.unit ? [{ proposal: p as Proposal, unit: p.unit }] : []));
        const title = cleanTitle(str(args, "title") ?? "") || (template.recipes.length ? template.title : starterTitle(source.name));
        const { slug, made } = await makeDashboard(env, by, source, tables, template, title, chosen);
        if (!made.length) throw new ToolProblem("None of those charts could be counted: " + sampled.filter((p) => p.reason).map((p) => `${p.name}: ${p.reason}`).join(" "));
        return {
          slug,
          url: link(slug),
          metrics: made.map(describeMetric),
          skipped: sampled.filter((p) => !p.unit).map((p) => `${p.name}: ${p.reason}`),
        };
      },
    },
    {
      name: "get_layout",
      title: "A dashboard's layout",
      description: "A dashboard's blocks in order, each with its key for edit_layout: pages, headings, and cards (shown as a chart or a number, or hidden).",
      editorsOnly: true,
      inputSchema: { type: "object", properties: { dashboard: { type: "string", description: "The dashboard's slug. Default: the home dashboard." } }, additionalProperties: false },
      run: async (args) => {
        const dashboard = await dashboardBySlug(str(args, "dashboard") ?? (await homeSlug()));
        const known = await metricsNow(store);
        const layout = await layoutOf(store, dashboard.slug);
        const { blocks } = await renderBlocks(store, dashboard, viewFrom(new URLSearchParams(), dashboard), known, true, new Map(), layout, false, true);
        let page: string | null = null;
        return {
          dashboard: dashboard.slug,
          edited: isEdited(layout),
          blocks: (blocks ?? []).flatMap((b): Record<string, unknown>[] => {
            if (b.type === "page") {
              page = b.slug;
              return [{ key: b.key, page: b.title, added_here: layout.pages.some((p) => p.slug === b.slug) || undefined }];
            }
            if (b.type === "html") return /^<h[23]/.test(b.html) ? [{ key: b.key, heading: b.html.replace(/<[^>]+>/g, "") }] : [];
            const metric = b.type === "saved" ? b.item.metric : known.all.find((m) => m.id === b.id);
            if (!metric) return [];
            const fromFile = b.type === "number" || (b.type === "saved" && b.item.display === "number") ? "number" : "chart";
            return [{
              key: b.key,
              metric: metric.id,
              name: metric.name,
              on_page: page ?? undefined,
              shown_as: metric.kind === "list" ? "list" : (layout.display[b.key] ?? fromFile),
              hidden: layout.hidden.includes(b.key) || undefined,
            }];
          }),
        };
      },
    },
    {
      name: "edit_layout",
      title: "Edit a dashboard's layout",
      description:
        "One change to a dashboard's layout, as Edit layout does in the browser: up or down (within its page), hide or show, chart or number, to (move a card to another page), addpage, renamepage, removepage (pages added here only), or reset (back to the file). Keys come from get_layout.",
      editorsOnly: true,
      changes: "adds",
      inputSchema: {
        type: "object",
        properties: {
          dashboard: { type: "string", description: "The dashboard's slug. Default: the home dashboard." },
          action: { type: "string", enum: ["up", "down", "hide", "show", "chart", "number", "to", "addpage", "renamepage", "removepage", "reset"] },
          key: { type: "string", description: "The card's key, for up, down, hide, show, chart, number and to." },
          page: { type: "string", description: "A page's slug (from its key, after p:), for to, renamepage and removepage." },
          title: { type: "string", description: "The page's title, for addpage and renamepage." },
        },
        required: ["action"],
        additionalProperties: false,
      },
      run: async (args) => {
        const dashboard = await dashboardBySlug(str(args, "dashboard") ?? (await homeSlug()));
        const action = oneOf(args, "action", ["up", "down", "hide", "show", "chart", "number", "to", "addpage", "renamepage", "removepage", "reset"] as const);
        const change: Edit =
          action === "reset"
            ? { action }
            : action === "addpage"
              ? { action, title: str(args, "title", true)! }
              : action === "renamepage"
                ? { action, page: str(args, "page", true)!.replace(/^p:/, ""), title: str(args, "title", true)! }
                : action === "removepage"
                  ? { action, page: str(args, "page", true)!.replace(/^p:/, "") }
                  : action === "to"
                    ? { action, key: str(args, "key", true)!, page: str(args, "page", true)!.replace(/^p:/, "") }
                    : { action, key: str(args, "key", true)! };
        await changeLayout(dashboard, change);
        return { dashboard: dashboard.slug, done: action, url: link(dashboard.slug) };
      },
    },
    {
      name: "list_share_links",
      title: "List a dashboard's share links",
      description: "A dashboard's live read-only share links: who made them, when they end, and how often they were opened. The links themselves are only shown when made.",
      adminsOnly: true,
      inputSchema: { type: "object", properties: { dashboard: { type: "string", description: "The dashboard's slug. Default: the home dashboard." } }, additionalProperties: false },
      run: async (args) => {
        const dashboard = await dashboardBySlug(str(args, "dashboard") ?? (await homeSlug()));
        const links = await listShares(store, dashboard.slug);
        return {
          dashboard: dashboard.slug,
          links: links.map((l) => ({ id: l.id, made_by: l.createdBy, made_at: new Date(l.createdAt).toISOString(), ends: l.expiresAt ? new Date(l.expiresAt).toISOString() : "never", views: l.views })),
        };
      },
    },
    {
      name: "create_share_link",
      title: "Make a share link",
      description:
        "Makes a read-only link to a dashboard that anyone with it can open without signing in (no rows, no drill-down). It's shown only now. Only make one when the person asked for it.",
      adminsOnly: true,
      changes: "adds",
      inputSchema: {
        type: "object",
        properties: {
          dashboard: { type: "string", description: "The dashboard's slug. Default: the home dashboard." },
          days: { type: "integer", enum: [7, 30, 90, 0], description: "How long it works: 7, 30 or 90 days, or 0 for no end. Default 30." },
        },
        additionalProperties: false,
      },
      run: async (args) => {
        const dashboard = await dashboardBySlug(str(args, "dashboard") ?? (await homeSlug()));
        const days = args.days === undefined ? 30 : Number(args.days);
        if (![7, 30, 90, 0].includes(days)) throw new ToolProblem("days should be 7, 30, 90 or 0 (no end).");
        const token = await createShare(store, dashboard.slug, by, days === 0 ? null : days);
        return { dashboard: dashboard.slug, url: `${origin}/s/${token}`, ends: days === 0 ? "never" : `in ${days} days`, note: "Shown only now. Revoke it with revoke_share_link." };
      },
    },
    {
      name: "revoke_share_link",
      title: "Revoke a share link",
      description: "Stops a share link working at once. Ids come from list_share_links.",
      adminsOnly: true,
      changes: "removes",
      inputSchema: { type: "object", properties: { id: { type: "string", description: "The link's id." } }, required: ["id"], additionalProperties: false },
      run: async (args) => {
        if (!(await revokeShare(store, str(args, "id", true)!))) throw new ToolProblem("There's no live share link with that id. list_share_links shows them.");
        return { revoked: args.id };
      },
    },
  ];

  async function schemaForTemplates() {
    const source = await sourceOf(env);
    let tables: Table[] = [];
    try {
      tables = await readTables(source.db);
    } catch (error) {
      throw new ToolProblem(`Couldn't read the app's tables: ${plainError(error instanceof Error ? error.message : String(error))}`);
    }
    const edits = parseModelEdits(
      (await store.prepare("SELECT value FROM settings WHERE key = ?1").bind(`model:${source.chosen?.id ?? "binding"}`).first<{ value: string }>().catch(() => null))?.value,
    );
    const links = buildModel(tables, await sqliteParser(), edits).links.filter((l) => l.source !== "suggested");
    return { tables, links, takenIds: (await metricsNow(store)).all.map((m) => m.id) };
  }
}

// The rows behind one day of a metric, from your app's database: whole rows
// when the metric reads one table, else the columns its query returns.
async function readDayRows(
  env: Env,
  metric: Metric,
  ask: { day: string; group: string | null; segment: string | null },
): Promise<{ columns: string[]; rows: unknown[][]; whole: string | null; problem: string | null }> {
  let columns: string[] = [];
  let rows: unknown[][] = [];
  let whole: string | null = null;
  const parse = await sqliteParser();
  const checked = checkQuery(parse, metric.sql);
  const narrow = drillQuery(metric, ask);
  if ("problem" in narrow) return { columns, rows, whole, problem: narrow.problem };
  if (!checked.ok) return { columns, rows, whole, problem: checked.reason };
  const source = await sourceOf(env);
  const read = async (sql: string, params: unknown[]) => {
    const statement = source.db.prepare(sql).bind(...params);
    const [cols, ...found] = await statement.raw<unknown[]>({ columnNames: true });
    await recordReads(env.METRICS_DB, "explore", (statement as { rowsRead?: number }).rowsRead);
    return { cols: (cols as string[] | undefined) ?? [], found };
  };
  // Whole rows when the metric reads one table; its own columns if that
  // can't work (a view, a table without rowids).
  const wide = widenQuery(parse, metric.sql);
  const widened = wide ? drillQuery(metric, ask, wide) : null;
  try {
    if (widened && !("problem" in widened) && checkQuery(parse, widened.sql).ok) {
      try {
        ({ cols: columns, found: rows } = await read(widened.sql, widened.params));
        whole = wide!.name;
      } catch {
        whole = null;
      }
    }
    if (whole === null) ({ cols: columns, found: rows } = await read(narrow.sql, narrow.params));
  } catch (error) {
    return { columns: [], rows: [], whole: null, problem: `Couldn't read the rows: ${plainError(error instanceof Error ? error.message : String(error))}` };
  }
  return { columns, rows, whole, problem: null };
}

// The metrics a dashboard shows: its file's, then any saved onto it.
function dashboardMetricIds(d: Dashboard, saved: SavedMetric[]): string[] {
  const ids = [...d.blocks.flatMap((b) => (b.type === "metric" || b.type === "number" ? [b.id] : [])), ...saved.filter((x) => x.dashboard === d.slug).map((x) => x.metric.id)];
  return [...new Set(ids)];
}

// ---------------------------------------------------------------- digest

async function digestSettings(store: D1Database): Promise<DigestSettings | null> {
  const row = await store.prepare("SELECT value FROM settings WHERE key = 'digest'").first<{ value: string }>().catch(() => null);
  return parseDigest(row?.value);
}

async function writeDigestSettings(store: D1Database, value: DigestSettings | null): Promise<void> {
  if (!value) {
    await store.prepare("DELETE FROM settings WHERE key = 'digest'").run();
    return;
  }
  await store
    .prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES ('digest', ?1, ?2)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(JSON.stringify(value), Date.now())
    .run();
}

// Each dashboard's week, from the stored counts, with its filters at their
// defaults (as the dashboard opens). Lists are left out: they have no total.
async function buildDigest(env: Env, origin: string, test = false): Promise<Digest> {
  const store = env.METRICS_DB;
  const known = await metricsNow(store);
  const all = [...fileDashboards, ...(await storedDashboards(store)).map((d) => asDashboard(d, escapeHtml))];
  const days = lastDays(15);
  const dashboards: DigestDashboard[] = [];
  for (const d of all) {
    const metrics: DigestMetric[] = [];
    for (const id of dashboardMetricIds(d, known.saved)) {
      const metric = known.all.find((m) => m.id === id);
      if (!metric || metric.kind === "list" || metrics.length >= 10) continue;
      const pick = metric.segment ? (d.filters.find((f) => f.segment === metric.segment)?.default ?? null) : null;
      const series = await readSeries(store, metric, metric.kind === "snapshot" ? 31 : 15, pick);
      metrics.push(weekFigures(metric.name, metric.kind === "snapshot", metric.format, series.rows, series.recorded));
    }
    if (metrics.length) dashboards.push({ title: d.title, url: `${origin}${d.slug === "main" ? "/" : `/d/${d.slug}`}`, metrics });
  }
  const name = resolveTheme(pickBrand(await savedBrand(store), env)).name;
  return { name, from: days[7]!, to: days[13]!, dashboards, test };
}

// Posts the digest; says what went wrong in plain words, or null.
async function sendDigest(env: Env, settings: DigestSettings, test: boolean): Promise<string | null> {
  try {
    const digest = await buildDigest(env, settings.origin, test);
    if (!digest.dashboards.length) return "There's nothing to send yet: no dashboard has a counted metric.";
    const response = await fetch(settings.url, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "d1-metrics digest" },
      body: JSON.stringify(messageFor(settings.url, digest)),
      redirect: "manual",
    });
    if (!response.ok) {
      const body = (await response.text().catch(() => "")).slice(0, 160).replace(/\s+/g, " ");
      return `The webhook answered ${response.status}${body ? `: ${body}` : ""}.`;
    }
    return null;
  } catch (error) {
    return `Couldn't reach the webhook: ${error instanceof Error ? error.message : String(error)}.`;
  }
}

// How each proposed metric's table stores its times: a few values from each.
async function sampleUnits(env: Env, source: Source, plan: Proposal[]): Promise<(Proposal & { unit: Draft["timeUnit"] | null; reason: string | null })[]> {
  const out = [];
  for (const p of plan) {
    let unit: Draft["timeUnit"] | null = null;
    let reason: string | null = null;
    try {
      const statement = source.db.prepare(sampleQuery(p));
      const { results } = await statement.all<{ v: unknown }>();
      await recordReads(env.METRICS_DB, "explore", (statement as { rowsRead?: number }).rowsRead);
      if (!results.length) reason = "No rows yet.";
      else {
        unit = guessUnit(results.map((r) => r.v));
        if (!unit) reason = `${p.time} doesn't hold times d1-metrics can read.`;
      }
    } catch (error) {
      reason = plainError(error instanceof Error ? error.message : String(error));
    }
    out.push({ ...p, unit, reason });
  }
  return out;
}

// A dashboard made from a template (or from the tables): its metrics are
// checked, saved and counted from the last 90 days. Used by New dashboard and
// by the MCP server.
async function makeDashboard(
  env: Env,
  email: string,
  source: Source,
  tables: Table[],
  template: Template,
  title: string,
  chosen: { proposal: Proposal; unit: Draft["timeUnit"] }[],
): Promise<{ slug: string; made: Metric[] }> {
  const parse = await sqliteParser();
  const stored = await storedDashboards(env.METRICS_DB);
  const slugs = [...fileDashboards.map((d) => d.slug), ...stored.map((d) => d.slug)];
  const known = await metricsNow(env.METRICS_DB);
  const slug = freeSlug(title, slugs);
  const made: Metric[] = [];
  for (const { proposal: p, unit } of chosen) {
    const draft: Draft = { name: p.name, id: p.id, description: "", kind: "events", timeColumn: p.time, timeUnit: unit, groupBy: p.groupBy, sum: p.sum ?? "", segment: "", format: p.format ?? "number" };
    const columns = [...(tables.find((t) => t.name === p.table)?.columns.map((c) => c.name) ?? []), p.groupBy].filter(Boolean);
    if (checkDraft(draft, p.sql, columns).length || !checkQuery(parse, p.sql).ok) continue;
    const failed = await saveMetric(env.METRICS_DB, draft, p.sql, slug, email, {
      metricIds: [...known.all.map((m) => m.id), ...made.map((m) => m.id)],
      dashboards: [...slugs, slug],
    });
    if (!failed) made.push(await metricFromDraft(draft, p.sql));
  }
  if (!made.length) return { slug, made };
  const when = new Date().toISOString().slice(0, 10);
  await writeStoredDashboards(env.METRICS_DB, [
    ...stored,
    {
      slug,
      title,
      intro: template.recipes.length
        ? `${template.title}, from ${source.name ?? "your app's database"} on ${when}.`
        : `Drawn up from ${source.name ?? "your app's database"} on ${when}: new rows per day in each table that records when things happen.`,
      createdBy: email,
      createdAt: Date.now(),
    },
  ]);
  // Counted now, one after another, so the charts open full.
  for (const metric of made) {
    try {
      await countNow(source.db, env.METRICS_DB, metric);
    } catch {
      // the hourly refresh tries again, and Setup shows what failed
    }
  }
  return { slug, made };
}

async function storedDashboards(store: D1Database): Promise<StoredDashboard[]> {
  const row = await store.prepare("SELECT value FROM settings WHERE key = 'dashboards'").first<{ value: string }>().catch(() => null);
  return parseStored(row?.value);
}

async function writeStoredDashboards(store: D1Database, list: StoredDashboard[]): Promise<void> {
  await store
    .prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES ('dashboards', ?1, ?2)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(JSON.stringify(list), Date.now())
    .run();
}

async function metricsNow(store: D1Database): Promise<{ all: Metric[]; saved: SavedMetric[] }> {
  const saved = (await listSaved(store)).filter((s) => !metrics.some((m) => m.id === s.metric.id));
  return { all: [...metrics, ...saved.map((s) => s.metric)], saved };
}

// Which database refreshes and Explore read: the one chosen on Setup (through
// the API token), or else the SOURCE_DB binding. One small read of
// d1-metrics' own settings.
interface Source {
  db: D1Database;
  connected: boolean; // false: neither a chosen database nor a binding
  chosen: ChosenDatabase | null;
  name: string | null;
}

async function sourceOf(env: Env): Promise<Source> {
  const chosen = await chosenDatabase(env.METRICS_DB);
  if (chosen) return { db: apiDatabase(env.CF_API_TOKEN, env.CF_ACCOUNT_ID, chosen), connected: true, chosen, name: chosen.name };
  if (env.SOURCE_DB) return { db: env.SOURCE_DB, connected: true, chosen: null, name: null };
  return { db: notConnected(), connected: false, chosen: null, name: null };
}

// Stands in when there's no database to read, and says how to connect one.
function notConnected(): D1Database {
  const refuse = async () => {
    throw new Error("No database to read yet: choose one on Setup, or add a SOURCE_DB binding to wrangler.jsonc.");
  };
  const statement = { bind: () => statement, all: refuse, first: refuse, raw: refuse, run: refuse };
  return { prepare: () => statement, batch: refuse, exec: refuse } as unknown as D1Database;
}

const MISCONFIGURED = Symbol("misconfigured");

function isDevSignIn(_request: Request, url: URL, env: Env): boolean {
  return Boolean(env.DEV_USER_EMAIL) && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
}

async function signedInEmail(request: Request, url: URL, env: Env): Promise<string | null | typeof MISCONFIGURED> {
  // `wrangler dev` has no Access in front, so allow a stand-in user there only.
  // DEV_USER_EMAIL lives in .dev.vars, which is never deployed.
  if (isDevSignIn(request, url, env)) return env.DEV_USER_EMAIL!;
  const mode = authMode(env);
  if (mode === "misconfigured") return MISCONFIGURED;
  if (mode === "access") return verifiedEmail(request, accessConfig(env)!);
  // Passkeys: a session, for someone still listed on People.
  const email = await sessionEmail(env.METRICS_DB, readCookie(request, SESSION_COOKIE)).catch(() => null);
  if (!email) return null;
  return (await stillListed(env, email)) ? email : null;
}

// Someone removed on People keeps no way in.
async function stillListed(env: Env, email: string): Promise<boolean> {
  if (parseEmails(env.ADMIN_EMAILS).includes(email)) return true;
  return Boolean(await env.METRICS_DB.prepare("SELECT 1 FROM people WHERE email = ?1").bind(email).first().catch(() => null));
}

const safeNext = (next: unknown) => (typeof next === "string" && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/");

// Sign-in pages and the passkey ceremonies: reachable without a session.
async function passkeyRoutes(request: Request, url: URL, env: Env): Promise<Response | null> {
  const store = env.METRICS_DB;
  const p = url.pathname;
  if (!["/signin", "/signout", "/auth/options", "/auth/verify"].includes(p) && !p.startsWith("/invite/")) return null;
  const adminEmails = parseEmails(env.ADMIN_EMAILS);
  const name = resolveTheme(pickBrand(await savedBrand(store), env)).name;
  const page = (body: string, status = 200) => {
    const r = html(body, status);
    r.headers.set("Cache-Control", "no-store");
    r.headers.set("X-Frame-Options", "DENY");
    return r;
  };
  try {
    if (p === "/signin") {
      const next = safeNext(url.searchParams.get("next"));
      if (await sessionEmail(store, readCookie(request, SESSION_COOKIE))) return Response.redirect(`${url.origin}${next}`, 302);
      const first = await firstRun(store, adminEmails);
      return page(signinPage({ mode: first ? "first" : "signin", name, hint: first?.hint, next, notice: url.searchParams.has("out") ? "Signed out." : null }));
    }
    if (p.startsWith("/invite/")) {
      const token = decodeURIComponent(p.slice("/invite/".length));
      const invite = await readInvite(store, token);
      return page(signinPage({ mode: invite ? "invite" : "invalid", name, email: invite?.email, invite: token, next: "/" }), invite ? 200 : 410);
    }
    if (request.method !== "POST") return text("Use POST.", 405);
    if (request.headers.get("Origin") !== url.origin) return text("Sign-in must come from this site.", 403);
    if (p === "/signout") {
      await endSession(store, readCookie(request, SESSION_COOKIE));
      return new Response(null, { status: 303, headers: { Location: `${url.origin}/signin?out=1`, "Set-Cookie": clearCookie(SESSION_COOKIE) } });
    }

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const kind = String(body.kind ?? "");
    const problem = (message: string) => Response.json({ problem: message });
    const withCookie = (data: unknown, set: string) => {
      const r = Response.json(data);
      r.headers.append("Set-Cookie", set);
      return r;
    };
    // Whose passkey this ceremony makes, and whether they may.
    const registrant = async (): Promise<{ email: string } | { problem: string }> => {
      if (kind === "first") {
        const first = await firstRun(store, adminEmails);
        if (!first) return { problem: "This deploy is already set up. Sign in, or ask an admin for a sign-in link." };
        const email = normalizeEmail(String(body.email ?? ""));
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { problem: "Type your email." };
        if (!first.allowed(email)) return { problem: `Use ${first.hint}.` };
        return { email };
      }
      if (kind === "invite") {
        const invite = await readInvite(store, String(body.invite ?? ""));
        return invite ?? { problem: "This link has expired or was already used. Ask an admin for a new one." };
      }
      if (kind === "add") {
        const email = await sessionEmail(store, readCookie(request, SESSION_COOKIE));
        return email ? { email } : { problem: "Sign in first." };
      }
      return { problem: "Unknown request." };
    };

    if (p === "/auth/options") {
      if (kind === "signin") {
        const { options, challengeId } = await signinOptions(store, url.origin);
        return withCookie({ options }, cookie(CHALLENGE_COOKIE, challengeId, 5 * 60_000));
      }
      const who = await registrant();
      if ("problem" in who) return problem(who.problem);
      const { options, challengeId } = await registrationOptions(store, url.origin, who.email, name);
      return withCookie({ options }, cookie(CHALLENGE_COOKIE, challengeId, 5 * 60_000));
    }

    // /auth/verify
    const challengeId = readCookie(request, CHALLENGE_COOKIE);
    const signedIn = async (email: string, next: string) => {
      const token = await createSession(store, email);
      const r = withCookie({ next }, cookie(SESSION_COOKIE, token, 30 * 24 * 60 * 60_000));
      r.headers.append("Set-Cookie", clearCookie(CHALLENGE_COOKIE));
      return r;
    };
    if (kind === "signin") {
      const done = await finishSignin(store, url.origin, challengeId, body.response as never);
      if ("problem" in done) return problem(done.problem);
      if (!(await stillListed(env, done.email))) return problem("This passkey's owner no longer has access. Ask an admin.");
      return signedIn(done.email, safeNext(body.next));
    }
    const who = await registrant();
    if ("problem" in who) return problem(who.problem);
    const done = await finishRegistration(store, url.origin, challengeId, body.response as never, deviceName(request.headers.get("User-Agent")));
    if ("problem" in done) return problem(done.problem);
    if (done.email !== who.email) return problem("That passkey was made for someone else. Start again.");
    if (kind === "invite" && !(await useInvite(store, String(body.invite ?? "")))) {
      await store.prepare("DELETE FROM passkeys WHERE email = ?1 AND created_at = (SELECT max(created_at) FROM passkeys WHERE email = ?1)").bind(done.email).run();
      return problem("This link was just used. Ask an admin for a new one.");
    }
    // The first admin is listed now (first person in, or named in ADMIN_EMAILS).
    if (kind === "first") await whoIs(store, done.email, adminEmails);
    if (kind === "add") return Response.json({ next: "/account?added=1" });
    // The first admin starts on Setup, as with Access.
    return signedIn(done.email, kind === "first" ? "/setup?welcome=1" : safeNext(body.next));
  } catch (error) {
    // The real cause in the wrangler terminal and Workers logs.
    console.error("Sign-in", error);
    if (p === "/auth/options" || p === "/auth/verify") return Response.json({ problem: "Sign-in isn't set up yet: an admin needs to run the latest migration." });
    return text("Sign-in isn't set up yet: run the latest migration (npx wrangler d1 migrations apply METRICS_DB, with --local for wrangler dev or --remote for a deploy). The wrangler log shows the exact error.", 503);
  }
}

// The values each filter can pick, from what the refreshes have stored.
async function filterOptions(store: D1Database, dashboard: Dashboard, all: Metric[]): Promise<Map<string, string[]>> {
  const options = new Map<string, string[]>();
  for (const f of dashboard.filters) {
    const ids = all.filter((m) => m.segment === f.segment).map((m) => m.id);
    const { results } = await store
      .prepare(
        `SELECT DISTINCT segment_key FROM rollups WHERE segment_key != '' AND metric_id IN (${ids.map(() => "?").join(", ")}) ORDER BY 1`,
      )
      .bind(...ids)
      .all<{ segment_key: string }>();
    options.set(f.segment, results.map((r) => r.segment_key));
  }
  return options;
}

// The dashboard's blocks in order, each metric drawn as a plate, and the
// oldest "last counted" time on the page for the refresh button.
async function renderBlocks(
  store: D1Database,
  dashboard: Dashboard,
  view: View,
  known: { all: Metric[]; saved: SavedMetric[] },
  canEdit: boolean,
  styles: Map<string, ChartStyle>,
  layout: Layout,
  editing: boolean,
  keysOnly = false, // just the order, for an edit: no counts read
  shared = false, // a share link: no lists of rows
) {
  const pieces: Piece[] = [];
  const hiddenCards: { key: string; name: string }[] = [];
  let oldestRefresh: number | null = null;
  // Metrics saved from Explore come after the dashboard's own, in their own group.
  const saved = known.saved.filter((s) => s.dashboard === dashboard.slug);
  type Block = (Dashboard["blocks"][number] | { type: "saved"; item: SavedMetric }) & { key: string };
  const seen = new Map<string, number>();
  const keyed = (base: string) => {
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}#${n}`;
  };
  let html = 0;
  const fileBlocks: Block[] = dashboard.blocks.map((b) => ({
    ...b,
    key:
      b.type === "html" ? `${/^<h[23]/.test(b.html) ? "h" : "t"}:${html++}` : b.type === "page" ? `p:${b.slug}` : keyed(`${b.type}:${b.id}`),
  }));
  const savedBlocks: Block[] = [
    ...(saved.length && !dashboard.stored && !shared ? [{ type: "html" as const, html: "<h2>Saved from SQL</h2>", key: "h:saved" }] : []),
    ...saved.map((item) => ({ type: "saved" as const, item, key: `saved:${item.metric.id}` })),
  ];
  // Pages added in the browser. If the file has none, its cards become an
  // "Overview" page first, after the opening paragraph, as the build would.
  if (layout.pages.length && !fileBlocks.some((b) => b.type === "page")) {
    const opening = fileBlocks.findIndex((b) => b.type !== "html" || !b.html.startsWith("<p>"));
    fileBlocks.splice(Math.max(0, opening), 0, { type: "page", title: "Overview", slug: "overview", key: "p:overview" });
  }
  const addedPages: Block[] = layout.pages.map((p) => ({ type: "page" as const, title: p.title, slug: p.slug, key: `p:${p.slug}` }));

  // Saved metrics go at the end of the first page (or of the dashboard).
  const secondPage = fileBlocks.findIndex((b, i) => b.type === "page" && fileBlocks.findIndex((x) => x.type === "page") < i);
  const all = arrange(
    [
      ...(secondPage < 0 ? [...fileBlocks, ...savedBlocks] : [...fileBlocks.slice(0, secondPage), ...savedBlocks, ...fileBlocks.slice(secondPage)]),
      ...addedPages,
    ],
    layout,
  );
  const order = all.map((b) => b.key);
  if (keysOnly) return { pieces, oldestRefresh, hiddenCards, order, pages: [], page: null, brief: null, blocks: all };

  // The opening paragraph, before any card or page, is the dashboard's
  // headline: shown above the tabs, on every page.
  const lead = all.findIndex((b) => b.type !== "html" || !b.html.startsWith("<p>"));
  const brief = lead > 0 && all[0]!.type === "html" ? all[0]!.html : null;
  const body = brief ? all.slice(1) : all;

  // Pages: show the chosen one (the first, if none or an unknown one).
  const pages = body
    .filter((b): b is Block & { type: "page" } => b.type === "page")
    .map((b) => ({ slug: b.slug, title: b.title, added: layout.pages.some((p) => p.slug === b.slug) }));
  const page = pages.find((p) => p.slug === view.page) ?? pages[0] ?? null;
  const start = page ? body.findIndex((b) => b.key === `p:${page.slug}`) + 1 : 0;
  const end = page ? body.findIndex((b, i) => i >= start && b.type === "page") : -1;
  const blocks = body.slice(start, end < 0 ? undefined : end);

  // Only cards that show move; up and down stay within the page.
  const visibleCards = blocks.filter((b) => b.type !== "html" && b.type !== "page" && !layout.hidden.includes(b.key)).map((b) => b.key);
  const otherPages = pages.filter((p) => p.slug !== page?.slug);

  for (const block of blocks) {
    if (block.type === "html") {
      pieces.push({ type: "html", html: block.html });
      continue;
    }
    if (block.type === "page") continue;
    const metric = block.type === "saved" ? block.item.metric : known.all.find((m) => m.id === block.id)!;
    if (layout.hidden.includes(block.key)) {
      hiddenCards.push({ key: block.key, name: metric.name });
      continue;
    }
    const savedBy = block.type === "saved" ? { by: block.item.createdBy, removable: canEdit && !editing } : undefined;
    const isList = metric.kind === "list";
    const fromFile: Display = block.type === "number" || (block.type === "saved" && block.item.display === "number") ? "number" : "chart";
    const asNumber = !isList && (layout.display[block.key] ?? fromFile) === "number";
    const bar = editing
      ? editBar(block.key, asNumber, visibleCards[0] === block.key, visibleCards[visibleCards.length - 1] === block.key, otherPages, !isList, block.type === "saved" ? { id: metric.id, name: metric.name } : null)
      : "";
    const pick = metric.segment && view.picks.has(metric.segment) ? view.picks.get(metric.segment)! : null;
    // Say so when a filter is narrowing the page but can't narrow this metric.
    const unfiltered = dashboard.filters
      .filter((f) => view.picks.get(f.segment) !== null && f.segment !== metric.segment)
      .map((f) => f.label);
    if (isList && shared) continue; // rows can hold personal data: never in a share link
    if (isList) {
      // Its rows as read at the last refresh: viewing never reads your app's database.
      const result = await readList(store, metric.id);
      if (result) oldestRefresh = Math.min(oldestRefresh ?? Infinity, result.refreshedAt);
      const listUnfiltered = dashboard.filters.filter((f) => view.picks.get(f.segment) !== null).map((f) => f.label);
      pieces.push({ type: "plate", render: () => listCard(metric, result, listUnfiltered, savedBy, bar) });
      continue;
    }
    if (asNumber) {
      // A tile compares with the range before (per day: kept for up to 90 days)
      // or with the start of the range (a snapshot).
      const days = metric.kind === "snapshot" ? view.range + 1 : view.range * 2 <= 90 ? view.range * 2 : view.range;
      const series = await readSeries(store, metric, days, pick);
      if (series.refreshedAt !== null) oldestRefresh = Math.min(oldestRefresh ?? Infinity, series.refreshedAt);
      const figures = tileFigures(metric.kind === "snapshot" ? "snapshot" : "events", series.rows.map((r) => r.value), series.recorded, view.range);
      pieces.push({ type: "tile", html: numberTile(metric, figures, series.refreshedAt, view.range, unfiltered, editing ? undefined : savedBy, bar) });
      continue;
    }
    const series = await readSeries(store, metric, view.range, pick);
    if (series.refreshedAt !== null) oldestRefresh = Math.min(oldestRefresh ?? Infinity, series.refreshedAt);
    const chart = { style: styles.get(metric.id) ?? "bars", canChange: canEdit };
    // Editors can open a day's rows; it comes back to this exact view.
    const here = `${dashboard.slug === "main" ? "/" : `/d/${dashboard.slug}`}?${viewQuery(view)}`;
    const drill =
      canEdit && !editing && metric.kind === "events"
        ? (day: string) => {
            const q = new URLSearchParams({ day, back: here });
            if (pick !== null) q.set("segment", pick);
            return `/drill/${metric.id}?${q}`;
          }
        : undefined;
    pieces.push({ type: "plate", render: (solo) => metricPlate(metric, series, view.range, unfiltered, solo, savedBy, chart, bar, drill) });
  }
  return { pieces, oldestRefresh, hiddenCards, order, pages, page: page?.slug ?? null, brief };
}

async function layoutOf(store: D1Database, slug: string): Promise<Layout> {
  try {
    const row = await store.prepare("SELECT value FROM settings WHERE key = ?1").bind(`layout:${slug}`).first<{ value: string }>();
    return parseLayout(row?.value);
  } catch {
    return NO_EDITS;
  }
}

// Everyone who's an admin, for "ask an admin".
async function adminList(store: D1Database, adminEmails: string[]): Promise<string[]> {
  const { results } = await store.prepare("SELECT email FROM people WHERE role = 'admin' ORDER BY email").all<{ email: string }>();
  return [...new Set([...adminEmails, ...results.map((r) => r.email)])];
}

// The sidebar: every dashboard, Explore for editors, and for admins how far
// setup has got. The setup checks read only d1-metrics' own database: the
// check of your app's database is the one remembered from the last refresh.
async function buildNav(
  who: Person,
  dashboards: Dashboard[],
  lastSlug: string | null,
  here: Dashboard | "explore" | "build" | "metrics" | "model" | "setup" | "people" | "starter" | "connect" | "dashboards" | null,
  range: number | null,
  checks: () => ReturnType<typeof runChecks>,
): Promise<Nav> {
  const suffix = range ? `?range=${range}` : "";
  let setup = null;
  if (can(who.role, "manage_people")) {
    try {
      setup = progressOf(await checks());
    } catch {
      setup = null; // a store without its tables: the Setup page itself explains
    }
  }
  return {
    dashboards: dashboards.map((d) => ({
      label: d.title,
      href: `${d.slug === "main" ? "/" : `/d/${d.slug}`}${suffix}`,
      current: typeof here === "object" && here !== null && d.slug === here.slug,
      last: d.slug === lastSlug,
    })),
    explore: can(who.role, "explore") ? { label: "SQL", href: "/explore", current: here === "explore" } : null,
    metrics: can(who.role, "explore") ? { label: "Metrics", href: "/metrics", current: here === "metrics" } : null,
    model: can(who.role, "explore") ? { label: "Data model", href: "/model", current: here === "model" } : null,
    build: can(who.role, "explore") ? { label: "New metric", href: "/build", current: here === "build" } : null,
    starter: can(who.role, "explore") ? { label: "New dashboard", href: "/starter", current: here === "starter" } : null,
    connect: { label: "Connect AI", href: "/connect", current: here === "connect" },
    // Dashboards opens the selected one: this one, or the one opened last.
    list: (() => {
      const picked = (typeof here === "object" && here !== null ? here : dashboards.find((d) => d.slug === lastSlug)) ?? dashboards[0];
      return { label: "Dashboards", href: `${!picked || picked.slug === "main" ? "/" : `/d/${picked.slug}`}${suffix}`, current: typeof here === "object" && here !== null };
    })(),
    here: typeof here === "string" ? here : null,
    setup,
  };
}

// Under a result: the "Save as metric" form, and after "Preview metric", the
// preview and the finished file. Only runs after the query itself passed the guard.
// The "Save as metric" panel under a result: the form, a preview, or saving
// to a dashboard (then the answer is to go and see it there).
async function savePanel(
  source: D1Database,
  store: D1Database,
  form: FormData,
  result: ExploreResult,
  email: string,
  dashboards: Dashboard[],
): Promise<{ html: string } | { redirect: string }> {
  const columns = result.columns!;
  const sql = result.sql.trim().replace(/;\s*$/, "");
  const intent = form.get("intent");
  if (intent !== "preview" && intent !== "save") {
    return { html: renderSaveForm(result.sql, columns, suggestDraft(columns, result.rows!), [], escapeHtml) };
  }
  const draft = draftFromForm(form);
  const problems = checkDraft(draft, sql, columns);
  const known = await metricsNow(store);
  let preview = "";
  if (!problems.length) {
    try {
      const counted = await previewDraft(source, draft, sql);
      await recordReads(store, "explore", counted.rowsRead);
      if (intent === "save") {
        const problem = await saveMetric(store, draft, sql, String(form.get("dashboard") ?? ""), email, {
          metricIds: known.all.map((m) => m.id),
          dashboards: dashboards.map((d) => d.slug),
        });
        if (!problem) {
          await countNow(source, store, counted.metric);
          const slug = String(form.get("dashboard"));
          return { redirect: `${slug === "main" ? "/" : `/d/${slug}`}?added=${encodeURIComponent(draft.id)}#${draft.id}` };
        }
        problems.push(problem);
      }
      if (!problems.length) {
        const add = renderAddToDashboard(draft, sql, dashboards, escapeHtml);
        preview = renderPreview(counted, metricFile(draft, sql), escapeHtml, add);
      }
    } catch (error) {
      problems.push(`Counting it failed: ${(error instanceof Error ? error.message : String(error)).replace(/^D1_ERROR:\s*/, "")}`);
    }
  }
  return { html: renderSaveForm(result.sql, columns, draft, problems, escapeHtml, preview) };
}

async function themed(response: Response, env: Env): Promise<Response> {
  if (!response.headers.get("content-type")?.startsWith("text/html")) return response;
  const theme = resolveTheme(pickBrand(await savedBrand(env.METRICS_DB), env));
  if (theme.name === DEFAULT_NAME && !theme.css) return response;
  return new Response(applyTheme(await response.text(), theme, escapeHtml), response);
}

// Every deployed copy is someone's private dashboards: never in search results.
function keepOutOfSearch(response: Response): Response {
  const out = new Response(response.body, response);
  out.headers.set("X-Robots-Tag", "noindex, nofollow");
  return out;
}

function html(body: string, status = 200): Response {
  return new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8" } });
}

function text(body: string, status = 200): Response {
  return new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
}
