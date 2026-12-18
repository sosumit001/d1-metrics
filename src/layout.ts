// A dashboard's layout as edited in the browser, kept on top of its file:
// the order of its cards, which are hidden, and which show as a number. The
// file stays the starting point; "Reset to file" drops the edits.
//
// Every block has a key: pages "p:<slug>", headings "h:<n>", text "t:<n>", file cards "metric:<id>" or
// "number:<id>", saved metrics "saved:<id>" (plus "#2"… if one repeats).

export type Display = "chart" | "number";

export interface Layout {
  order: string[]; // every key, in the edited order; empty: the file's order
  hidden: string[];
  display: Record<string, Display>;
  pages: { slug: string; title: string }[]; // pages added in the browser
}

export const NO_EDITS: Layout = { order: [], hidden: [], display: {}, pages: [] };

export function parseLayout(json: string | null | undefined): Layout {
  try {
    const raw = JSON.parse(json ?? "") as Partial<Layout>;
    return {
      order: Array.isArray(raw.order) ? raw.order.filter((k) => typeof k === "string") : [],
      hidden: Array.isArray(raw.hidden) ? raw.hidden.filter((k) => typeof k === "string") : [],
      display: Object.fromEntries(
        Object.entries(raw.display ?? {}).filter(([, v]) => v === "chart" || v === "number"),
      ) as Record<string, Display>,
      pages: Array.isArray(raw.pages)
        ? raw.pages.filter((p) => p && typeof p.slug === "string" && typeof p.title === "string").map((p) => ({ slug: p.slug, title: p.title }))
        : [],
    };
  } catch {
    return NO_EDITS;
  }
}

export function isEdited(layout: Layout): boolean {
  return layout.order.length > 0 || layout.hidden.length > 0 || Object.keys(layout.display).length > 0 || layout.pages.length > 0;
}

// The blocks in the edited order. Blocks the edits don't know (added to the
// file or saved since) keep their place after their neighbour from the file.
export function arrange<T extends { key: string }>(blocks: T[], layout: Layout): T[] {
  const byKey = new Map(blocks.map((b) => [b.key, b]));
  const out = layout.order.filter((k) => byKey.has(k)).map((k) => byKey.get(k)!);
  const placed = new Set(out.map((b) => b.key));
  blocks.forEach((block, i) => {
    if (placed.has(block.key)) return;
    // After the nearest earlier block (in the file's order) that's placed.
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const k = out.findIndex((b) => b.key === blocks[j]!.key);
      if (k >= 0) {
        at = k + 1;
        break;
      }
    }
    out.splice(at, 0, block);
    placed.add(block.key);
  });
  return out;
}

export type Edit =
  | { action: "up" | "down"; key: string }
  | { action: "hide" | "show"; key: string }
  | { action: "chart" | "number"; key: string }
  | { action: "to"; key: string; page: string } // to the end of another page
  | { action: "addpage"; title: string } // a new, empty page at the end
  | { action: "renamepage"; page: string; title: string } // added pages only
  | { action: "removepage"; page: string } // added pages only; its cards join the page before
  | { action: "reset" };

export function pageSlug(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "page";
}

export function cleanTitle(title: string): string {
  return title.replace(/\s+/g, " ").trim().slice(0, 40);
}

// One change, given the keys in their current order. A move goes past the
// next visible card, or past the next section heading into that section;
// text and hidden cards on the way are passed over.
export function edit(layout: Layout, current: string[], change: Edit): Layout {
  if (change.action === "reset") return NO_EDITS;
  if (change.action === "addpage") {
    const title = cleanTitle(change.title);
    if (!title) return layout;
    // A slug no page uses yet, from the file or added here.
    const taken = new Set(current.filter((k) => k.startsWith("p:")).map((k) => k.slice(2)));
    let slug = pageSlug(title);
    for (let n = 2; taken.has(slug); n++) slug = `${pageSlug(title)}-${n}`;
    return { ...layout, pages: [...layout.pages, { slug, title }], order: [...current, `p:${slug}`] };
  }
  if (change.action === "renamepage") {
    const title = cleanTitle(change.title);
    if (!title || !layout.pages.some((p) => p.slug === change.page)) return layout;
    return { ...layout, pages: layout.pages.map((p) => (p.slug === change.page ? { ...p, title } : p)) };
  }
  if (change.action === "removepage") {
    if (!layout.pages.some((p) => p.slug === change.page)) return layout;
    return {
      ...layout,
      pages: layout.pages.filter((p) => p.slug !== change.page),
      order: current.filter((k) => k !== `p:${change.page}`),
    };
  }
  const { key } = change;
  if (!current.includes(key) || /^[hpt]:/.test(key)) return layout;
  if (change.action === "hide") return { ...layout, hidden: [...new Set([...layout.hidden, key])] };
  if (change.action === "show") return { ...layout, hidden: layout.hidden.filter((k) => k !== key) };
  if (change.action === "chart" || change.action === "number") {
    return { ...layout, display: { ...layout.display, [key]: change.action } };
  }
  const order = [...current];
  const from = order.indexOf(key);
  if (change.action === "to") {
    const page = `p:${change.page}`;
    if (!order.includes(page)) return layout;
    order.splice(from, 1);
    const start = order.indexOf(page);
    const next = order.findIndex((k, i) => i > start && k.startsWith("p:"));
    order.splice(next < 0 ? order.length : next, 0, key);
    return { ...layout, order };
  }
  const visible = (k: string) => !layout.hidden.includes(k) && !k.startsWith("t:");
  const step = change.action === "up" ? -1 : 1;
  // Find the next visible block that way; a heading on the way is passed too.
  let to = from + step;
  while (to >= 0 && to < order.length && !visible(order[to]!)) to += step;
  // A page's edge is a wall: moving to another page is its own action.
  if (to < 0 || to >= order.length || order[to]!.startsWith("p:")) return layout;
  // Swapping with a card, or landing just past a heading (into its section).
  order.splice(from, 1);
  order.splice(to, 0, key);
  return { ...layout, order };
}
