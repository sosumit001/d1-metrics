// A one-time sign-in link, made from the command line: for when the only
// admin has lost every passkey (passkey sign-in, without Cloudflare Access).
//
//   node scripts/signin-link.mjs you@example.com https://your-worker.workers.dev
//   node scripts/signin-link.mjs you@example.com https://… --config deployments/x/wrangler.jsonc
//
// It writes the link's hash into d1-metrics' own database with wrangler (your
// own Cloudflare login, --remote), then prints the link. It works once, for 7
// days, and only for someone listed on People (or in ADMIN_EMAILS).

import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";

const [email, site, ...rest] = process.argv.slice(2);
if (!email || !site || !/^[^@\s]+@[^@\s]+$/.test(email) || !/^https?:\/\//.test(site)) {
  console.error("Usage: node scripts/signin-link.mjs <email> <https://your-worker-address> [--config <wrangler config>]");
  process.exit(1);
}
const who = email.trim().toLowerCase();
const token = "d1m_i_" + randomBytes(32).toString("base64url");
const hash = createHash("sha256").update(token).digest("hex");
const now = Date.now();
const sql = `DELETE FROM invites WHERE email = '${who.replace(/'/g, "''")}' AND used_at IS NULL; INSERT INTO invites (hash, email, created_by, created_at, expires_at) VALUES ('${hash}', '${who.replace(/'/g, "''")}', 'command line', ${now}, ${now + 7 * 24 * 3600_000});`;
execFileSync("npx", ["wrangler", "d1", "execute", "METRICS_DB", "--remote", "--command", sql, ...rest], { stdio: ["ignore", "ignore", "inherit"] });
console.log(`\nSign-in link for ${who} (works once, for 7 days):\n\n${site.replace(/\/$/, "")}/invite/${token}\n`);
