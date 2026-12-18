// Checks that only a correctly signed Access token for this app gets in.
// Run with `npm test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import { accessConfig, verifiedEmail } from "../src/access.ts";

const config = { teamDomain: "https://team.cloudflareaccess.com", aud: "app-aud" };
const { publicKey, privateKey } = await generateKeyPair("RS256");
const other = await generateKeyPair("RS256");
const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" }] });

async function token(claims: Record<string, unknown> = {}, options: { key?: CryptoKey; expires?: string } = {}) {
  return new SignJWT({ email: "you@example.com", ...claims })
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setIssuer((claims.iss as string) ?? config.teamDomain)
    .setAudience((claims.aud as string) ?? config.aud)
    .setIssuedAt()
    .setExpirationTime(options.expires ?? "5m")
    .sign(options.key ?? privateKey);
}

function request(headers: Record<string, string>) {
  return new Request("https://d1-metrics.example.workers.dev/", { headers });
}

const check = (headers: Record<string, string>) => verifiedEmail(request(headers), config, keys);

test("a valid token gives the signed-in email", async () => {
  assert.equal(await check({ "Cf-Access-Jwt-Assertion": await token() }), "you@example.com");
});

test("no token: nobody", async () => {
  assert.equal(await check({}), null);
});

test("an email header without a token is ignored", async () => {
  assert.equal(await check({ "Cf-Access-Authenticated-User-Email": "attacker@example.com" }), null);
});

test("a token for another Access app is rejected", async () => {
  assert.equal(await check({ "Cf-Access-Jwt-Assertion": await token({ aud: "other-app" }) }), null);
});

test("a token from another team is rejected", async () => {
  assert.equal(await check({ "Cf-Access-Jwt-Assertion": await token({ iss: "https://evil.cloudflareaccess.com" }) }), null);
});

test("a token signed with someone else's key is rejected", async () => {
  assert.equal(await check({ "Cf-Access-Jwt-Assertion": await token({}, { key: other.privateKey }) }), null);
});

test("an expired token is rejected", async () => {
  assert.equal(await check({ "Cf-Access-Jwt-Assertion": await token({}, { expires: "-1m" }) }), null);
});

test("a tampered token is rejected", async () => {
  const [header, , signature] = (await token()).split(".");
  const payload = Buffer.from(JSON.stringify({ email: "attacker@example.com", aud: config.aud, iss: config.teamDomain, exp: 9999999999 })).toString("base64url");
  assert.equal(await check({ "Cf-Access-Jwt-Assertion": `${header}.${payload}.${signature}` }), null);
});

test("an unsigned token is rejected", async () => {
  const header = Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ email: "attacker@example.com", aud: config.aud, iss: config.teamDomain })).toString("base64url");
  assert.equal(await check({ "Cf-Access-Jwt-Assertion": `${header}.${payload}.` }), null);
});

test("missing or odd settings are reported, not guessed", () => {
  assert.equal(accessConfig({}), null);
  assert.equal(accessConfig({ ACCESS_TEAM_DOMAIN: "https://team.cloudflareaccess.com" }), null);
  assert.equal(accessConfig({ ACCESS_TEAM_DOMAIN: "http://team.cloudflareaccess.com", ACCESS_AUD: "x" }), null);
  assert.deepEqual(accessConfig({ ACCESS_TEAM_DOMAIN: "https://team.cloudflareaccess.com/", ACCESS_AUD: " x " }), {
    teamDomain: "https://team.cloudflareaccess.com",
    aud: "x",
  });
});
