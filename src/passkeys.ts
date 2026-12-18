// Built-in sign-in with passkeys, for deployments without Cloudflare Access.
//
// - The first person to open a fresh deploy creates the admin passkey (only
//   while no passkey exists; with ADMIN_EMAILS set, only for those emails).
// - Everyone else gets a one-time invite link from an admin (People), opens
//   it and creates their own passkey. A new link also recovers a lost one.
// - Signing in uses discoverable passkeys: no email to type, no password.
// - A session is a random token in an HttpOnly cookie, kept 30 days; only its
//   SHA-256 hash is stored. Invite tokens the same, for 7 days.
//
// WebAuthn itself is checked by @simplewebauthn/server.

import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransportFuture,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { hashToken } from "./tokens.ts";

export const SESSION_COOKIE = "d1m_session";
export const CHALLENGE_COOKIE = "d1m_auth";
const SESSION_TTL = 30 * 24 * 60 * 60_000;
const INVITE_TTL = 7 * 24 * 60 * 60_000;
const CHALLENGE_TTL = 5 * 60_000;

export type AuthMode = "access" | "passkeys" | "misconfigured";

// Access when both its settings are there; passkeys when neither is.
export function authMode(env: { ACCESS_TEAM_DOMAIN?: string; ACCESS_AUD?: string }): AuthMode {
  const a = Boolean(env.ACCESS_TEAM_DOMAIN?.trim());
  const b = Boolean(env.ACCESS_AUD?.trim());
  return a && b ? "access" : !a && !b ? "passkeys" : "misconfigured";
}

const random = (prefix: string) => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return prefix + btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

// ------------------------------------------------------------ cookies

export function readCookie(request: Request, name: string): string | null {
  const m = request.headers.get("Cookie")?.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? decodeURIComponent(m[1]!) : null;
}

export function cookie(name: string, value: string, maxAgeMs: number): string {
  return `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${Math.floor(maxAgeMs / 1000)}; HttpOnly; Secure; SameSite=Lax`;
}

export const clearCookie = (name: string) => `${name}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;

// ------------------------------------------------------------ sessions

export async function createSession(store: D1Database, email: string, now = Date.now()): Promise<string> {
  const token = random("d1m_s_");
  await store
    .prepare("INSERT INTO sessions (hash, email, created_at, expires_at, last_seen_at) VALUES (?1, ?2, ?3, ?4, ?3)")
    .bind(await hashToken(token), email, now, now + SESSION_TTL)
    .run();
  return token;
}

export async function sessionEmail(store: D1Database, token: string | null, now = Date.now()): Promise<string | null> {
  if (!token || token.length > 100) return null;
  const hash = await hashToken(token);
  const row = await store.prepare("SELECT email, expires_at, last_seen_at FROM sessions WHERE hash = ?1").bind(hash).first<{ email: string; expires_at: number; last_seen_at: number | null }>();
  if (!row || row.expires_at < now) return null;
  if (!row.last_seen_at || now - row.last_seen_at > 10 * 60_000) {
    await store.prepare("UPDATE sessions SET last_seen_at = ?2 WHERE hash = ?1").bind(hash, now).run();
  }
  return row.email;
}

export async function endSession(store: D1Database, token: string | null): Promise<void> {
  if (token) await store.prepare("DELETE FROM sessions WHERE hash = ?1").bind(await hashToken(token)).run();
}

export async function endAllSessions(store: D1Database, email: string): Promise<void> {
  await store.prepare("DELETE FROM sessions WHERE email = ?1").bind(email).run();
}

// ------------------------------------------------------------ invites

export async function createInvite(store: D1Database, email: string, by: string, now = Date.now()): Promise<string> {
  const token = random("d1m_i_");
  // One live link per person: a new one replaces the old.
  await store.prepare("DELETE FROM invites WHERE email = ?1 AND used_at IS NULL").bind(email).run();
  await store
    .prepare("INSERT INTO invites (hash, email, created_by, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5)")
    .bind(await hashToken(token), email, by, now, now + INVITE_TTL)
    .run();
  return token;
}

export async function readInvite(store: D1Database, token: string, now = Date.now()): Promise<{ email: string } | null> {
  if (!token || token.length > 100) return null;
  const row = await store
    .prepare("SELECT email, expires_at, used_at FROM invites WHERE hash = ?1")
    .bind(await hashToken(token))
    .first<{ email: string; expires_at: number; used_at: number | null }>();
  return row && !row.used_at && row.expires_at > now ? { email: row.email } : null;
}

export async function useInvite(store: D1Database, token: string, now = Date.now()): Promise<boolean> {
  const done = await store.prepare("UPDATE invites SET used_at = ?2 WHERE hash = ?1 AND used_at IS NULL AND expires_at > ?2").bind(await hashToken(token), now).run();
  return (done.meta.changes ?? 0) > 0;
}

// ------------------------------------------------------------ first admin

// Who may create the first passkey on a deploy that has none: with
// ADMIN_EMAILS, only those; else an admin already listed; else anyone (who
// then becomes the admin). Null when the deploy already has passkeys.
export async function firstRun(store: D1Database, adminEmails: string[]): Promise<{ allowed: (email: string) => boolean; hint: string } | null> {
  const any = await store.prepare("SELECT 1 FROM passkeys LIMIT 1").first();
  if (any) return null;
  if (adminEmails.length) return { allowed: (e) => adminEmails.includes(e), hint: "one of the emails in ADMIN_EMAILS" };
  const { results } = await store.prepare("SELECT email FROM people WHERE role = 'admin'").all<{ email: string }>();
  const admins = results.map((r) => r.email);
  if (admins.length) return { allowed: (e) => admins.includes(e), hint: "an admin's email" };
  return { allowed: () => true, hint: "your email" };
}

// ------------------------------------------------------------ passkeys

export interface Passkey {
  id: string;
  email: string;
  publicKey: string;
  counter: number;
  transports: AuthenticatorTransportFuture[];
  name: string;
  createdAt: number;
  lastUsedAt: number | null;
}

type PasskeyRow = { id: string; email: string; public_key: string; counter: number; transports: string | null; name: string; created_at: number; last_used_at: number | null };
const toPasskey = (r: PasskeyRow): Passkey => ({
  id: r.id,
  email: r.email,
  publicKey: r.public_key,
  counter: r.counter,
  transports: r.transports ? (JSON.parse(r.transports) as AuthenticatorTransportFuture[]) : [],
  name: r.name,
  createdAt: r.created_at,
  lastUsedAt: r.last_used_at,
});

export async function listPasskeys(store: D1Database, email: string): Promise<Passkey[]> {
  const { results } = await store.prepare("SELECT * FROM passkeys WHERE email = ?1 ORDER BY created_at").bind(email).all<PasskeyRow>();
  return results.map(toPasskey);
}

export async function findPasskey(store: D1Database, id: string): Promise<Passkey | null> {
  const row = await store.prepare("SELECT * FROM passkeys WHERE id = ?1").bind(id).first<PasskeyRow>();
  return row ? toPasskey(row) : null;
}

// Keeps at least one, so nobody locks themselves out from here.
export async function removePasskey(store: D1Database, email: string, id: string): Promise<string | null> {
  const mine = await listPasskeys(store, email);
  if (!mine.some((p) => p.id === id)) return "That passkey isn't yours.";
  if (mine.length === 1) return "That's your only passkey: add another before removing it.";
  await store.prepare("DELETE FROM passkeys WHERE id = ?1 AND email = ?2").bind(id, email).run();
  return null;
}

// A name to tell passkeys apart, from the browser that made it.
export function deviceName(userAgent: string | null): string {
  const ua = userAgent ?? "";
  const os = /iPhone|iPad/.test(ua) ? "iPhone or iPad" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  return [browser, os].filter(Boolean).join(" on ") || "A device";
}

// ------------------------------------------------------------ ceremonies

async function saveChallenge(store: D1Database, challenge: string, kind: string, email: string | null, now: number): Promise<string> {
  const id = crypto.randomUUID();
  await store.prepare("DELETE FROM auth_challenges WHERE expires_at < ?1").bind(now).run();
  await store.prepare("INSERT INTO auth_challenges (id, challenge, kind, email, expires_at) VALUES (?1, ?2, ?3, ?4, ?5)").bind(id, challenge, kind, email, now + CHALLENGE_TTL).run();
  return id;
}

// Used once: read and deleted together.
async function takeChallenge(store: D1Database, id: string | null, kind: string, now: number): Promise<{ challenge: string; email: string | null } | null> {
  if (!id) return null;
  const row = await store.prepare("DELETE FROM auth_challenges WHERE id = ?1 RETURNING challenge, kind, email, expires_at").bind(id).first<{ challenge: string; kind: string; email: string | null; expires_at: number }>();
  return row && row.kind === kind && row.expires_at > now ? { challenge: row.challenge, email: row.email } : null;
}

const userId = async (email: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email))).slice(0, 32);

export async function registrationOptions(store: D1Database, origin: string, email: string, appName: string, now = Date.now()) {
  const existing = await listPasskeys(store, email);
  const options = await generateRegistrationOptions({
    rpName: appName,
    rpID: new URL(origin).hostname,
    userName: email,
    userDisplayName: email,
    userID: await userId(email),
    attestationType: "none",
    excludeCredentials: existing.map((p) => ({ id: p.id, transports: p.transports })),
    authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
  });
  return { options, challengeId: await saveChallenge(store, options.challenge, "register", email, now) };
}

export async function finishRegistration(
  store: D1Database,
  origin: string,
  challengeId: string | null,
  response: RegistrationResponseJSON,
  name: string,
  now = Date.now(),
): Promise<{ email: string } | { problem: string }> {
  const ask = await takeChallenge(store, challengeId, "register", now);
  if (!ask?.email) return { problem: "That took too long. Try again." };
  let result;
  try {
    result = await verifyRegistrationResponse({ response, expectedChallenge: ask.challenge, expectedOrigin: origin, expectedRPID: new URL(origin).hostname, requireUserVerification: false });
  } catch (error) {
    return { problem: `The passkey couldn't be checked: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (!result.verified || !result.registrationInfo) return { problem: "The passkey couldn't be checked. Try again." };
  const c = result.registrationInfo.credential;
  await store
    .prepare("INSERT INTO passkeys (id, email, public_key, counter, transports, name, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)")
    .bind(c.id, ask.email, b64url(c.publicKey), c.counter, JSON.stringify(c.transports ?? []), name.slice(0, 60), now)
    .run();
  return { email: ask.email };
}

export async function signinOptions(store: D1Database, origin: string, now = Date.now()) {
  const options = await generateAuthenticationOptions({ rpID: new URL(origin).hostname, userVerification: "preferred", allowCredentials: [] });
  return { options, challengeId: await saveChallenge(store, options.challenge, "signin", null, now) };
}

export async function finishSignin(
  store: D1Database,
  origin: string,
  challengeId: string | null,
  response: AuthenticationResponseJSON,
  now = Date.now(),
): Promise<{ email: string } | { problem: string }> {
  const ask = await takeChallenge(store, challengeId, "signin", now);
  if (!ask) return { problem: "That took too long. Try again." };
  const passkey = await findPasskey(store, response.id);
  if (!passkey) return { problem: "This passkey isn't registered here. If it was removed, ask an admin for a new sign-in link." };
  let result;
  try {
    result = await verifyAuthenticationResponse({
      response,
      expectedChallenge: ask.challenge,
      expectedOrigin: origin,
      expectedRPID: new URL(origin).hostname,
      credential: { id: passkey.id, publicKey: fromB64url(passkey.publicKey), counter: passkey.counter, transports: passkey.transports },
      requireUserVerification: false,
    });
  } catch (error) {
    return { problem: `The passkey couldn't be checked: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (!result.verified) return { problem: "The passkey couldn't be checked. Try again." };
  await store.prepare("UPDATE passkeys SET counter = ?2, last_used_at = ?3 WHERE id = ?1").bind(passkey.id, result.authenticationInfo.newCounter, now).run();
  return { email: passkey.email };
}
