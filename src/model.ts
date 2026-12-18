// The data model: how your tables connect. Links come from three places:
// foreign keys declared in your schema (REFERENCES), guesses from column names
// (lead.company_id → company.id), and links added by hand. Guesses wait to be
// confirmed or rejected on the Data model page. The visual builder joins along
// these links, so nobody has to write a JOIN.
//
// Pure: the schema and the parser come in as arguments, so it's easy to test.

export interface Column {
  name: string;
  type: string;
  pk: boolean;
}

export interface Table {
  name: string;
  columns: Column[];
  sql: string | null; // its CREATE TABLE, for declared foreign keys
}

export interface End {
  table: string;
  column: string;
}

export interface Link {
  from: End; // the column holding the reference (many side)
  to: End; // the column it points at (one side), usually a primary key
}

export type LinkSource = "declared" | "confirmed" | "added" | "suggested";

export interface ModelLink extends Link {
  source: LinkSource;
}

// What people changed on the Data model page.
export interface ModelEdits {
  confirmed: string[]; // keys of guesses accepted
  rejected: string[]; // keys of guesses (or declared links) set aside
  added: Link[];
}

export const NO_MODEL_EDITS: ModelEdits = { confirmed: [], rejected: [], added: [] };

export function linkKey(l: Link): string {
  return `${l.from.table}.${l.from.column}->${l.to.table}.${l.to.column}`;
}

type Parse = (sql: string) => unknown[];

// A table's primary key column, for references that don't name one.
function primaryKey(t: Table | undefined): string | null {
  if (!t) return null;
  const pks = t.columns.filter((c) => c.pk);
  if (pks.length === 1) return pks[0]!.name;
  return t.columns.some((c) => c.name === "id") ? "id" : null;
}

const ident = (part: unknown): string | null => {
  if (part && typeof part === "object" && "Identifier" in part) return String((part as { Identifier: { value: string } }).Identifier.value);
  if (part && typeof part === "object" && "value" in part) return String((part as { value: string }).value);
  return null;
};
const lastName = (parts: unknown): string | null => (Array.isArray(parts) && parts.length ? ident(parts[parts.length - 1]) : null);

// Foreign keys written in the tables' own definitions, inline or as constraints.
export function declaredLinks(tables: Table[], parse: Parse): Link[] {
  const byName = new Map(tables.map((t) => [t.name.toLowerCase(), t]));
  const links: Link[] = [];
  const add = (table: string, column: string | null, foreign: string | null, referred: string | null) => {
    if (!column || !foreign) return;
    const target = byName.get(foreign.toLowerCase());
    const to = referred ?? primaryKey(target);
    if (!target || !to) return;
    links.push({ from: { table, column }, to: { table: target.name, column: to } });
  };
  for (const t of tables) {
    if (!t.sql) continue;
    let statement: Record<string, unknown> | undefined;
    try {
      statement = (parse(t.sql)[0] as { CreateTable?: Record<string, unknown> } | undefined)?.CreateTable;
    } catch {
      continue; // a definition the parser can't read just has no declared links
    }
    if (!statement) continue;
    for (const column of (statement.columns as { name: { value: string }; options?: { option: unknown }[] }[]) ?? []) {
      for (const o of column.options ?? []) {
        const fk = (o.option as { ForeignKey?: { foreign_table: unknown; referred_columns: unknown[] } })?.ForeignKey;
        if (fk) add(t.name, column.name.value, lastName(fk.foreign_table), fk.referred_columns.length === 1 ? ident(fk.referred_columns[0]) : null);
      }
    }
    for (const c of (statement.constraints as { ForeignKey?: { columns: unknown[]; foreign_table: unknown; referred_columns: unknown[] } }[]) ?? []) {
      const fk = c.ForeignKey;
      // Single-column keys only: the builder joins on one column.
      if (fk && fk.columns.length === 1) {
        add(t.name, ident(fk.columns[0]), lastName(fk.foreign_table), fk.referred_columns.length === 1 ? ident(fk.referred_columns[0]) : null);
      }
    }
  }
  return dedupe(links);
}

// Guesses from names: a column ending in _id points at the table it names
// (company_id → company, owner_member_id → member, category_id → categories).
export function guessedLinks(tables: Table[], known: Link[]): Link[] {
  const byName = new Map(tables.map((t) => [t.name.toLowerCase(), t]));
  const covered = new Set(known.map((l) => `${l.from.table}.${l.from.column}`));
  const out: Link[] = [];
  for (const t of tables) {
    for (const c of t.columns) {
      const m = c.name.match(/^(.+)_id$/i);
      if (!m || covered.has(`${t.name}.${c.name}`)) continue;
      const words = m[1]!.toLowerCase().split("_");
      // Longest name first: owner_member, then member.
      for (let i = 0; i < words.length; i++) {
        const base = words.slice(i).join("_");
        const target = [base, `${base}s`, `${base}es`, base.endsWith("y") ? `${base.slice(0, -1)}ies` : ""]
          .filter(Boolean)
          .map((n) => byName.get(n))
          .find((x) => x !== undefined);
        const to = primaryKey(target);
        // A table pointing at itself only when the name says so (parent_post_id),
        // not through its own name: account.account_id is usually someone else's id.
        const selfByName = target?.name === t.name && i === 0;
        if (target && to && !selfByName && !(target.name === t.name && to === c.name)) {
          out.push({ from: { table: t.name, column: c.name }, to: { table: target.name, column: to } });
          break;
        }
      }
    }
  }
  return dedupe(out);
}

// Everything together, with where each link came from. Rejected links are
// listed apart, so they can be brought back.
export function buildModel(tables: Table[], parse: Parse, edits: ModelEdits): { links: ModelLink[]; rejected: Link[] } {
  const declared = declaredLinks(tables, parse);
  const guessed = guessedLinks(tables, [...declared, ...edits.added]);
  const exists = (l: Link) =>
    [l.from, l.to].every((e) => tables.some((t) => t.name === e.table && t.columns.some((c) => c.name === e.column)));
  const rejected = new Set(edits.rejected);
  const links: ModelLink[] = [
    ...declared.map((l) => ({ ...l, source: "declared" as const })),
    ...edits.added.filter(exists).map((l) => ({ ...l, source: "added" as const })),
    ...guessed.map((l) => ({ ...l, source: edits.confirmed.includes(linkKey(l)) ? ("confirmed" as const) : ("suggested" as const) })),
  ];
  const kept = dedupe(links).filter((l) => !rejected.has(linkKey(l)));
  const set = dedupe(links).filter((l) => rejected.has(linkKey(l))).map(({ from, to }) => ({ from, to }));
  return { links: kept.sort((a, b) => a.from.table.localeCompare(b.from.table) || a.from.column.localeCompare(b.from.column)), rejected: set };
}

export type ModelEdit =
  | { action: "confirm" | "reject" | "restore" | "remove"; key: string }
  | { action: "add"; link: Link };

export function editModel(edits: ModelEdits, change: ModelEdit): ModelEdits {
  if (change.action === "add") {
    const key = linkKey(change.link);
    if (edits.added.some((l) => linkKey(l) === key)) return edits;
    return { ...edits, added: [...edits.added, change.link], rejected: edits.rejected.filter((k) => k !== key) };
  }
  const { key } = change;
  if (change.action === "confirm") return { ...edits, confirmed: [...new Set([...edits.confirmed, key])], rejected: edits.rejected.filter((k) => k !== key) };
  if (change.action === "reject") return { ...edits, rejected: [...new Set([...edits.rejected, key])], confirmed: edits.confirmed.filter((k) => k !== key) };
  if (change.action === "restore") return { ...edits, rejected: edits.rejected.filter((k) => k !== key) };
  // remove: an added link goes; a confirmed guess goes back to suggested
  return { ...edits, added: edits.added.filter((l) => linkKey(l) !== key), confirmed: edits.confirmed.filter((k) => k !== key) };
}

export function parseModelEdits(json: string | null | undefined): ModelEdits {
  try {
    const raw = JSON.parse(json ?? "") as Partial<ModelEdits>;
    const strings = (x: unknown) => (Array.isArray(x) ? x.filter((k): k is string => typeof k === "string") : []);
    const isEnd = (e: unknown): e is End => !!e && typeof (e as End).table === "string" && typeof (e as End).column === "string";
    return {
      confirmed: strings(raw.confirmed),
      rejected: strings(raw.rejected),
      added: Array.isArray(raw.added) ? raw.added.filter((l) => l && isEnd(l.from) && isEnd(l.to)).map((l) => ({ from: l.from, to: l.to })) : [],
    };
  } catch {
    return NO_MODEL_EDITS;
  }
}

function dedupe<T extends Link>(links: T[]): T[] {
  const seen = new Set<string>();
  return links.filter((l) => {
    const k = linkKey(l);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
