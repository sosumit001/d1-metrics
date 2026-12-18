# Security

Please don't report a vulnerability in a public issue. Use GitHub's
**Report a vulnerability** button on this repo's Security tab, which reaches
the maintainer privately. Expect a reply within a week.

Especially welcome: a way past the read-only guard (`src/guard.ts`), a way to
read data without signing in or beyond your role, or a way to see a share
link's dashboard after it's revoked.

What d1-metrics stores: daily counts, people's emails and roles, and hashes of
sessions, sign-in links, share links and tokens (never the tokens themselves).
Passkeys stay on people's devices; only their public keys are stored.
