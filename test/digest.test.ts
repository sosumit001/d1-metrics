// The weekly digest: the week's figures, when it's due, and the messages.
// Run with `npm test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { changeText, channelOf, isDue, localNow, okHook, parseDigest, toDiscord, toSlack, toWebhook, weekFigures, type Digest } from "../src/digest.ts";

const N = { style: "number" } as const;
const days = (values: number[]) => values.map((value, i) => ({ day: `2026-12-${String(i + 4).padStart(2, "0")}`, value }));

test("a week against the week before, today left out", () => {
  // 15 days: 7 before, 7 this week, then today (not over, so not counted).
  const rows = days([1, 1, 1, 1, 1, 1, 1, 2, 0, 9, 3, 0, 1, 5, 99]);
  const m = weekFigures("Leads", false, N, rows, rows.map(() => true));
  assert.equal(m.now, 20);
  assert.equal(m.before, 7);
  assert.deepEqual(m.busiest, { day: "2026-12-13", value: 9 });
  assert.equal(changeText(m), "up 186% from 7");
  assert.equal(changeText({ ...m, now: 3, before: 6 }), "down 50% from 6");
  assert.equal(changeText({ ...m, now: 4, before: 0 }), "up from 0");
  assert.equal(changeText({ ...m, now: 7, before: 7 }), "same as the week before");
  assert.equal(changeText({ ...m, now: 903, before: 902 }), "up slightly from 902");
  assert.equal(changeText({ ...m, now: 1, before: 220 }), "down 99% from 220");
  assert.equal(changeText({ ...m, now: 0, before: 220 }), "down 100% from 220");
});

test("a snapshot: the latest value against a week earlier, skipping days not taken", () => {
  const rows = days([0, 0, 0, 0, 3973, 0, 0, 3990, 0, 0, 0, 0, 0, 4100, 4200]);
  const recorded = [false, false, false, false, true, false, false, true, false, false, false, false, false, true, true];
  const m = weekFigures("MRR", true, { style: "currency", currency: "USD" }, rows, recorded);
  assert.equal(m.now, 4100);
  assert.equal(m.before, 3973);
  assert.equal(changeText(m), "up 3% from $3,973");
  const young = weekFigures("MRR", true, N, rows, recorded.map((r, i) => r && i >= 10));
  assert.equal(young.before, null);
  assert.equal(changeText(young), "no value a week ago");
});

test("due once, in the chosen hour of the chosen day, in its own time zone", () => {
  const s = parseDigest(JSON.stringify({ url: "https://hooks.slack.com/services/T/B/x", day: 1, hour: 9, tz: "Asia/Kolkata", origin: "https://m.example" }))!;
  // Monday 2026-12-21 09:07 in India is 03:37 UTC.
  const at = new Date("2026-12-21T03:37:00Z");
  assert.deepEqual(localNow(at, "Asia/Kolkata"), { date: "2026-12-21", day: 1, hour: 9 });
  assert.equal(isDue(s, at), true);
  assert.equal(isDue({ ...s, lastSent: "2026-12-21" }, at), false);
  assert.equal(isDue(s, new Date("2026-12-21T04:37:00Z")), false);
  assert.equal(isDue(s, new Date("2026-12-22T03:37:00Z")), false);
});

test("only https webhooks elsewhere; the channel from the address", () => {
  assert.ok(okHook("https://hooks.slack.com/services/T0/B0/abc"));
  for (const bad of ["http://hooks.slack.com/x", "https://localhost/x", "https://10.0.0.2/x", "https://user:pw@example.com/x", "javascript:alert(1)", "nope"]) assert.equal(okHook(bad), false, bad);
  assert.equal(channelOf("https://hooks.slack.com/services/T0/B0/abc"), "slack");
  assert.equal(channelOf("https://discord.com/api/webhooks/1/abc"), "discord");
  assert.equal(channelOf("https://example.com/hook"), "webhook");
  assert.equal(parseDigest(JSON.stringify({ url: "http://x.example" })), null);
  assert.equal(parseDigest(JSON.stringify({ url: "https://x.example", tz: "Mars/Base", hour: 99 }))!.tz, "UTC");
});

test("messages for Slack, Discord and a plain webhook", () => {
  const d: Digest = {
    name: "Acme <metrics>",
    from: "2026-12-11",
    to: "2026-12-17",
    dashboards: [{ title: "Growth & co", url: "https://m.example/", metrics: [weekFigures("Leads", false, N, days([1, 1, 1, 1, 1, 1, 1, 2, 0, 9, 3, 0, 1, 5, 0]), Array(15).fill(true))] }],
  };
  const slack = toSlack(d) as any;
  assert.equal(slack.text, "Acme <metrics>, week of Dec 11 to Dec 17");
  assert.match(slack.blocks[1].text.text, /<https:\/\/m\.example\/\|Growth &amp; co>/);
  assert.match(slack.blocks[1].text.text, /\*Leads\*  20  _↑ up 186% from 7; busiest Dec 13 \(9\)_/);
  const discord = toDiscord(d) as any;
  assert.equal(discord.embeds[0].fields[0].value, "**20**  ↑ up 186% from 7; busiest Dec 13 (9)");
  const hook = toWebhook({ ...d, test: true }) as any;
  assert.equal(hook.title, "Test: Acme <metrics>, week of Dec 11 to Dec 17");
  assert.deepEqual(hook.dashboards[0].metrics[0], { name: "Leads", value: 20, previous: 7, change: "up 186% from 7", busiest_day: { day: "2026-12-13", value: 9 } });
});
