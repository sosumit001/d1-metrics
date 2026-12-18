# d1-metrics guide

Everything d1-metrics does, in detail. To deploy it, start with the
[README](../README.md).

- [Metrics](#metrics)
- [Dashboards](#dashboards)
- [SQL](#sql)
- [Metrics: export and import](#metrics-export-and-import)
- [Ask your AI client (MCP)](#ask-your-ai-client-mcp)
- [Share links](#share-links)
- [Weekly digest](#weekly-digest)
- [Starter dashboards and templates](#starter-dashboards-and-templates)
- [Your name and colour](#your-name-and-colour)
- [Drill-down](#drill-down)
- [New metric, without SQL](#new-metric-without-sql)
- [Data model](#data-model)
- [Sign-in: passkeys or Cloudflare Access](#sign-in-passkeys-or-cloudflare-access)
- [People and roles](#people-and-roles)
- [Setup](#setup)

## Metrics

Each file in `metrics/` is one metric. It's a SQL query that returns one row
per event, with a short header:

```sql
-- name: Signups
-- description: New workspaces created.
-- time_column: created_at
-- time_unit: ms
SELECT created_at FROM workspaces
```

- `name`: shown on the dashboard (required).
- `description`: shown under the name (optional).
- `time_column`: the column holding each event's time (required).
- `time_unit`: how that column stores time: `ms` (Unix milliseconds), `s` (Unix seconds) or `text` (ISO dates like `2026-12-17 10:00:00`).
- `group_by`: optional. A column the query also returns; each day's column is
  split by its values (the five largest get a colour, the rest add up to
  "Other"). Empty values show as "(none)".
- `sum`: optional. A numeric column the query also returns; each day shows the
  sum of that column instead of the number of rows (text that isn't a number
  counts as 0).
- `kind`: `events` (the default) or `snapshot`. An events metric counts things
  that happened, so any past day can be recounted. A snapshot measures how
  things stand right now (workspaces per plan, MRR): it has no `time_column`,
  each refresh records today's value, and its history starts the day it's
  added. Changing a snapshot's query clears its history.
- `format`: optional. `number` (the default), `currency` with a three-letter
  code (`currency USD` shows $1,780.33; `currency INR` shows ₹2,500), or
  `percent` for snapshots whose value is already a percentage (12.5 shows as
  12.5%). Display only: changing it never recounts anything.
- `segment`: optional. A column dashboard filters can pick a value of, like
  `workspace_type` (`real` / `test`). Each refresh keeps the numbers per value
  as well as for all values together, so changing a filter on the page is
  instant and never touches your app's database.

```sql
-- name: Workspaces by plan
-- kind: snapshot
-- group_by: plan
SELECT plan FROM workspaces
```

```sql
-- name: Signups by plan
-- time_column: created_at
-- time_unit: ms
-- group_by: plan
SELECT created_at, plan FROM workspaces
```

```sql
-- name: Credits used
-- time_column: created_at
-- time_unit: ms
-- group_by: kind
-- sum: amount
SELECT created_at, kind, amount FROM usage
```

The file name becomes the metric's id: `metrics/signups.sql` is served at
`/api/metrics/signups`. Put it on a dashboard to show its chart; a file
with a mistake stops `npm run dev` and `wrangler deploy` with a message that
names it.

## Dashboards

Each file in `dashboards/` is a page. `main.md` is the home page; any other
file, like `dashboards/revenue.md`, is served at `/d/revenue`. A dashboard is
Markdown with metrics placed on their own lines:

```md
# Growth

How many teams are signing up, and how many of them pay.

{% number signups %}
{% number mrr %}

{% metric signups %}
```

Light or dark follows your system unless you pick one with the switch at the
bottom of the sidebar (kept in your browser). On small screens the sidebar is a
drawer behind the menu button.

Anyone can flip a chart card to a table with the small chart / table switch
in its header. That's a viewing choice, remembered in their browser only.

A **list** shows a query's rows as a small table instead of a chart, such as
the latest signups or the biggest accounts. It's a metric file with
`-- kind: list` (and `-- limit:`, 1 to 50 rows, default 10; up to 8
columns), placed with `{% list id %}`. Its rows are read at each refresh,
through the same read-only guard as the SQL page, and kept in d1-metrics' own
database, so viewing a dashboard still never reads your app's database. Time
columns show as dates. On the SQL page, Save as metric has a **list** kind too.

```sql
-- name: Latest signups
-- kind: list
-- limit: 8
SELECT name, plan, created_at FROM workspaces ORDER BY created_at DESC
```

A dashboard can have pages, shown as tabs under its title: after the title,
each further `# Name` heading starts one. Cards before the first make an
"Overview" page; the opening sentence and filters stay above the tabs, on
every page. The page is in the address (`?page=revenue`), so links, Refresh
and the range keep you on it, and only its own cards are read.

```md
# Growth

How many teams are signing up, and how many of them pay.

{% number signups %}
{% metric signups %}

# Revenue

{% metric mrr %}
```

Editors can change how a metric's chart is drawn from its card: **Bars** or
**Line**, and for a split metric **Stacked**, **Side by side** or **Lines**.
The choice is kept in d1-metrics' own database and applies for everyone.
Lines break over days a snapshot wasn't recorded, rather than drawing zero.

Editors can also rearrange a dashboard in the browser: **Edit layout** gives
each card ↑ ↓ (a move passes the next card, or the next section heading into
that section), **As number** / **As chart**, **Move** to another page, and **Hide**. While
editing you can also **add a page** (a dashboard without pages gets an
"Overview" for its existing cards), and rename or remove pages added this way;
a removed page's cards join the page before it. Changes are saved
for everyone in d1-metrics' own database, on top of the dashboard file, which
stays as it is: metrics added to the file later appear next to their file
neighbours, and **Reset to file** drops the edits.

`{% number id %}` shows a metric as a single figure instead of a chart: the
total for the chosen range (or, for a snapshot, how it stands now), with how
it compares to the range before (or to the start of the range). The change is
written out with an arrow, never shown by colour alone, and stays neutral,
since whether "up" is good depends on the metric. Tiles next to each other
sit in a row. Metrics saved from the SQL page can switch between chart and number
from their card.

A filter adds a dropdown at the top, for every metric with that segment:

```md
{% filter workspace_type label="Workspaces" default="real" %}
```

`default` is what the page shows until someone picks another value (leave it
out to show all). Metrics without the segment say the filter doesn't apply to
them. The chosen range and filters are in the page's address, so a view can be
bookmarked or shared.

The first `#` heading is the page title. Headings, paragraphs, `**bold**` and
`` `code` `` are supported; any HTML in the file is shown as text. A metric
that doesn't exist stops the build with the file and line number.

## SQL

The **SQL** page (at `/explore`) runs your own queries.

`/explore` runs your own SQL against your app's database and shows the result
as a table, with a chart when it has a date column and a number column. The
tables and columns are listed beside the box.

It's read-only by design. Every query is parsed (by
[datafusion-sqlparser-rs](https://github.com/apache/datafusion-sqlparser-rs),
compiled to WebAssembly) and refused unless it's exactly one query with no
INSERT, UPDATE, DELETE or MERGE anywhere inside it, including inside `WITH`.
What runs is wrapped as `SELECT * FROM (…) LIMIT 1001`, and every query,
allowed or refused, is logged in `query_runs` with who ran it. A query still
runs on your app's database, so a heavy one keeps it busy while it runs.

### Save as metric

Under a result, **Save as metric** turns the query into a metric. Pick the
name, kind, time column, split, sum, segment and format (the choices come from
the result's columns, and the time column and how it's stored are guessed
from the values). **Preview metric** counts it with the same code the
dashboards use. Then either:

- **Add to dashboard**: it's kept in d1-metrics' own database, counted from
  the last 90 days straight away, and shown at the end of the dashboard you
  pick, under "Saved from SQL". No deploy. Refreshes count it like any
  other metric. Editors can remove it from its plate.
- **Keep it in your repo as a file**: copy or download the finished `.sql`
  file into `metrics/` (or your deployment's `metrics/`), put
  `{% metric <name> %}` on a dashboard and deploy. Same counting, same hash,
  so moving a saved metric into a file doesn't recount it.

For a metric, the query returns one row per event (`SELECT created_at, source
FROM lead_event`), not a per-day summary: d1-metrics does the counting.

## Metrics: export and import

Editors and admins get a **Metrics** page: every metric, which dashboard it's
on, how it counts, and whether it's a file in the repo or was saved from
the SQL page (and by whom).

- **Download all as a zip** gives you `metrics/<id>.sql` files, ordinary
  metric files with one extra `-- dashboard:` line recording where each one
  sits (the build ignores it). Copy them into a repo's `metrics/`, keep them
  as a backup, or share them.
- **Import** takes `.sql` metric files, or a `.zip` of them (an export, or one
  your computer made). Each is checked like Save as metric: the read-only
  guard, the build's rules, and its columns on your database. Then it's saved
  to the dashboard its file names (or the one you pick) and counted at once.
  Files whose ID is already here are skipped.

The SQL page also shows Unix-time columns (`created_at` and the like) as UTC dates,
with the raw number on hover.

## Ask your AI client (MCP)

d1-metrics is also an MCP server, at `/mcp`, so Claude, Cursor or any MCP
client can answer "how did sign-ups do this week?" from the same numbers as
the dashboards. d1-metrics never calls a model itself: the client does the
thinking, on the user's own plan.

| Tool | What it does | Who |
|---|---|---|
| `list_dashboards` | Dashboards, their metrics and filters | everyone |
| `get_metric` | A metric per day for 1 to 90 days, with groups and a filter, from the stored counts | everyone |
| `describe_tables` | Tables, columns and links | editors, admins |
| `run_query` | One read-only SELECT through the SQL page's guard, logged, reads on the meter, up to 200 rows | editors, admins |
| `day_rows` | Drill-down: the rows behind one day | editors, admins |
| `refresh_counts` | Recount every metric now (at most once a minute) | everyone |
| `preview_metric` | Check a query as a metric and see what it would count | editors, admins |
| `create_metric` | Make a metric from a query and put it on a dashboard | editors, admins |
| `delete_metric` | Delete a metric made in d1-metrics, with its counts | editors, admins |
| `set_chart_style` | Bars, lines, or side by side | editors, admins |
| `create_dashboard` | Make an empty dashboard | editors, admins |
| `list_templates`, `create_from_template` | See which templates fit, and make a dashboard from one | editors, admins |
| `delete_dashboard` | Delete a dashboard made in d1-metrics, with its metrics | editors, admins |
| `get_layout`, `edit_layout` | A dashboard's cards and pages; move, hide, show as number, add pages | editors, admins |
| `list_share_links`, `create_share_link`, `revoke_share_link` | Read-only share links | admins |

Nothing ever writes to your app's database: every change is to d1-metrics' own,
exactly as the same button in the browser would make it, and everything made
by an AI client is recorded as made by you "(AI)". Queries go through the same
read-only guard as the SQL page, and columns that may hold secrets are left out
of rows. Tools that change things are marked as such, so Claude and Cursor ask
before running them. On purpose, AI clients can't manage people, sign-in,
tokens, the digest's webhook or which database is read.

Paste `https://<your worker>/mcp` into your client:

- **Claude** (web, desktop, mobile): Settings → Connectors → Add custom connector.
- **Claude Code**: `claude mcp add --transport http d1-metrics https://<your worker>/mcp`
- **Cursor**: `{ "mcpServers": { "d1-metrics": { "url": "https://<your worker>/mcp" } } }`

The first time, the client opens a sign-in page; after that it's connected,
and acts as you with your role.

- **With passkey sign-in** (the default), d1-metrics is the client's OAuth
  server: you sign in with your passkey at `/authorize` and approve. See
  [Sign-in](#sign-in-passkeys-or-cloudflare-access).
- **With Cloudflare Access**, turn on **Managed OAuth** once: Zero Trust →
  Access controls → Applications → Edit on the d1-metrics app → Advanced
  settings → Managed OAuth → Save. Access then signs AI apps in with the same
  login and policies as browsers. No paths bypass Access.

For a client that can only send a header, make a personal token on **Connect
AI**. It acts as you with your role, is shown once and stored only as a SHA-256
hash, can be revoked there, and stops working if you're removed.

## Share links

On a dashboard, admins click **Share** to make a read-only link for someone
without an account: an investor, a client, a teammate's phone. Pick how long it
works (7, 30 or 90 days, or no end date); the link is shown once, and the panel
lists live links with their view counts and **Revoke**.

The link opens the dashboard on its own, without the sidebar: charts, numbers,
pages, ranges and filters, from the stored counts. It never shows lists of rows
(they can hold personal data), offers no drill-down, no Refresh and no editing,
and never reads your app's database. It's marked noindex, and sends no
Referer. Only a hash of each link is stored.

With passkey sign-in, links work as they are. With Cloudflare Access in front,
add `/s/*` to the Access app's **Public path overrides**, or the link asks for
a sign-in.

## Weekly digest

On Setup, under **Weekly digest**, an admin pastes a Slack or Discord webhook
(or any https URL), picks a day, hour and time zone, and clicks **Send a test
now**. Every week after that, the hourly refresh posts each dashboard's numbers
for the last seven full days (UTC) against the seven before: the total, the
change, and the busiest day; snapshots compare their latest value with a week
earlier. Filters are at their defaults, as the dashboard opens.

It's built from the stored counts, so it reads nothing from your app's database,
and it goes out once a week even though the refresh runs hourly.

- **Slack**: Apps → Incoming Webhooks on a channel; the message uses Slack blocks.
- **Discord**: channel Settings → Integrations → Webhooks; one embed per dashboard.
- **Anything else** gets JSON (`"type": "d1-metrics.digest"`) with every figure,
  for Zapier, n8n, Google Chat relays or your own code.

The webhook address is kept in d1-metrics' own database and only ever shown as
its host. Email isn't built in: Cloudflare's Email Sending needs a domain on
Cloudflare and Workers Paid to reach any address, while a webhook needs neither.

## Starter dashboards and templates

**New dashboard** in the sidebar (editors and admins) opens a gallery of
templates, each matched to the connected database, so a card says how much of
it your tables can count ("4 of 5 charts fit"):

| Template | Charts | Looks for |
|---|---|---|
| From your tables | one per table with a creation time | any table |
| Sign-ups and teams | sign-ups, sign-ins, organizations, members by role, invitations by status | `user`, `session`, `organization`, `member`, `invitation` (Better Auth's names) |
| Plans and revenue | sign-ups, new accounts by plan, subscriptions by status, cancellations, amount paid | `user`, a workspace or organization table with `plan`, `subscription` (with `canceled_at`), `payment` or `invoice` with an amount |
| Product activity | up to four event, usage or log tables, split by type | `*event*`, `*usage*`, `*audit*`, `*_log` |
| Orders and revenue | orders by status, revenue, items sold, new customers, refunds | `orders` (with `total`), `order_items`, `customers`, `refunds` |

Pick one, untick what you don't want, and the charts it can't make are listed
with what they'd need. Templates live in `src/templates.ts`: a recipe is a
table pattern plus preferred time, split and sum columns, so adding your own is
a few lines. Their pictures are inline SVG drawn with the theme's colours, so
they follow light, dark and your accent.

**From your tables** draws one up from the connected database: a per-day chart for each table that records when its rows
were made (`created_at`, `createdAt`, `inserted_at`…), split by a column like
`status`, `plan`, `role` or `type` when there is one. Tables others link to
(users, organizations) come first, up to 8. Bookkeeping and sign-in tables
(`d1_migrations`, `session`, `account`, anything with `token` or `secret`) are
left out. Untick any you don't want, then **Make the dashboard**: the metrics
are saved and counted from the last 90 days, once, then kept up to date by the
hourly refresh.

These dashboards live in d1-metrics' own database, not in files, so making
one needs no deploy. Rearrange them with Edit layout; **Delete** there removes
the dashboard and its metrics. To keep one in your repo, export its metrics
from the Metrics page.

## Your name and colour

Admins set a name and an accent colour on Setup, under **Look**, or in
`wrangler.jsonc` as `BRAND_NAME` and `BRAND_ACCENT` (Setup takes over from
those; Reset goes back). The name replaces "d1-metrics" in the sidebar and the
browser tab; the accent colours the mark, the current page and the favicon.

Any colour works, because d1-metrics adjusts it rather than trusting it:

- Its lightness is nudged per theme until it reads at 3:1 on the page, in
  light and in dark.
- It leads the charts, and the other chart colours (orange, teal, plum,
  green, rose, plus a blue and a gold in reserve) are rearranged around it so
  that neighbours stay apart for colour-blind readers (OKLab ΔE ≥ 8 under
  simulated protanopia and deuteranopia) and for everyone (ΔE ≥ 15), with no
  near-twins. Light and dark use the same order, so a series keeps its colour.
- A colour too close to grey to work in a chart leaves the charts as they are.

Setup shows the resulting chart colours and says what was adjusted.

## Drill-down

On a per-day chart, editors can click a day (or its row in the table view) to
see the rows behind it: read from your app's database on demand, through the
read-only guard, at most 50, newest first. When the metric reads from one table
(no GROUP BY, DISTINCT, UNION or WITH), you see the whole row, whatever the
query selects; otherwise, the columns the query returns. Columns that may hold
a secret (password, token, secret, hash, salt, key…) are never shown. Columns
picks which ones to show, saved per metric. A split metric's groups are chips (All, free, starter…), the
dashboard's filter carries over, and the reads count on the cost meter.
Viewers don't get the links: rows can hold personal data.

## New metric, without SQL

**New metric** (editors) builds a metric from menus: count rows or the total of
a number column, of a table, per day by a time column or as a snapshot, split
by one of its columns or, through the data model's links, by a column of a
linked table (leads by company plan), with up to two filters. It writes the
query (**Show the SQL it writes**), runs it through the read-only guard,
guesses how times are stored from a few values, previews it with the
dashboards' counting code, and adds it to a dashboard like any saved metric.

## Data model

Editors get a **Data model** page: how your tables connect, which the visual
builder (next) joins along, so nobody has to write a JOIN. Links come from:

- **Your schema**: foreign keys in your tables' definitions (`REFERENCES`),
  read in one query and parsed with the same SQL parser as the guard.
- **Suggestions**: a column ending in `_id` that names a table
  (`company_id` → `company`, `owner_member_id` → `member`,
  `category_id` → `categories`). Each waits for **Confirm** or **Not a link**.
- **Added here**: any link the names don't give away, like an `author` column
  holding a user's id.

Links can be set aside and brought back. Choices are kept per database in
d1-metrics' own settings; your app's database is only read (its table list).

## Sign-in: passkeys or Cloudflare Access

d1-metrics picks its sign-in from your config:

- **Neither `ACCESS_TEAM_DOMAIN` nor `ACCESS_AUD` set: passkeys.** d1-metrics
  signs people in itself. Nothing to set up in Cloudflare.
- **Both set: Cloudflare Access.** Access decides who gets in, with your
  team's own login and policies.

With passkeys:

1. **Open your new deploy straight away.** The first person to open it, while
   it has no passkey, creates the admin passkey (with `ADMIN_EMAILS` set, only
   for those emails). After that the setup screen is gone for good.
2. **Add people on People.** Each gets a one-time sign-in link (7 days) to send
   them; opening it lets them create their own passkey. No email is sent.
3. **Sign in** with the passkey: no email or password to type. Sessions last 30
   days; **Your account** (click your email in the sidebar) adds a passkey on
   another device, removes one, or signs out.
4. **Lost a passkey?** An admin makes a new **Sign-in link** on People. If the
   only admin lost every passkey:
   `node scripts/signin-link.mjs you@example.com https://<your worker>` (add
   `--config …` for a deployment folder) writes a link with your own wrangler
   login and prints it.

Removing someone on People removes their passkeys and ends their sessions.
Only hashes of session and link tokens are stored, and passkeys never leave
the device or password manager that holds them.

AI apps sign in with passkeys too: with passkey sign-in, d1-metrics is its own
OAuth server for MCP clients (Claude's custom connectors, Claude Code, Cursor).
Paste `https://<your worker>/mcp` into the client; it registers itself, opens
`/authorize` here, you sign in with your passkey and approve, and it connects
with your role. Access tokens last an hour and refresh for 30 days (PKCE);
**Connect AI** lists connected apps with Disconnect. Personal tokens still work
for clients that only send a header.

## People and roles

Passkey sign-in (or Cloudflare Access) decides who can open d1-metrics at
all. Inside, each person has a role:

- **Viewer**: sees dashboards, picks ranges and filters, presses Refresh.
- **Editor**: also uses the SQL page (raw rows, run on your app's database) and
  builds metrics.
- **Admin**: also manages people, on the **People** page.

Everyone new starts as a viewer; an admin can promote them on People. With
Access, people are recorded the first time they sign in, and admins can also add
someone before then.
Emails in the optional `ADMIN_EMAILS` setting (comma-separated, in
`wrangler.jsonc` vars or as a secret) are always admins. With no admin at all,
the first person to sign in becomes the admin, so a fresh deploy is never
locked. The last admin can't be removed.

## Setup

Admins get a **Setup** page (in the sidebar) that checks everything a deploy needs,
each with what's wrong and what to do: who's admin, sign-in, d1-metrics' own
database (its migrations), your app's database, metrics that couldn't be
counted (with the database's reason), the hourly refresh and people. The first
person into a fresh deploy lands there, and admins see a notice on dashboards
when a metric fails to count. In the sidebar, Setup carries a ring showing how
many checks are done; clicking it lists what's left.

The check of your app's database runs on the Setup page and after each
refresh, and is remembered for the ring, so viewing a page never reads your
app's database.

Setup also has a cost meter: rows d1-metrics read from your app's database
today and over the last 14 days, split into refreshes and SQL queries, against
the 5 million rows a day D1's free plan includes. D1 bills by rows read. It
counts only what d1-metrics reads, not your app's own queries. The SQL page shows
the rows read for each query and suggests narrowing one that reads over
100,000. Through the SOURCE_DB binding, SQL page queries aren't measured (a
binding doesn't report them); through a chosen database, everything is.

d1-metrics brings its own database up to date on the first request after each
deploy. If that ever fails, every page says so, with the database's reason and
the commands to run by hand.

### Cloudflare API token (optional)

With a Cloudflare API token, d1-metrics can see every D1 database in your
account, and you choose which one it reads on the Setup page instead of
binding it in `wrangler.jsonc`. Make it read-only:

1. In Cloudflare: My Profile, API Tokens, Create Token, Custom token.
2. Permission: Account, D1, Read. Account resources: just your account.
3. Store it, and your account ID (`npx wrangler whoami` shows it), as secrets:

```sh
npx wrangler secret put CF_API_TOKEN
npx wrangler secret put CF_ACCOUNT_ID
```

For a deployment folder, add `--config deployments/<name>/wrangler.jsonc`. For
local development, put both in `.dev.vars`.

Then on Setup, the **Your app's database** card has a **Read** dropdown with
the SOURCE_DB binding (if you have one) and every database the token can see.
Switching clears the counts and recounts 90 days from the new database right
away. Refreshes and the SQL page then read it through Cloudflare's API, and the SQL page
shows how many rows D1 read for each query, which is what D1 bills. With a
chosen database, the SOURCE_DB binding is optional.

Read-only matters: since July 2025, Cloudflare refuses writes over its API to
any token without D1 Edit, so a D1 Read token can't change your data even if a
query slipped past d1-metrics' own check. The token is never shown.
