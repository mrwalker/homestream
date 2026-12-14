import { test } from "node:test";
import assert from "node:assert/strict";
import { handleDataApi } from "../app/worker/data-api.js";
import { memoryKV } from "./helpers.js";

const ALBUM = "https://photos.icloud.com/shared/album/B0aaaaaaaaaaaa";
const put = (env, kind, body) => handleDataApi(new Request(`https://hub.example.com/api/data/${kind}`, {
  method: "PUT", headers: { Authorization: "Bearer t" }, body: JSON.stringify(body),
}), env);

test("trip album links are validated on publish and kept from pages", async () => {
  const env = { HUB_DATA: memoryKV(), PUBLISH_TOKEN: "t" };
  const bad = await put(env, "family", { trips: [{ id: "a", name: "A", startDate: "2027-01-01", endDate: "2027-01-02", album: "https://example.com/x" }] });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).errors[0], /^family\.trips\[0\]\.album: expected an iCloud shared album link/);

  const ok = await put(env, "family", { trips: [{ id: "a", name: "A", startDate: "2027-01-01", endDate: "2027-01-02", album: ALBUM }] });
  assert.equal(ok.status, 200);
  const script = await (await handleDataApi(new Request("https://hub.example.com/api/data.js"), env)).text();
  assert.ok(!script.includes("icloud"), "the page script has no album link");
  assert.match(script, /"hasAlbum":true/);
  const api = await (await handleDataApi(new Request("https://hub.example.com/api/data/family"), env)).json();
  assert.equal(api.data.trips[0].album, undefined);
  assert.ok((await env.HUB_DATA.get("data:family", "json")).trips[0].album, "the Worker keeps it");
});

test("games: published cards are validated, readable by pages, and kept off data.js", async () => {
  const env = { HUB_DATA: memoryKV(), PUBLISH_TOKEN: "t" };
  const bad = await put(env, "games", { games: [{ id: "Chess Club", name: "", url: "javascript:x",
    cards: [{ id: "a", headline: "One" }, { id: "a", headline: "", imageUrl: "http://x/y.png", until: "June 1", lines: "no" },
             { id: "b", headline: "Bars", bars: [{ label: "x", value: 1.5, tone: "great" }, { value: 0.5 }] }] }] });
  assert.equal(bad.status, 400);
  const errors = (await bad.json()).errors;
  for (const e of [
    'games.games[0].id: a kebab-case id, like "chess-club"',
    "games.games[0].name: required",
    "games.games[0].url: a path on the hub (/…) or an https:// link",
    'games.games[0].cards[1].id: "a" is used twice in this game',
    "games.games[0].cards[1].headline: required",
    "games.games[0].cards[1].imageUrl: an https:// link",
    "games.games[0].cards[1].lines: expected array, got string",
    "games.games[0].cards[1].until: YYYY-MM-DD",
    "games.games[0].cards[2].bars[0].value: a share from 0 to 1",
    "games.games[0].cards[2].bars[0].tone: one of good, meh, bad, info",
    "games.games[0].cards[2].bars[1].label: required",
  ]) assert.ok(errors.includes(e), `${e}\n  in ${errors.join("\n  ")}`);

  const body = { games: [{ id: "chess", name: "Chess", url: "/chess/", app: { rating: 1200 },
    cards: [{ id: "puzzle", kicker: "Puzzle", headline: "Mate in 2", lines: ["White to move"], bars: [{ label: "Solved", value: 0.4, mark: 0.5 }], until: "2027-07-01" }] }] };
  assert.equal((await put(env, "games", body)).status, 200);
  const api = await (await handleDataApi(new Request("https://hub.example.com/api/data/games"), env)).json();
  assert.deepEqual(api.data, body);
  const script = await (await handleDataApi(new Request("https://hub.example.com/api/data.js"), env)).text();
  assert.ok(!script.includes("Mate in 2"), "games stay off the page's data script");
});
