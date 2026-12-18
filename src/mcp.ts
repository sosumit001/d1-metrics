// The MCP server at /mcp: AI clients (Claude, Cursor, …) read your metrics
// with the same numbers as the dashboards, and editors' clients can also make
// metrics and dashboards. Streamable HTTP, stateless: every request is one
// JSON-RPC message, answered with JSON. Nothing ever writes to the app's
// database: changes only touch d1-metrics' own.
//
// The tools themselves are passed in (index.ts), so this file is the protocol
// only, and testable without a Worker.

import type { Role } from "./roles";

export const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
export const SERVER_INFO = { name: "d1-metrics", version: "0.41.0" };

export interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  editorsOnly?: boolean; // reads your app's database: editors and admins
  adminsOnly?: boolean; // share links: admins only
  // What it does to d1-metrics' own database. Absent: only reads. Clients ask
  // the person before running a tool that changes things.
  changes?: "adds" | "removes";
  run: (args: Record<string, unknown>) => Promise<unknown>;
}

export function allowedFor(role: Role, tool: Tool): boolean {
  if (tool.adminsOnly) return role === "admin";
  if (tool.editorsOnly) return role !== "viewer";
  return true;
}

// A problem the client should show the model, not a protocol failure.
export class ToolProblem extends Error {}

type Message = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

const reply = (id: Message["id"], result: unknown) => ({ jsonrpc: "2.0", id, result });
const failure = (id: Message["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

const INSTRUCTIONS =
  "d1-metrics counts things in an app's Cloudflare D1 database per day (sign-ups, leads, events…). " +
  "Start with list_dashboards to see the metrics. get_metric gives numbers per day from the stored counts, so it's cheap; " +
  "describe_tables, run_query and day_rows read the app's database itself (editors only), and D1 bills rows read, so keep queries narrow. " +
  "Editors can also build: describe_tables, then preview_metric to check a query counts what's meant, then create_metric. " +
  "create_dashboard makes an empty dashboard; list_templates and create_from_template make a whole one. " +
  "get_layout and edit_layout arrange a dashboard; set_chart_style changes how a chart is drawn. " +
  "Nothing here ever writes to the app's database. Days are UTC.";

export async function handleMcp(request: Request, role: Role, tools: Tool[]): Promise<Response> {
  if (request.method === "GET" || request.method === "DELETE") {
    // No server-sent stream and no sessions: every answer comes back on its POST.
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  }
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(failure(null, -32700, "That isn't JSON."), { status: 400 });
  }
  const batch = Array.isArray(body);
  const messages = (batch ? body : [body]) as Message[];
  const allowed = tools.filter((t) => allowedFor(role, t));
  const answers = [];
  for (const m of messages) {
    const answer = await answer1(m, allowed, tools);
    if (answer) answers.push(answer);
  }
  // Only notifications: nothing to say.
  if (!answers.length) return new Response(null, { status: 202 });
  return Response.json(batch ? answers : answers[0]);
}

async function answer1(m: Message, allowed: Tool[], all: Tool[]): Promise<unknown | null> {
  if (!m || typeof m !== "object" || typeof m.method !== "string") return failure(m?.id, -32600, "Not a JSON-RPC request.");
  const isNotification = m.id === undefined;
  if (isNotification) return null; // notifications/initialized and friends

  switch (m.method) {
    case "initialize": {
      const asked = String(m.params?.protocolVersion ?? "");
      return reply(m.id, {
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return reply(m.id, {});
    case "tools/list":
      return reply(m.id, {
        tools: allowed.map((t) => ({
          name: t.name,
          title: t.title,
          description: t.description,
          inputSchema: t.inputSchema,
          annotations: t.changes
            ? { readOnlyHint: false, destructiveHint: t.changes === "removes", openWorldHint: false }
            : { readOnlyHint: true, openWorldHint: false },
        })),
      });
    case "tools/call": {
      const name = String(m.params?.name ?? "");
      const args = (m.params?.arguments ?? {}) as Record<string, unknown>;
      const tool = allowed.find((t) => t.name === name);
      if (!tool) {
        const known = all.find((t) => t.name === name);
        return reply(
          m.id,
          problem(
            !known
              ? `There's no tool called ${name}.`
              : known.adminsOnly
                ? `${name} is for admins only.`
                : `${name} is for editors and admins. Ask an admin to make you an editor.`,
          ),
        );
      }
      try {
        const result = await tool.run(args);
        return reply(m.id, { content: [{ type: "text", text: JSON.stringify(result, null, 1) }], structuredContent: result });
      } catch (error) {
        if (error instanceof ToolProblem) return reply(m.id, problem(error.message));
        return reply(m.id, problem(`That failed: ${error instanceof Error ? error.message : String(error)}`));
      }
    }
    case "resources/list":
      return reply(m.id, { resources: [] });
    case "prompts/list":
      return reply(m.id, { prompts: [] });
    default:
      return failure(m.id, -32601, `d1-metrics doesn't do ${m.method}.`);
  }
}

const problem = (text: string) => ({ content: [{ type: "text", text }], isError: true });

// Small helpers for tools reading their arguments.
export function str(args: Record<string, unknown>, key: string, required = false): string | null {
  const v = args[key];
  if (v === undefined || v === null || v === "") {
    if (required) throw new ToolProblem(`Give ${key}.`);
    return null;
  }
  if (typeof v !== "string") throw new ToolProblem(`${key} should be text.`);
  return v;
}

export function int(args: Record<string, unknown>, key: string, fallback: number, min: number, max: number): number {
  const v = args[key];
  if (v === undefined || v === null) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new ToolProblem(`${key} should be a number.`);
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function oneOf<T extends string>(args: Record<string, unknown>, key: string, choices: readonly T[], fallback: T | null = null): T {
  const v = args[key];
  if (v === undefined || v === null || v === "") {
    if (fallback !== null) return fallback;
    throw new ToolProblem(`Give ${key}: one of ${choices.join(", ")}.`);
  }
  if (typeof v !== "string" || !(choices as readonly string[]).includes(v)) throw new ToolProblem(`${key} should be one of ${choices.join(", ")}.`);
  return v as T;
}
