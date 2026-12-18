// Your name and accent: adjusted to read on both themes, and kept out of the
// charts when it would clash. Run with `npm test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { applyTheme, contrast, DEFAULT_ACCENT, deltaE, oklch, parseHex, pickBrand, resolveTheme } from "../src/theme.ts";

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

test("hex colours, short and long", () => {
  assert.equal(parseHex("#2F6FDE"), "#2f6fde");
  assert.equal(parseHex("abc"), "#aabbcc");
  for (const bad of ["", "#12345", "red", "#gggggg", "#2f6fde; color: red"]) assert.equal(parseHex(bad), null, bad);
});

test("the default changes nothing", () => {
  const t = resolveTheme({});
  assert.equal(t.css, "");
  assert.equal(t.accent, DEFAULT_ACCENT);
  assert.equal(applyTheme("<title>Growth | d1-metrics</title>", t, escape), "<title>Growth | d1-metrics</title>");
});

test("any accent reads at 3:1 on both themes", () => {
  for (const hex of ["#2f6fde", "#f5d90a", "#ffffff", "#000000", "#7a00ff", "#00ff88", "#e11d48"]) {
    const t = resolveTheme({ accent: hex });
    assert.ok(contrast(t.light.accent, "#fefefe") >= 3, `${hex} light ${t.light.accent}`);
    assert.ok(contrast(t.dark.accent, "#2e2f32") >= 3, `${hex} dark ${t.dark.accent}`);
  }
});

test("the accent leads the charts, with the rest rearranged around it", () => {
  const apart = (x: string, y: string) => Math.min(deltaE(x, y, "protan"), deltaE(x, y, "deutan"));
  for (const hex of ["#2f6fde", "#e11d48", "#f5d90a", "#00ff88", "#14a0a8", "#9a5fb5", "#16a34a", "#f59e0b"]) {
    const t = resolveTheme({ accent: hex });
    assert.ok(t.charts, hex);
    for (const mode of ["light", "dark"] as const) {
      const s = t[mode].series;
      assert.equal(s[0], t[mode].accent, hex);
      assert.equal(new Set(s).size, 5, hex);
      for (let i = 1; i < 5; i++) {
        assert.ok(apart(s[i - 1]!, s[i]!) >= 8, `${hex} ${mode} ${s[i - 1]} ${s[i]} colour-blind`);
        assert.ok(deltaE(s[i - 1]!, s[i]!) >= 15, `${hex} ${mode} ${s[i - 1]} ${s[i]}`);
      }
      for (const c of s) assert.ok(oklch(c)[1] >= 0.1, `${hex} ${c}`);
    }
  }
  assert.deepEqual(resolveTheme({ accent: "#2f6fde" }).light.series, ["#2f6fde", "#d9651c", "#0f939c", "#6b3f80", "#6f8f47"]);
});

test("a grey accent leaves the charts alone", () => {
  for (const hex of ["#777777", "#000000", "#ffffff"]) {
    const t = resolveTheme({ accent: hex });
    assert.equal(t.charts, false, hex);
    assert.deepEqual(t.dark.series, ["#e2702a", "#1ea8af", "#946aad", "#86ad4f", "#d0679c"]);
    assert.match(t.notes.join(" "), /grey/);
  }
});

test("Setup beats config beats the defaults", () => {
  assert.deepEqual(pickBrand(null, {}), { name: "d1-metrics", accent: DEFAULT_ACCENT, from: "default" });
  assert.deepEqual(pickBrand(null, { BRAND_NAME: " Acme  metrics ", BRAND_ACCENT: "#2f6fde" }), { name: "Acme metrics", accent: "#2f6fde", from: "config" });
  assert.deepEqual(pickBrand('{"accent":"#e11d48"}', { BRAND_NAME: "Acme" }), { name: "Acme", accent: "#e11d48", from: "setup" });
  assert.deepEqual(pickBrand("not json", { BRAND_ACCENT: "nope" }), { name: "d1-metrics", accent: DEFAULT_ACCENT, from: "default" });
});

test("the name and colours go into the page, escaped", () => {
  const page = `<title>Growth | d1-metrics</title><style></style>\n<!--brand-->\n<a class="brand"><span class="brand-name">d1-metrics</span></a><span class="brand-name">d1-metrics</span><link href="x%23e2702a">`;
  const out = applyTheme(page, resolveTheme({ name: "<Acme>", accent: "#2f6fde" }), escape);
  assert.match(out, /<title>Growth \| &lt;Acme><\/title>/);
  assert.equal(out.match(/brand-name">&lt;Acme>/g)?.length, 2);
  assert.match(out, /<style>:root \{ --accent: #/);
  assert.doesNotMatch(out, /%23e2702a/);
});
