// The database's common refusals in plain words, for Explore and imports.
// Anything else is passed on as the database said it, minus SQLite's codes.

export function plainError(raw: string): string {
  const message = raw
    .replace(/^D1_ERROR:\s*/, "")
    .replace(/:\s*SQLITE_[A-Z_]+$/, "")
    .replace(/ at offset \d+$/, "")
    .trim();
  const table = message.match(/^no such table: (?:main\.)?(\S+)$/);
  if (table) return `this database has no ${table[1]} table.`;
  const column = message.match(/^no such column: (\S+)$/);
  if (column) return `this database has no ${column[1]} column where the query looks for it.`;
  const ambiguous = message.match(/^ambiguous column name: (\S+)$/);
  if (ambiguous) return `more than one table has a column named ${ambiguous[1]}: say which, like table.${ambiguous[1]}.`;
  return `the database said: ${message}.`;
}

export function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
