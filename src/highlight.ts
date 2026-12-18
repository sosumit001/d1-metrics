// Setup snippets, coloured with the same classes as Explore's SQL. Each piece
// is escaped on its own; copying takes the plain text.
const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const span = (cls: string, text: string) => `<span class="${cls}">${escapeHtml(text)}</span>`;

export function highlightJson(code: string): string {
  let out = "";
  let at = 0;
  for (const m of code.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?|(-?\d+(?:\.\d+)?)|(true|false|null)|([{}[\],:])/g)) {
    out += escapeHtml(code.slice(at, m.index));
    if (m[1]) out += m[2] ? span("t-key", m[1]) + span("t-op", m[2]) : span("t-str", m[1]);
    else if (m[3]) out += span("t-num", m[3]);
    else if (m[4]) out += span("t-kw", m[4]);
    else out += span("t-op", m[5]!);
    at = m.index! + m[0].length;
  }
  return out + escapeHtml(code.slice(at));
}

export function highlightShell(code: string): string {
  let first = true;
  return code
    .split(/("(?:[^"\\]|\\.)*"|\s+)/)
    .filter((piece) => piece !== "")
    .map((piece) => {
      if (/^\s+$/.test(piece)) return piece;
      if (first) {
        first = false;
        return span("t-fn", piece);
      }
      if (piece.startsWith('"')) return span("t-str", piece);
      if (/^--?[a-z]/i.test(piece)) return span("t-kw", piece);
      if (/^https?:\/\//.test(piece)) return span("t-id", piece);
      return escapeHtml(piece);
    })
    .join("");
}
