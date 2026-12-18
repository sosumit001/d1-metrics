// Who is signed in, checked properly.
//
// Cloudflare Access signs every request it lets through with a token (a JWT)
// in the `Cf-Access-Jwt-Assertion` header. We check that token's signature
// against Access's public keys and that it was issued for this app, then read
// the email from it. A plain email header alone is never trusted, because
// anyone who can reach the Worker another way could set one.

import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

export interface AccessConfig {
  teamDomain: string; // e.g. https://your-team.cloudflareaccess.com
  aud: string; // the Access application's AUD tag
}

// Fetched once per Worker instance; jose caches and refreshes the keys.
const keySets = new Map<string, JWTVerifyGetKey>();

function keysFor(teamDomain: string): JWTVerifyGetKey {
  let keys = keySets.get(teamDomain);
  if (!keys) {
    keys = createRemoteJWKSet(new URL(`${teamDomain}/cdn-cgi/access/certs`));
    keySets.set(teamDomain, keys);
  }
  return keys;
}

// Returns the signed-in email, or null if the token is missing or invalid.
export async function verifiedEmail(
  request: Request,
  config: AccessConfig,
  keys: JWTVerifyGetKey = keysFor(config.teamDomain),
): Promise<string | null> {
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) return null;

  try {
    const { payload } = await jwtVerify(token, keys, {
      issuer: config.teamDomain,
      audience: config.aud,
      algorithms: ["RS256"],
    });
    return typeof payload.email === "string" && payload.email ? payload.email : null;
  } catch {
    return null;
  }
}

// Reads the settings, so a missing one is reported instead of quietly
// letting nobody (or everybody) in.
export function accessConfig(env: { ACCESS_TEAM_DOMAIN?: string; ACCESS_AUD?: string }): AccessConfig | null {
  const teamDomain = env.ACCESS_TEAM_DOMAIN?.trim().replace(/\/+$/, "");
  const aud = env.ACCESS_AUD?.trim();
  if (!teamDomain || !aud || !teamDomain.startsWith("https://")) return null;
  return { teamDomain, aud };
}
