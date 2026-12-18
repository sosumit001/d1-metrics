# d1-metrics

Free, open-source dashboards for your Cloudflare D1 database, deployed to your
own Cloudflare account in one click. Write a metric as one SQL query, or pick
it from menus; d1-metrics counts it per day and keeps the dashboards up to
date, without your data leaving your account.

**Website:** [d1-metrics.sumitso.in](https://d1-metrics.sumitso.in)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dashboard-dark.png">
  <img src="docs/screenshots/dashboard-light.png" alt="A d1-metrics dashboard: four headline numbers, and sign-ups per day as bar charts, split by plan">
</picture>

- **Your data stays in your account.** d1-metrics is one Worker and one D1
  database of its own, deployed next to your app. No outside service, no
  per-seat price: it fits Cloudflare's free plan.
- **Dashboards never slow your app down.** Metrics are counted per day, once
  an hour, into d1-metrics' own database. Opening a dashboard reads only that,
  never your app's tables.
- **Read-only, by design.** Every query typed on the SQL page, saved as a
  metric or sent by an AI client is parsed, and refused unless it's a single
  SELECT.
- **Starts without SQL.** Templates match your tables (Better Auth, plans and
  billing, orders, event logs), and **New metric** builds a query from menus.
- **Sign-in included.** Passkeys out of the box, or Cloudflare Access if your
  team already uses it; viewer, editor and admin roles.
- **Ask Claude about your numbers.** d1-metrics is an MCP server, so Claude,
  Cursor and other clients answer "how did sign-ups do this week?" from the
  same numbers. It never calls a model itself, so there's no AI bill.
- **Share and get updates.** Read-only links for people without an account,
  and a weekly digest to Slack, Discord or any webhook.

## Deploy

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/sosumit001/d1-metrics)

The button copies this repo into your GitHub account, creates both databases
and deploys the Worker, all in your browser; you need a Cloudflare account (the
free plan works). Each push to your copy deploys again.

Or from a terminal, with Node 20 or later:

```sh
git clone https://github.com/sosumit001/d1-metrics
cd d1-metrics
npm install
npx wrangler deploy
npm run demo:remote
```

`wrangler deploy` asks you to log in, creates both databases and writes their
ids into `wrangler.jsonc`. `npm run demo:remote` fills the demo database with
fake sign-ups.

## First steps

1. **Open your Worker's URL** (`https://d1-metrics.<you>.workers.dev`). The
   first person to open it creates the admin passkey; after that, the setup
   screen is gone.
2. **Setup** checks everything a deploy needs and says what's left. On a fresh
   deploy, **Fill with sample data** gives the demo dashboard something to show.
3. **Point it at your app.** Change `SOURCE_DB` in `wrangler.jsonc` to your
   app's D1 database (`npx wrangler d1 list` shows its id) and deploy again. Or set a
   read-only Cloudflare API token as a secret, and pick the database on Setup. d1-metrics only ever reads it.
4. **Make a dashboard.** **New dashboard** offers templates matched to your
   tables, with how many of their charts your tables can fill.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/templates-dark.png">
  <img src="docs/screenshots/templates-light.png" alt="The New dashboard page: five templates, each saying how many of its charts the connected database can fill">
</picture>

5. **Invite your team** on **People**: each person gets a one-time sign-in link
   to make their own passkey.
6. **Connect Claude** (optional): paste `https://<your worker>/mcp` into Claude's
   custom connectors, Claude Code or Cursor, and approve with your passkey.

To keep your own metrics and dashboards as files, apart from this repo's demo,
see [deployments/README.md](deployments/README.md).

## How it works

d1-metrics uses two databases:

- **Your app's database** (`SOURCE_DB`). d1-metrics only reads it, and only in
  a refresh: each metric's last 3 days are recounted every hour, and its last
  90 days when it's new or its query changes. (The one exception is **Fill with
  sample data**, which only writes to a database with no tables.)
- **Its own database** (`METRICS_DB`), holding those daily counts, people,
  passkeys and settings. It creates and updates its own tables.

Numbers on a dashboard are therefore up to an hour old, and each chart says
when it was counted; **Refresh now** recounts at once. Setup has a cost meter
of the rows d1-metrics reads from your app's database, which is what D1 bills.

The SQL page runs your own queries through the same read-only guard, with a
chart when the result has dates:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/sql-dark.png">
  <img src="docs/screenshots/sql-light.png" alt="The SQL page: a query with syntax highlighting, and its result drawn as a bar chart of sign-ups per day">
</picture>

Metrics can be SQL files in `metrics/`, saved from the SQL page, built with
**New metric**, or made by a template:

```sql
-- name: Signups
-- time_column: created_at
-- time_unit: ms
-- group_by: plan
SELECT created_at, plan FROM workspaces
```

## MCP server

d1-metrics is also a read-only MCP server for your D1 metrics, at
`https://<your worker>/mcp`. Claude, Claude Code and Cursor connect to it, you
approve with your passkey (or Cloudflare Access), and they can answer "how did
sign-ups do this week?" from the same counts as the dashboards. Editors' clients
can also run read-only SQL and build: create metrics and dashboards, use
templates, and arrange layouts, all without touching your app's database. d1-metrics never calls a model itself, so there's
no AI bill. Setup for each client is in [the guide](docs/guide.md#ask-your-ai-client-mcp).

**[The guide](docs/guide.md)** covers everything in detail: metric files,
dashboards, the SQL page, MCP, share links, the digest, templates, sign-in,
roles and Setup.

## Develop

```sh
npm install
npm run types
npm run db:migrate   # creates the local demo database (d1-metrics' own makes itself)
npm run db:seed      # fills the demo app database with fake signups
echo 'DEV_USER_EMAIL="you@example.com"' > .dev.vars
npm run dev
```

Then, in a second terminal, run the refresh once (locally there's no hourly cron):

```sh
npm run refresh
```

Open http://localhost:8787.

`npm test` runs the tests (Node's built-in runner, no extra packages).

## Contributing

Issues and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).
Security reports go privately, as [SECURITY.md](SECURITY.md) says.

## License

[MIT](LICENSE).
