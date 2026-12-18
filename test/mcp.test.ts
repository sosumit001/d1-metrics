// The MCP server's protocol side, and tokens. Run with `npm test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { handleMcp, ToolProblem, type Tool } from "../src/mcp.ts";
import { hashToken, newToken, TOKEN_PREFIX } from "../src/tokens.ts";

const tools: Tool[] = [
  { name: "list_dashboards", title: "", description: "", inputSchema: { type: "object" }, run: async () => ({ dashboards: [] }) },
  { name: "run_query", title: "", description: "", inputSchema: { type: "object" }, editorsOnly: true, run: async (a) => ({ echoed: a.sql }) },
  { name: "broken", title: "", description: "", inputSchema: { type: "object" }, run: async () => { throw new ToolProblem("No metric called x."); } },
];
const post = (body: unknown) => new Request("https://m.example/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const call = async (role: "viewer" | "editor", body: unknown) => (await handleMcp(post(body), role, tools)).json() as Promise<any>;

test("initialize agrees a protocol version and says what it is", async () => {
  const r = await call("viewer", { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
  assert.equal(r.result.protocolVersion, "2025-03-26");
  assert.equal(r.result.serverInfo.name, "d1-metrics");
  assert.deepEqual(r.result.capabilities, { tools: { listChanged: false } });
  const newer = await call("viewer", { jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "2099-01-01" } });
  assert.equal(newer.result.protocolVersion, "2025-06-18");
});

test("viewers don't see tools that read the app's database", async () => {
  const viewer = await call("viewer", { jsonrpc: "2.0", id: 1, method: "tools/list" });
  assert.deepEqual(viewer.result.tools.map((t: any) => t.name), ["list_dashboards", "broken"]);
  assert.equal(viewer.result.tools[0].annotations.readOnlyHint, true);
  const editor = await call("editor", { jsonrpc: "2.0", id: 1, method: "tools/list" });
  assert.ok(editor.result.tools.some((t: any) => t.name === "run_query"));
  const refused = await call("viewer", { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "run_query", arguments: { sql: "SELECT 1" } } });
  assert.equal(refused.result.isError, true);
  assert.match(refused.result.content[0].text, /editors and admins/);
});

test("tool results come back as text and structured content; problems as tool errors", async () => {
  const ok = await call("editor", { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "run_query", arguments: { sql: "SELECT 1" } } });
  assert.deepEqual(ok.result.structuredContent, { echoed: "SELECT 1" });
  assert.deepEqual(JSON.parse(ok.result.content[0].text), { echoed: "SELECT 1" });
  const bad = await call("editor", { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "broken" } });
  assert.deepEqual(bad.result, { content: [{ type: "text", text: "No metric called x." }], isError: true });
  const none = await call("editor", { jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "nope" } });
  assert.match(none.result.content[0].text, /no tool called nope/);
});

test("notifications get 202, batches a list, unknown methods an error, GET no stream", async () => {
  assert.equal((await handleMcp(post({ jsonrpc: "2.0", method: "notifications/initialized" }), "viewer", tools)).status, 202);
  const batch = await call("viewer", [{ jsonrpc: "2.0", id: 1, method: "ping" }, { jsonrpc: "2.0", method: "notifications/initialized" }]);
  assert.deepEqual(batch, [{ jsonrpc: "2.0", id: 1, result: {} }]);
  const unknown = await call("viewer", { jsonrpc: "2.0", id: 9, method: "sampling/createMessage" });
  assert.equal(unknown.error.code, -32601);
  assert.equal((await handleMcp(new Request("https://m.example/mcp"), "viewer", tools)).status, 405);
  const notJson = await handleMcp(new Request("https://m.example/mcp", { method: "POST", body: "{" }), "viewer", tools);
  assert.equal(notJson.status, 400);
});

test("tokens are long, random, and kept only as a hash", async () => {
  const a = newToken();
  const b = newToken();
  assert.ok(a.startsWith(TOKEN_PREFIX) && a.length >= 46 && a !== b);
  assert.match(a, /^d1m_[A-Za-z0-9_-]+$/);
  assert.match(await hashToken(a), /^[0-9a-f]{64}$/);
  assert.equal(await hashToken(a), await hashToken(a));
  assert.notEqual(await hashToken(a), await hashToken(b));
});

test("setup snippets are coloured without changing their text", async () => {
  const { highlightJson, highlightShell } = await import("../src/highlight.ts");
  const plain = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const json = JSON.stringify({ mcpServers: { "d1-metrics": { url: "https://m.example/mcp", args: ["--header", "Authorization:${AUTH}"], n: 1 } } }, null, 2);
  assert.equal(plain(highlightJson(json)), json);
  assert.match(highlightJson(json), /<span class="t-key">&quot;url&quot;<\/span>/);
  const shell = 'claude mcp add --transport http d1-metrics https://m.example/mcp --header "Authorization: Bearer d1m_<x>&"';
  assert.equal(plain(highlightShell(shell)), shell);
  assert.doesNotMatch(highlightShell(shell), /<x>/);
});

test("changing tools say so, and share links are for admins only", async () => {
  const more: Tool[] = [
    ...tools,
    { name: "create_metric", title: "", description: "", inputSchema: { type: "object" }, editorsOnly: true, changes: "adds", run: async () => ({ created: true }) },
    { name: "delete_metric", title: "", description: "", inputSchema: { type: "object" }, editorsOnly: true, changes: "removes", run: async () => ({ deleted: true }) },
    { name: "create_share_link", title: "", description: "", inputSchema: { type: "object" }, adminsOnly: true, changes: "adds", run: async () => ({ url: "x" }) },
  ];
  const as = async (role: "viewer" | "editor" | "admin", body: unknown) => (await handleMcp(post(body), role, more)).json() as Promise<any>;
  const names = async (role: "viewer" | "editor" | "admin") => (await as(role, { jsonrpc: "2.0", id: 1, method: "tools/list" })).result.tools;
  assert.deepEqual((await names("viewer")).map((t: any) => t.name), ["list_dashboards", "broken"]);
  const editor = await names("editor");
  assert.ok(!editor.some((t: any) => t.name === "create_share_link"));
  assert.deepEqual(editor.find((t: any) => t.name === "create_metric").annotations, { readOnlyHint: false, destructiveHint: false, openWorldHint: false });
  assert.equal(editor.find((t: any) => t.name === "delete_metric").annotations.destructiveHint, true);
  assert.ok((await names("admin")).some((t: any) => t.name === "create_share_link"));
  const refused = await as("editor", { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "create_share_link", arguments: {} } });
  assert.equal(refused.result.isError, true);
  assert.match(refused.result.content[0].text, /admins only/);
});
