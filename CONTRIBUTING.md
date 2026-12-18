# Contributing

Thanks for helping. Bug reports, fixes, templates and docs are all welcome.

## Set up

You need Node 22 or later. No Cloudflare account is needed to develop:
everything runs locally.

```sh
npm install
npm run db:migrate
npm run db:seed
echo 'DEV_USER_EMAIL="you@example.com"' > .dev.vars
npm run dev
```

In a second terminal, `npm run refresh` counts the metrics once. Open
http://localhost:8787.

## Before you open a pull request

```sh
npm run typecheck
npm test
```

Both run on every pull request too.

- **Keep the promises.** d1-metrics only reads the app's database (`SOURCE_DB`).
  Every query from people or AI clients goes through the read-only guard in
  `src/guard.ts`. Dashboards read only d1-metrics' own database. A change that
  bends one of these needs a good reason, said in the pull request.
- **Migrations** for d1-metrics' own database go in `migrations/`, numbered
  next. Never edit one that's already released: add a new one. They run by
  themselves on the first request after a deploy.
- **Tests** live in `test/` and use Node's built-in runner. Store code is
  tested against real SQLite (`node:sqlite`), not mocks.
- **Words in the UI** are plain and specific: say what happens ("Fill with
  sample data"), and in an error, what to do next.
- **Templates** are a few lines in `src/templates.ts`; new ones for common
  schemas are especially welcome.

## Never commit

Your `.dev.vars`, anything in `.wrangler/`, or a `wrangler.jsonc` with your own
database ids or Access settings. Keep your own setup in `deployments/<name>/`,
which git ignores (see [deployments/README.md](deployments/README.md)).
