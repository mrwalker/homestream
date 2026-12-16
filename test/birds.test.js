import { test } from "node:test";
import assert from "node:assert/strict";
import { birdsFromFeed, visitOf, photoOf, placeFor, refreshBirds, warmBirds, birdPhoto, birdsHealth, linkExpires, sniffImage, spread, birdCollage, REFRESH_MS } from "../app/worker/birds.js";
import { cards, seenLabel, pageOf } from "../app/worker/components/birds.js";
import { memoryKV, ctxWith, HUB } from "./helpers.js";

const NOW = Date.parse("2027-06-21T19:00:00Z");           // noon Pacific
const exp = ms => Math.floor(ms / 1000);
const img = (id, at, expires = NOW + 3_600_000) =>
  ({ __typename: "MediaImage", id, createdAt: at, thumbnailUrl: `https://media.example/${id}-t.jpg`, contentUrl: `https://media.example/${id}.jpg?Expires=${exp(expires)}&Signature=x` });
const sp = name => ({ __typename: "SpeciesBird", id: `s-${name}`, name });
const postcard = (id, at, names, medias, { unlocked = [], feeder = null } = {}) => ({
  __typename: "FeedItemNewPostcard", id, createdAt: at, medias, feeder,
  sightingReportPreview: { sightings: [
    ...names.map(n => ({ __typename: unlocked.includes(n) ? "SightingRecognizedBirdUnlocked" : "SightingRecognizedBird", species: sp(n) })),
    { __typename: "SightingCantDecideWhichBird" },
  ] },
});
/** A Bird Buddy that answers sign-in, collections and each collection's media; counts calls. */
function fakeBirdBuddy({ feed = [], feeders = [], pageSize = 50, password = "pw", expireTokens = false, social = false, photoType = "image/jpeg", photoBytes = [0xff, 0xd8, 0xff] } = {}) {
  const calls = [];
  let tokenN = 0;
  const fetchImpl = async (url, init = {}) => {
    if (!String(url).includes("graphql")) {
      calls.push(`photo ${url}`);
      if (/Expires=(\d+)/.test(url) && Number(RegExp.$1) * 1000 < NOW) return new Response("expired", { status: 403 });
      return new Response(new Uint8Array(photoBytes), { headers: { "Content-Type": photoType } });
    }
    const { query, variables } = JSON.parse(init.body);
    const op = query.match(/^(?:query|mutation) (\w+)/)[1];
    calls.push(op);
    const answer = data => new Response(JSON.stringify({ data }));
    if (op === "emailSignIn") {
      if (social) return answer({ authEmailSignIn: { __typename: "AuthUseSocialProblem" } });
      if (variables.emailSignInInput.password !== password) return answer({ authEmailSignIn: { __typename: "AuthInvalidCredentialsProblem" } });
      return answer({ authEmailSignIn: { accessToken: `a${++tokenN}`, refreshToken: "r" } });
    }
    if (op === "refreshAuthToken") return answer({ authRefreshToken: { accessToken: `a${++tokenN}`, refreshToken: "r2" } });
    if (expireTokens && init.headers.Authorization === "Bearer stale")
      return new Response(JSON.stringify({ errors: [{ message: "token expired", extensions: { code: "AUTH_TOKEN_EXPIRED_ERROR" } }] }));
    if (op === "meFeed") {
      const from = variables.after ? Number(variables.after) : 0;
      const page = feed.slice(from, from + pageSize);
      const more = from + pageSize < feed.length;
      return answer({ me: { feeders, feed: { edges: page.map(node => ({ node })), pageInfo: { hasNextPage: more, endCursor: more ? String(from + pageSize) : null } } } });
    }
    throw new Error(`unexpected ${op}`);
  };
  return { fetchImpl, calls };
}
const envWith = (kv = memoryKV()) => ({ HUB_DATA: kv, BIRD_BUDDY_EMAIL: "feeder@example.com", BIRD_BUDDY_PASSWORD: "pw" });

test("a species per bird named this week, latest first, with its newest photos and postcards counted", () => {
  const since = NOW - 7 * 86_400_000;
  const feed = [
    postcard("f1", "2027-06-21T15:30:00.000Z", ["Blue Jay"], [img("p3", "2027-06-21T15:30:00.000Z"), { __typename: "MediaVideo", id: "v1", createdAt: "2027-06-21T15:30:00.000Z", thumbnailUrl: "https://media.example/v.jpg" }], { unlocked: ["Blue Jay"] }),
    postcard("f2", "2027-06-20T14:00:00.000Z", ["Northern Cardinal", "Blue Jay"], [img("p2", "2027-06-20T14:00:00.000Z")]),
    { __typename: "FeedItemCollectedPostcard", id: "f3", createdAt: "2027-06-19T14:00:00.000Z", hasNewSpecies: false, species: [sp("Northern Cardinal")], medias: [img("p1", "2027-06-19T14:00:00.000Z")] },
    postcard("f4", "2027-06-01T10:00:00.000Z", ["House Finch"], [img("p0", "2027-06-01T10:00:00.000Z")]),
    { __typename: "FeedItemNewPostcard", id: "f5", createdAt: "2027-06-21T16:00:00.000Z", medias: [], sightingReportPreview: { sightings: [{ __typename: "SightingCantDecideWhichBird" }] } },
    { __typename: "FeedItemMediaLiked", id: "f6", createdAt: "2027-06-21T16:00:00.000Z" },
  ];
  const got = birdsFromFeed(feed, since);
  assert.deepEqual(got.map(b => [b.id, b.name, b.visits, b.newSpecies, b.photos.map(p => p.id)]), [
    ["blue-jay", "Blue Jay", 2, true, ["p3", "v1", "p2"]],
    ["northern-cardinal", "Northern Cardinal", 2, false, ["p2", "p1"]],
  ]);
  assert.equal(got[1].lastVisit, "2027-06-20T14:00:00.000Z");
  assert.equal(visitOf(feed[4]), null, "a visitor Bird Buddy couldn't name, with no feeder to say where");
  assert.equal(photoOf(feed[0].medias[1]).url, "https://media.example/v.jpg", "a video's still is its thumbnail");
  assert.equal(photoOf({ id: "x", thumbnailUrl: "http://insecure.example/x.jpg" }), null);
});

test("postcards Bird Buddy couldn't name are one visitor per feeder, after the named birds", () => {
  const unnamed = (id, at, medias, feeder) => ({ __typename: "FeedItemNewPostcard", id, createdAt: at, medias, feeder,
    sightingReportPreview: { sightings: [{ __typename: "SightingCantDecideWhichBird" }] } });
  const video = { __typename: "MediaVideo", id: "v2", createdAt: "2027-06-21T18:00:00.000Z", thumbnailUrl: "https://media.example/v2.jpg" };
  const got = birdsFromFeed([
    unnamed("u1", "2027-06-21T18:00:00.000Z", [video, img("p8", "2027-06-21T18:00:05.000Z")], CABIN),
    unnamed("u2", "2027-06-20T09:00:00.000Z", [img("p7", "2027-06-20T09:00:00.000Z")], CABIN),
    { __typename: "FeedItemCollectedPostcard", id: "u3", createdAt: "2027-06-21T12:00:00.000Z", species: null, medias: [], feeder: BACKYARD },
    postcard("f1", "2027-06-19T15:30:00.000Z", ["Blue Jay"], [img("p3", "2027-06-19T15:30:00.000Z")], { feeder: BACKYARD }),
  ], NOW - 7 * 86_400_000);
  assert.deepEqual(got.map(b => [b.id, b.name, b.unnamed ?? false, b.visits, b.feeder.name, b.photos.map(p => p.id)]), [
    ["blue-jay-aaaaaaaa", "Blue Jay", false, 1, "Backyard Bird Buddy", ["p3"]],
    ["visitor-bbbbbbbb", null, true, 2, "Cabin Bird Buddy", ["p8", "v2", "p7"]],
    ["visitor-aaaaaaaa", null, true, 1, "Backyard Bird Buddy", []],
  ]);
  assert.equal("unnamed" in got[0], false, "a named bird's entry is as before");
});

test("every picture is a card, newest first, named only when Bird Buddy gave a name", async () => {
  const yard = { id: BACKYARD.id, name: BACKYARD.name };
  const pic = (id, at) => ({ id, at, url: `https://media.example/${id}.jpg` });
  const list = { fetchedAt: NOW, feeders: [BACKYARD], birds: [
    { id: "blue-jay-aaaaaaaa", name: "Blue Jay", feeder: yard, visits: 2, lastVisit: "2027-06-21T17:00:00.000Z", newSpecies: false,
      photos: [pic("p7", "2027-06-21T17:00:00.000Z"), pic("p5", "2027-06-20T17:00:00.000Z")] },
    { id: "house-finch-aaaaaaaa", name: "House Finch", feeder: yard, visits: 1, lastVisit: "2027-06-20T17:00:00.000Z", newSpecies: false,
      photos: [pic("p5", "2027-06-20T17:00:00.000Z")] },
    { id: "visitor-aaaaaaaa", name: null, unnamed: true, feeder: yard, visits: 2, lastVisit: "2027-06-21T18:00:00.000Z", newSpecies: false,
      photos: [pic("p8", "2027-06-21T18:00:00.000Z"), pic("p6", "2027-06-21T16:00:00.000Z")] },
    { id: "visitor-bbbbbbbb", name: null, unnamed: true, feeder: null, visits: 1, lastVisit: "2027-06-21T18:30:00.000Z", newSpecies: false, photos: [] },
  ] };
  const got = await cards(ctxWith({ birds: list }));
  assert.deepEqual(got.map(c => [c.id, c.glance.headline, c.glance.detail]), [
    ["birds:p8", "At the feeder", "Today, 11:00 AM"],
    ["birds:p7", "Blue Jay", "Today, 10:00 AM · 2 visits this week"],
    ["birds:p6", "At the feeder", "Today, 9:00 AM"],
    ["birds:p5", "Blue Jay & House Finch", "Yesterday, 10:00 AM"],
  ], "an unnamed visit without a picture has nothing to show");
  assert.ok(got.every(c => c.glance.image.endsWith(`?v=${c.id.slice(6)}`) && c.data.photo.url === c.glance.image));
  assert.equal(got[0].data.bird.name, null, "no name: screens draw the headline");
  assert.equal(got[0].data.bird.unnamed, true);
  assert.equal(got[0].title, "Birds");
  const kv = memoryKV();
  await kv.put("birds:list", JSON.stringify({ ...list, birds: [list.birds[2]] }));
  assert.equal((await birdsHealth(envWith(kv))).species, 0, "the health check counts only named species");
  assert.equal(await warmBirds(envWith(kv), { now: NOW + 60_000 }), "Birds: kept (0 species this week, unnamed visitors at 1 feeder)");
});

test("a busy feeder keeps its pictures, not just the newest few", () => {
  const feed = Array.from({ length: 12 }, (_, i) => ({ __typename: "FeedItemNewPostcard", id: `u${i}`, feeder: CABIN,
    createdAt: new Date(NOW - i * 3_600_000).toISOString(), medias: [img(`p${i}`, new Date(NOW - i * 3_600_000).toISOString())] }));
  assert.deepEqual(birdsFromFeed(feed, NOW - 7 * 86_400_000)[0].photos.map(p => p.id), feed.map(f => f.medias[0].id));
});

test("a visit of many shots keeps five, spread across it, so it can't crowd out the others", () => {
  const visit = (id, start, n) => ({ __typename: "FeedItemNewPostcard", id, feeder: CABIN, createdAt: new Date(start).toISOString(),
    medias: Array.from({ length: n }, (_, i) => img(`${id}-${i}`, new Date(start + i * 1000).toISOString())) });
  const [b] = birdsFromFeed([visit("b", NOW - 3_600_000, 11), visit("a", NOW - 86_400_000, 2)], NOW - 7 * 86_400_000);
  assert.equal(b.visits, 2);
  assert.deepEqual(b.photos.map(p => p.id), ["b-10", "b-7", "b-5", "b-2", "b-0", "a-1", "a-0"]);
  assert.deepEqual(spread([]), []);
  const video = { __typename: "MediaVideo", id: "vid", createdAt: new Date(NOW).toISOString(), thumbnailUrl: "https://media.example/vid.jpg" };
  const has = n => { const v = visit("x", NOW - 60_000, n); return visitOf({ ...v, medias: [video, ...v.medias] }).photos.some(p => p.id === "vid"); };
  assert.deepEqual([has(1), has(5)], [true, false], "a video's still only when the visit has few photos");
});

test("a sighting without a postcard still counts", () => {
  const got = birdsFromFeed([{ __typename: "FeedItemSpeciesUnlocked", id: "s1", createdAt: "2027-06-21T15:00:00.000Z",
    media: img("p1", "2027-06-21T15:00:00.000Z"), collection: { species: sp("Tufted Titmouse") } }], NOW - 86_400_000);
  assert.deepEqual(got.map(b => [b.name, b.visits, b.newSpecies]), [["Tufted Titmouse", 1, true]]);
});

test("the feed is read page by page until it reaches last week", async () => {
  const feed = Array.from({ length: 12 }, (_, i) =>
    postcard(`f${i}`, new Date(NOW - i * 86_400_000).toISOString(), ["Blue Jay"], [img(`p${i}`, new Date(NOW - i * 86_400_000).toISOString())]));
  const bb = fakeBirdBuddy({ feed, pageSize: 5 });
  const list = await refreshBirds(envWith(), { now: NOW, fetchImpl: bb.fetchImpl });
  assert.deepEqual(bb.calls, ["emailSignIn", "meFeed", "meFeed"], "the second page reaches past a week, so no third");
  assert.equal(list.birds[0].visits, 8, "today and the 7 days before");
});

test("a refresh signs in once, keeps the list, and reuses the token next time", async () => {
  const bb = fakeBirdBuddy({ feed: [postcard("f1", "2027-06-21T15:00:00.000Z", ["Northern Cardinal"], [img("p1", "2027-06-21T15:00:00.000Z")])] });
  const env = envWith();
  const list = await refreshBirds(env, { now: NOW, fetchImpl: bb.fetchImpl });
  assert.deepEqual(list.birds.map(b => [b.name, b.photos.map(p => p.id)]), [["Northern Cardinal", ["p1"]]]);
  assert.deepEqual(bb.calls, ["emailSignIn", "meFeed"]);
  await refreshBirds(env, { now: NOW, fetchImpl: bb.fetchImpl });
  assert.equal(bb.calls.filter(c => c === "emailSignIn").length, 1, "the kept token is used again");
});

test("an expired token is refreshed and the question asked again", async () => {
  const bb = fakeBirdBuddy({ expireTokens: true });
  const kv = memoryKV({ "birds:auth": { accessToken: "stale", refreshToken: "r" } });
  await refreshBirds(envWith(kv), { now: NOW, fetchImpl: bb.fetchImpl });
  assert.deepEqual(bb.calls, ["meFeed", "refreshAuthToken", "meFeed"]);
  assert.equal((await kv.get("birds:auth", "json")).refreshToken, "r2");
});

test("a wrong password says which secrets to check, and the health check reports it", async () => {
  const bb = fakeBirdBuddy({ password: "other" });
  const env = envWith();
  await assert.rejects(refreshBirds(env, { now: NOW, fetchImpl: bb.fetchImpl }), /BIRD_BUDDY_EMAIL and BIRD_BUDDY_PASSWORD/);
  assert.match(await warmBirds(env, { now: NOW, fetchImpl: bb.fetchImpl }), /refresh failed/);
  const h = await birdsHealth(env);
  assert.equal(h.fetchedAt, null);
  assert.match(h.error, /sign-in/);
  const social = fakeBirdBuddy({ social: true });
  await assert.rejects(refreshBirds(envWith(), { now: NOW, fetchImpl: social.fetchImpl }), /signs in with Google or Apple/);
});

test("the cron refreshes only a list older than half an hour; nothing without the account", async () => {
  const bb = fakeBirdBuddy();
  const env = envWith(memoryKV({ "birds:list": { fetchedAt: NOW - 60_000, feeders: [], birds: [] } }));
  assert.match(await warmBirds(env, { now: NOW, fetchImpl: bb.fetchImpl }), /kept/);
  assert.equal(bb.calls.length, 0);
  assert.match(await warmBirds(env, { now: NOW + REFRESH_MS, fetchImpl: bb.fetchImpl }), /0 species/);
  assert.equal(await warmBirds({ HUB_DATA: memoryKV() }, { now: NOW, fetchImpl: bb.fetchImpl }), null);
  assert.equal(await birdsHealth({ HUB_DATA: memoryKV() }), null);
});

test("photo links: Expires=, or X-Amz-Date plus X-Amz-Expires", () => {
  assert.equal(linkExpires("https://m.example/a.jpg?Expires=1800000000&Signature=s"), 1_800_000_000_000);
  assert.equal(linkExpires("https://m.example/a.jpg?X-Amz-Date=20270621T190000Z&X-Amz-Expires=3600"), NOW + 3_600_000);
  assert.equal(linkExpires("https://m.example/a.jpg"), null);
});

test("a photo whose link has expired is read again from Bird Buddy", async () => {
  const kv = memoryKV({ "birds:list": { fetchedAt: NOW - 2 * 3_600_000, birds: [
    { id: "c1", name: "Blue Jay", photos: [photoOf(img("p1", "2027-06-21T15:00:00.000Z", NOW - 60_000))] },
  ] } });
  const bb = fakeBirdBuddy({ feed: [postcard("f1", "2027-06-21T15:00:00.000Z", ["Blue Jay"], [img("p1", "2027-06-21T15:00:00.000Z", NOW + 3_600_000)])] });
  const res = await birdPhoto(envWith(kv), "p1", { now: NOW, fetchImpl: bb.fetchImpl });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Content-Type"), "image/jpeg");
  assert.ok(bb.calls.includes("meFeed"), "the list was read again");
  assert.equal((await birdPhoto(envWith(kv), "nope", { now: NOW, fetchImpl: bb.fetchImpl })).status, 404);
  assert.equal((await birdPhoto(envWith(kv), "../x", { now: NOW, fetchImpl: bb.fetchImpl })).status, 404);
});

test("a photo Bird Buddy labels text/plain is passed on by what its bytes are", async () => {
  const kv = memoryKV({ "birds:list": { fetchedAt: NOW, feeders: [], birds: [{ id: "visitor-x", name: null, unnamed: true, photos: [photoOf(img("p1", "2027-06-21T15:00:00.000Z"))] }] } });
  const jpeg = fakeBirdBuddy({ photoType: "text/plain" });
  const res = await birdPhoto(envWith(kv), "p1", { now: NOW, fetchImpl: jpeg.fetchImpl });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Content-Type"), "image/jpeg");
  const text = fakeBirdBuddy({ photoType: "text/plain", photoBytes: [0x3c, 0x68, 0x74, 0x6d] });
  assert.equal((await birdPhoto(envWith(kv), "p1", { now: NOW, fetchImpl: text.fetchImpl })).status, 404, "not an image: refused");
  assert.equal(sniffImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]).buffer), "image/png");
  assert.equal(sniffImage(new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]).buffer), "image/webp");
});

test("a named bird's card says when it came, with or without a picture", async () => {
  const ctx = ctxWith({ birds: { fetchedAt: NOW, birds: [
    { id: "c2", name: "Blue Jay", visits: 1, lastVisit: "2027-06-21T15:30:00.000Z", newSpecies: true, photos: [{ id: "p9", url: "https://media.example/p9.jpg" }] },
    { id: "c1", name: "Northern Cardinal", visits: 6, lastVisit: "2027-06-20T14:05:00.000Z", newSpecies: false, photos: [] },
  ] } });
  const got = await cards(ctx);
  assert.deepEqual(got.map(c => c.glance.headline), ["Blue Jay", "Northern Cardinal"]);
  assert.equal(got[0].glance.detail, "New to the feeder · Today, 8:30 AM");
  assert.equal(got[0].glance.image, "https://hub.example.com/api/stream/image/birds%3Ap9?v=p9");
  assert.equal(got[0].data.photo.url, got[0].glance.image);
  assert.equal(got[1].glance.detail, "Yesterday, 7:05 AM · 6 visits this week");
  assert.equal(got[1].glance.image, undefined, "no photo: no image");
  assert.equal(got[1].data.photo, null);
  assert.deepEqual(await cards(ctxWith({ birds: null })), [], "no account: no cards");
  assert.deepEqual(await cards(ctxWith({ birds: { fetchedAt: NOW, birds: [] } })), []);
  assert.equal(seenLabel("2027-06-15T16:00:00.000Z", ctx), "Tue, Jun 15");
});

const BACKYARD = { __typename: "FeederForOwner", id: "aaaaaaaa-1111-4000-8000-000000000001", name: "Backyard Bird Buddy" };
const CABIN = { __typename: "FeederForMember", id: "bbbbbbbb-2222-4000-8000-000000000002", name: "Cabin Bird Buddy" };

test("a species at two feeders is a bird at each, and the list keeps the account's feeders", async () => {
  const bb = fakeBirdBuddy({ feeders: [BACKYARD, CABIN, { __typename: "FeederForMemberPending" }], feed: [
    postcard("f1", "2027-06-21T15:00:00.000Z", ["Blue Jay"], [img("p1", "2027-06-21T15:00:00.000Z")], { feeder: BACKYARD }),
    postcard("f2", "2027-06-21T16:00:00.000Z", ["Blue Jay"], [img("p2", "2027-06-21T16:00:00.000Z")], { feeder: CABIN }),
    postcard("f3", "2027-06-20T16:00:00.000Z", ["Blue Jay"], [img("p3", "2027-06-20T16:00:00.000Z")], { feeder: CABIN }),
  ] });
  const list = await refreshBirds(envWith(), { now: NOW, fetchImpl: bb.fetchImpl });
  assert.deepEqual(list.feeders.map(f => f.name), ["Backyard Bird Buddy", "Cabin Bird Buddy"], "a pending invitation isn't a feeder");
  assert.deepEqual(list.birds.map(b => [b.id, b.feeder.name, b.visits]), [["blue-jay-bbbbbbbb", "Cabin Bird Buddy", 2], ["blue-jay-aaaaaaaa", "Backyard Bird Buddy", 1]]);
});

test("a feeder's house is found by name, either way round, or by id", () => {
  const places = [{ id: "place-home1", name: "Home" }, { id: "place-cabin", name: "The Cabin" }];
  const feeder = { id: CABIN.id, name: CABIN.name };
  assert.equal(placeFor(feeder, { "Cabin Bird Buddy": "the cabin" }, places).id, "place-cabin");
  assert.equal(placeFor(feeder, { [CABIN.id]: "place-cabin" }, places).id, "place-cabin");
  assert.equal(placeFor(feeder, { "Cabin Bird Buddy": "Lake House" }, places), null);
  assert.equal(placeFor(feeder, null, places), null);
});

test("with two feeders, each card says which house; with one, it goes without saying", async () => {
  const birds = [
    { id: "blue-jay-bbbbbbbb", name: "Blue Jay", feeder: { id: CABIN.id, name: CABIN.name }, visits: 2, lastVisit: "2027-06-21T16:00:00.000Z", newSpecies: false, photos: [] },
    { id: "blue-jay-aaaaaaaa", name: "Blue Jay", feeder: { id: BACKYARD.id, name: BACKYARD.name }, visits: 1, lastVisit: "2027-06-21T15:00:00.000Z", newSpecies: true, photos: [] },
  ];
  const feeders = [{ id: CABIN.id, name: CABIN.name }, { id: BACKYARD.id, name: BACKYARD.name }];
  const ctx = ctxWith({ birds: { fetchedAt: NOW, feeders, birds }, places: [{ id: "place-cabin", name: "The Cabin" }],
    hub: { ...HUB, birdFeeders: { "Cabin Bird Buddy": "The Cabin" } } });
  const got = await cards(ctx);
  assert.deepEqual(got.map(c => c.glance.detail), [
    "The Cabin · Today, 9:00 AM · 2 visits this week",
    "New to the feeder · Backyard Bird Buddy · Today, 8:00 AM",
  ], "a feeder without a house says its own name");
  assert.deepEqual(got[0].data.bird.place, { id: "place-cabin", name: "The Cabin" });
  assert.equal(got[1].data.bird.place, null);
  const one = await cards(ctxWith({ birds: { fetchedAt: NOW, feeders: [feeders[0]], birds: [birds[0]] } }));
  assert.equal(one[0].glance.detail, "Today, 9:00 AM · 2 visits this week");
  assert.equal(one[0].data.bird.where, null);
});

test("the health check gives each feeder's house and the names in family.yaml that match nothing", async () => {
  const kv = memoryKV({ "birds:list": { fetchedAt: NOW, feeders: [{ id: CABIN.id, name: CABIN.name }, { id: BACKYARD.id, name: BACKYARD.name }], birds: [] } });
  const h = await birdsHealth(envWith(kv), {
    houses: { "Cabin Bird Buddy": "The Cabin", "Backyard Bird Buddy": "Main House", "Porch Bird Buddy": "Home" },
    places: [{ id: "place-cabin", name: "The Cabin" }, { id: "place-home1", name: "Home" }],
  });
  assert.deepEqual(h.feeders, [{ name: "Cabin Bird Buddy", house: "The Cabin" }, { name: "Backyard Bird Buddy", house: null }]);
  assert.deepEqual(h.unmatched, [
    'house "Main House" (for feeder "Backyard Bird Buddy") isn\'t one of the hub\'s houses ("The Cabin", "Home")',
    'feeder "Porch Bird Buddy" isn\'t on this Bird Buddy account (it has "Cabin Bird Buddy", "Backyard Bird Buddy")',
  ]);
});

test("the build takes inputs.bird-buddy.feeders, and says what's wrong with it", async () => {
  const { execFileSync } = await import("node:child_process");
  const { cpSync, mkdtempSync, readFileSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
  const build = inputs => {
    const root = mkdtempSync(join(tmpdir(), "hub-birds-"));
    cpSync(join(repo, "workspace.example"), join(root, "workspace"), { recursive: true });
    const fy = join(root, "workspace", "family.yaml");
    writeFileSync(fy, readFileSync(fy, "utf8").replace(/^inputs:\n/m, `inputs:\n${inputs}`));
    execFileSync(process.execPath, [join(repo, "app", "build.mjs")], { cwd: root, stdio: "pipe" });
    return JSON.parse(readFileSync(join(root, ".generated", "hub-config.json"), "utf8"));
  };
  assert.deepEqual(build('  bird-buddy:\n    feeders:\n      "Cabin Bird Buddy": "The Cabin"\n').birdBuddy, { feeders: { "Cabin Bird Buddy": "The Cabin" } });
  assert.equal(build("  bird-buddy: {}\n").birdBuddy, null);
  assert.throws(() => build('  bird-buddy:\n    feeders:\n      "Cabin Bird Buddy": 3\n'),
    e => String(e.stderr).includes("family.yaml: inputs.bird-buddy.feeders.Cabin Bird Buddy: expected a house's name on /household/"));
  assert.throws(() => build("  bird-buddy:\n    feeder: {}\n"),
    e => String(e.stderr).includes("family.yaml: inputs.bird-buddy.feeder: unknown setting. Expected feeders"));
});

test("a list kept before v2.30 has no feeders: no false alarm, and the next cron reads it again", async () => {
  const kv = memoryKV({ "birds:list": { fetchedAt: NOW - 60_000, birds: [] } });
  const h = await birdsHealth(envWith(kv), { houses: { "Cabin Bird Buddy": "The Cabin" }, places: [{ id: "place-cabin", name: "The Cabin" }] });
  assert.deepEqual(h.unmatched, []);
  const bb = fakeBirdBuddy({ feeders: [CABIN] });
  assert.match(await warmBirds(envWith(kv), { now: NOW, fetchImpl: bb.fetchImpl }), /0 species/);
  assert.deepEqual((await kv.get("birds:list", "json")).feeders.map(f => f.name), ["Cabin Bird Buddy"]);
});

/** An Images binding that records what it's asked to draw. */
function fakeImages({ fail = false } = {}) {
  const drawn = [];
  const handle = { transform: () => handle, draw: (_, at) => { drawn.push([at.left, at.top]); return handle; },
    output: async () => { if (fail) throw new Error("9422"); return { response: () => new Response("collage", { headers: { "Content-Type": "image/jpeg" } }) }; } };
  return { input: () => handle, drawn };
}

test("with an Images binding, a card per feeder: a collage of four pictures from across the week", async () => {
  const pics = (p, n) => Array.from({ length: n }, (_, i) => ({ id: `${p}${i}`, at: new Date(NOW - i * 3_600_000).toISOString(), url: `https://media.example/${p}${i}.jpg` }));
  const feeder = f => ({ id: f.id, name: f.name });
  const list = { fetchedAt: NOW, feeders: [{ ...feeder(CABIN), visits: 6 }, { ...feeder(BACKYARD), visits: 1 }], birds: [
    { id: "blue-jay-aaaaaaaa", name: "Blue Jay", feeder: feeder(BACKYARD), visits: 1, lastVisit: "2027-06-20T17:00:00.000Z", newSpecies: false, photos: pics("j", 2) },
    { id: "visitor-bbbbbbbb", name: null, unnamed: true, feeder: feeder(CABIN), visits: 6, lastVisit: "2027-06-21T18:00:00.000Z", newSpecies: false, photos: pics("c", 10) },
  ] };
  const ctx = ctxWith({ birds: list });
  ctx.env = { ...ctx.env, IMAGES: fakeImages() };
  ctx.turn = 0;
  const got = Object.fromEntries((await cards(ctx)).map(c => [c.id, c]));
  assert.deepEqual(Object.keys(got).sort(), ["birds:aaaaaaaa", "birds:bbbbbbbb"]);
  const cabin = got["birds:bbbbbbbb"], yard = got["birds:aaaaaaaa"];
  assert.equal(cabin.glance.headline, "At the feeder");
  assert.equal(cabin.glance.detail, "Cabin Bird Buddy · Last visit today, 11:00 AM · 6 visits this week");
  assert.ok(cabin.glance.image.endsWith("?v=c0.c3.c6.c9&layout=grid"), cabin.glance.image);
  assert.equal(yard.glance.headline, "Blue Jay");
  assert.ok(yard.glance.image.endsWith("?v=j0.j1&layout=grid"));
  const all = Array.from({ length: 10 }, (_, i) => i);
  assert.deepEqual([...new Set([0, 1, 2].flatMap(t => pageOf(all, t)))].sort(), all, "every picture gets its turn");
  assert.deepEqual(pageOf(all, 1), [1, 4, 7, 0], "a short page is filled, so the grid is whole");
});

test("a collage is a 2×2 grid, or a row of fewer, and falls back to one photo", async () => {
  const photos = ["p1", "p2", "p3", "p4"].map(id => photoOf(img(id, "2027-06-21T15:00:00.000Z")));
  const kv = () => memoryKV({ "birds:list": { fetchedAt: NOW, feeders: [], birds: [{ id: "v", name: null, unnamed: true, photos }] } });
  const bb = fakeBirdBuddy();
  const opts = { now: NOW, fetchImpl: bb.fetchImpl };
  const IMAGES = fakeImages();
  const res = await birdCollage({ ...envWith(kv()), IMAGES }, "p1.p2.p3", opts);
  assert.equal(await res.text(), "collage");
  assert.deepEqual(IMAGES.drawn, [[0, 0], [648, 0], [1296, 0]]);
  IMAGES.drawn.length = 0;
  await birdCollage({ ...envWith(kv()), IMAGES }, "p1.p2.p3.p4", opts);
  assert.deepEqual(IMAGES.drawn, [[0, 0], [648, 0], [0, 648], [648, 648]]);
  for (const env of [envWith(kv()), { ...envWith(kv()), IMAGES: fakeImages({ fail: true }) }]) {
    const one = await birdCollage(env, "p1.p2.p3", opts);
    assert.equal(one.status, 200);
    assert.equal((await one.arrayBuffer()).byteLength, 3, "the first photo itself");
  }
  assert.equal((await birdCollage(envWith(kv()), "../x.nope", opts)).status, 404);
});
