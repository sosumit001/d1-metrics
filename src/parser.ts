// Loads the SQL parser (datafusion-sqlparser-rs compiled to WebAssembly)
// inside the Worker. The package's own loader fetches its .wasm by URL, which
// a Worker can't do, so the module is imported directly (Wrangler bundles
// .wasm imports) and handed to the parser's setup.

import setUp from "../node_modules/@guanmingchiu/sqlparser-ts/wasm/sqlparser_rs_wasm.js";
import { parse_sql } from "../node_modules/@guanmingchiu/sqlparser-ts/wasm/sqlparser_rs_wasm.js";
// @ts-expect-error The package types this file as its raw exports; Wrangler gives a WebAssembly.Module.
import parserModule from "../node_modules/@guanmingchiu/sqlparser-ts/wasm/sqlparser_rs_wasm_bg.wasm";
import type { Parse } from "./guard";

let ready: Promise<unknown> | null = null;

// Set up once per Worker instance, the first time a query is checked.
export async function sqliteParser(): Promise<Parse> {
  ready ??= setUp({ module_or_path: parserModule });
  await ready;
  return (sql) => parse_sql("sqlite", sql) as unknown[];
}
