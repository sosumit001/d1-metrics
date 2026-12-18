# Deployments

The `metrics/`, `dashboards/` and `wrangler.jsonc` at the top of this repo are
the demo: fake data, safe to publish. To run d1-metrics on your own app's
database, give it a folder here:

```
deployments/
  your-app/
    wrangler.jsonc     its own Worker name, databases and Access settings
    metrics/           your metric files
    dashboards/        your dashboards
```

Both folders are optional: with no `dashboards/main.md`, the home page is the
first dashboard made in the browser or by an AI client, and with no metric
files, every metric is made that way too.

Everything in `deployments/` except this README is ignored by git, so your
table names, queries and database ids are never committed to this repo.
Back the folder up elsewhere (or keep it in a private repo).

Run every command from the repo root and point it at the folder's config:

```sh
npx wrangler dev --config deployments/your-app/wrangler.jsonc
npx wrangler deploy --config deployments/your-app/wrangler.jsonc
npx wrangler d1 migrations list METRICS_DB --remote --config deployments/your-app/wrangler.jsonc
```

Leave `database_id` out of a new database and `wrangler deploy` creates it
and writes the id in. For your app's existing database, paste its id
(`npx wrangler d1 list`).

d1-metrics applies its own migrations to `METRICS_DB` (its own database) on
the first request after a deploy; `migrations apply` by hand still works and
the two agree. Never run migrations against `SOURCE_DB`: that's your app's
database, so give its entry no `migrations_dir`.
