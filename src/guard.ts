// The query guard: decides whether SQL typed on the explore page may run
// against your app's database, and wraps it so it can't return too much.
//
// A Worker bound to D1 can write as well as read, so this is the line between
// "look at data" and "change data". The SQL is parsed properly (by
// datafusion-sqlparser-rs, compiled to WebAssembly) rather than matched with
// text patterns, and anything that isn't one plain read is refused:
//
// 1. exactly one statement;
// 2. that statement is a query (SELECT, WITH … SELECT, UNION, VALUES);
// 3. nothing inside it inserts, updates, deletes or merges. SQLite allows
//    `WITH x AS (DELETE … RETURNING *) SELECT …`, which is a query on the
//    outside, so every node of the parsed tree is checked.
//
// What passes is wrapped as `SELECT * FROM (<query>) LIMIT 1001`, so even a
// query that slipped past the parser couldn't be more than one SELECT.

export const MAX_ROWS = 1000;
export const MAX_LENGTH = 10_000;

// Parses SQLite SQL into statements (the parser's JSON tree). Throws on
// anything it can't read.
export type Parse = (sql: string) => unknown[];

export type Checked = { ok: true; sql: string } | { ok: false; reason: string };

const WRITES = new Set(["Insert", "Update", "Delete", "Merge"]);

export function checkQuery(parse: Parse, input: string): Checked {
  const sql = input.trim().replace(/;\s*$/, "");
  if (!sql) return { ok: false, reason: "Type a query first." };
  if (sql.length > MAX_LENGTH) return { ok: false, reason: `Queries can be up to ${MAX_LENGTH.toLocaleString("en-US")} characters.` };

  let statements: unknown[];
  try {
    statements = parse(sql);
  } catch (error) {
    // The parser throws a plain { message } object inside a Worker, an Error elsewhere.
    const message = (error as { message?: unknown } | null)?.message;
    const detail = (typeof message === "string" ? message : String(error)).replace(/^sql parser error:\s*/i, "");
    return { ok: false, reason: `d1-metrics couldn't read this as SQLite: ${detail}` };
  }

  if (statements.length !== 1) return { ok: false, reason: "Run one statement at a time." };
  const kind = statementKind(statements[0]);
  if (kind !== "Query") return { ok: false, reason: `Only queries (SELECT) can run here, and this is ${article(kind)}.` };

  const write = findWrite(statements[0]);
  if (write) return { ok: false, reason: `This query contains ${article(write)}, which changes data, so it can't run here.` };

  return { ok: true, sql: `SELECT * FROM (\n${sql}\n) LIMIT ${MAX_ROWS + 1}` };
}

function statementKind(statement: unknown): string {
  if (statement && typeof statement === "object") return Object.keys(statement)[0] ?? "unknown";
  return String(statement);
}

// The first write found anywhere in the tree, as its node name. Node names are
// keys; table and column names are values, so a column called "delete" is fine.
function findWrite(node: unknown): string | null {
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findWrite(item);
      if (found) return found;
    }
  } else if (node && typeof node === "object") {
    for (const [key, value] of Object.entries(node)) {
      if (WRITES.has(key)) return key.toUpperCase();
      const found = findWrite(value);
      if (found) return found;
    }
  }
  return null;
}

function article(word: string): string {
  const name = word === "Query" ? "query" : word.replace(/([a-z])([A-Z])/g, "$1 $2").toUpperCase();
  return `${/^[AEIOU]/i.test(name) ? "an" : "a"} ${name}`;
}
