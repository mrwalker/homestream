/**
 * Birds at the family's Bird Buddy feeder (the bird-buddy input, docs/inputs.md#bird-buddy).
 *
 * The Worker signs in to Bird Buddy with the account's email and password (Worker
 * secrets BIRD_BUDDY_EMAIL and BIRD_BUDDY_PASSWORD) and reads the week's feed: each
 * postcard's photos and the birds Bird Buddy recognized on it, which it names before
 * anyone opens the postcard. It only reads: it never opens, collects or shares one.
 * So the account can be the owner's, or a member's the feeder is shared with.
 *
 * Bird Buddy has no public API. This reads the GraphQL API its app uses, as the
 * community pybirdbuddy library does, so it may need updating if Bird Buddy changes it.
 *
 * Kept in HUB_DATA (KV):
 *   birds:list   { fetchedAt, feeders: [{ id, name, visits }],   visits: its postcards this week
 *                  birds: [{ id, name, feeder, visits, lastVisit, newSpecies, unnamed?, photos: [{ id, at, url }] }] }
 *                one per species at each feeder this week; visits counts this week's postcards.
 *                Postcards Bird Buddy couldn't name are one entry per feeder, with
 *                unnamed: true and name null, after the named birds
 *   birds:auth   { accessToken, refreshToken }   so each refresh doesn't sign in again
 *   birds:error  { at, error }                   the last refresh's failure, for the health check
 *
 * The cron trigger (index.js) refreshes the list every half hour; a screen never waits
 * on Bird Buddy. Photo links from Bird Buddy expire, so screens get photos through the
 * hub (birdPhoto), which reads the list again when a link has run out.
 */

const API = "https://graphql.app-api.prod.aws.mybirdbuddy.com/graphql";
const LIST_KEY = "birds:list";
const AUTH_KEY = "birds:auth";
const ERROR_KEY = "birds:error";
export const REFRESH_MS = 30 * 60_000;     // the cron refreshes a list older than this
export const RECENT_DAYS = 7;              // a species seen in the last week has a card
const MAX_SPECIES = 16;                    // the most species (at a feeder) kept
const PAGE_SIZE = 50;                      // feed items per request (Bird Buddy allows up to 100)
const MAX_PAGES = 6;                       // a busy week is a few hundred postcards
const PHOTOS_PER_VISIT = 5;                // a visit can be a dozen near-identical shots: keep a few, spread across it
const PHOTOS_PER_SPECIES = 100;            // the newest kept for each entry: every one has a card
const PHOTO_CACHE_SECONDS = 7 * 86_400;
const MAX_PHOTO_BYTES = 8_000_000;
const TIMEOUT_MS = 15_000;

/** True when the Worker has the account to read (both secrets set). */
export const birdBuddyConfigured = env => !!(env?.BIRD_BUDDY_EMAIL && env?.BIRD_BUDDY_PASSWORD);

// ─── GraphQL ─────────────────────────────────────────────────────────────────

const SIGN_IN = `mutation emailSignIn($emailSignInInput: EmailSignInInput!) {
  authEmailSignIn(emailSignInInput: $emailSignInInput) {
    __typename
    ... on Auth { accessToken refreshToken }
  }
}`;

const REFRESH = `mutation refreshAuthToken($refreshTokenInput: RefreshTokenInput!) {
  authRefreshToken(refreshTokenInput: $refreshTokenInput) { accessToken refreshToken }
}`;

const SPECIES = `species { ... on Species { id name } }`;
const FEED = `query meFeed($first: Int, $after: String) {
  me {
    feeders { __typename ... on Feeder { id name } }
    feed(first: $first, after: $after) {
      edges {
        node {
          __typename
          ... on FeedItem { id createdAt }
          ... on FeedItemNewPostcard {
            feeder { ...F }
            medias { ...M }
            sightingReportPreview { sightings { __typename
              ... on SightingRecognizedBird { ${SPECIES} }
              ... on SightingRecognizedBirdUnlocked { ${SPECIES} } } }
          }
          ... on FeedItemCollectedPostcard { hasNewSpecies feeder { ...F } medias { ...M } ${SPECIES} }
          ... on FeedItemSpeciesSighting { media { ...M } collection { ... on CollectionBird { ${SPECIES} } } }
          ... on FeedItemSpeciesUnlocked { media { ...M } collection { ... on CollectionBird { ${SPECIES} } } }
        }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
}
fragment M on Media { __typename id createdAt thumbnailUrl ... on MediaImage { contentUrl(size: ORIGINAL) } }
fragment F on AnyFeeder { ... on Feeder { id name } }`;

class BirdBuddyError extends Error {
  constructor(message, code = null) { super(message); this.code = code; }
}

async function graphql(query, variables, token, fetchImpl) {
  const headers = { "Content-Type": "application/json", Accept: "application/json", "Accept-Language": "en" };
  if (token) headers.Authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetchImpl(API, { method: "POST", headers, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    throw new BirdBuddyError(`Bird Buddy didn't answer (${err.message})`);
  }
  let body;
  try { body = await res.json(); } catch { throw new BirdBuddyError(`Bird Buddy answered ${res.status} without JSON`); }
  const first = body?.errors?.[0];
  if (first) throw new BirdBuddyError(`Bird Buddy: ${first.message}`, first.extensions?.code ?? null);
  if (!res.ok || !body?.data) throw new BirdBuddyError(`Bird Buddy answered ${res.status}`);
  return body.data;
}

/** A Bird Buddy client for one refresh: signs in (or refreshes its token) as needed. */
function client(env, fetchImpl) {
  let auth = null;
  const save = a => { auth = a; return env.HUB_DATA?.put(AUTH_KEY, JSON.stringify(a)); };

  async function signIn() {
    const data = await graphql(SIGN_IN, { emailSignInInput: { email: env.BIRD_BUDDY_EMAIL, password: env.BIRD_BUDDY_PASSWORD } }, null, fetchImpl);
    const r = data.authEmailSignIn;
    if (r?.__typename === "AuthUseSocialProblem") {
      throw new BirdBuddyError("this Bird Buddy account signs in with Google or Apple, so the hub can't sign in to it. Use an account that signs in with email and password, shared the feeder from the Bird Buddy app (docs/inputs.md#bird-buddy)");
    }
    if (!r?.accessToken) {
      throw new BirdBuddyError(`Bird Buddy didn't accept the sign-in (${r?.__typename ?? "no answer"}). Check the BIRD_BUDDY_EMAIL and BIRD_BUDDY_PASSWORD Worker secrets`);
    }
    await save({ accessToken: r.accessToken, refreshToken: r.refreshToken });
  }

  async function renew() {
    if (!auth?.refreshToken) return signIn();
    try {
      const r = (await graphql(REFRESH, { refreshTokenInput: { token: auth.refreshToken } }, null, fetchImpl)).authRefreshToken;
      if (!r?.accessToken) return signIn();
      await save({ accessToken: r.accessToken, refreshToken: r.refreshToken ?? auth.refreshToken });
    } catch {
      await signIn();
    }
  }

  return async function request(query, variables) {
    if (!auth) auth = (await env.HUB_DATA?.get(AUTH_KEY, "json")) ?? null;
    if (!auth?.accessToken) await signIn();
    try {
      return await graphql(query, variables, auth.accessToken, fetchImpl);
    } catch (err) {
      // An expired token: renew it once and ask again.
      if (!/AUTH|TOKEN|UNAUTH/i.test(err.code || "") && !/token|unauthori[sz]ed|not authenticated/i.test(err.message)) throw err;
      await renew();
      return graphql(query, variables, auth.accessToken, fetchImpl);
    }
  };
}

// ─── The list ────────────────────────────────────────────────────────────────

/** A Bird Buddy media item → { id, at, url }, or null for a video or one without a link. */
export function photoOf(media) {
  if (!media) return null;
  // A video's still is its thumbnail: screens show photos, not videos.
  const url = media.__typename === "MediaVideo" ? media.thumbnailUrl : media.contentUrl || media.thumbnailUrl;
  if (!media.id || !url || !/^https:\/\//.test(url)) return null;
  return { id: String(media.id), at: media.createdAt ?? null, url };
}

/** A feeder → { id, name }, or null. */
export const feederOf = f => (f && f.id ? { id: String(f.id), name: typeof f.name === "string" && f.name.trim() ? f.name.trim() : "Bird Buddy" } : null);

const speciesName = sp => (sp && typeof sp.name === "string" && sp.name.trim()) ? sp.name.trim() : null;

/**
 * One feed item → the visit it records: { at, feeder, species: [{ name, isNew }], photos, postcard },
 * or null for anything else (an invitation, a like). A postcard names its birds before anyone
 * opens it (sightingReportPreview). A postcard Bird Buddy couldn't name is still a visit, with
 * no species and unnamed: true, when it says which feeder it came from.
 */
export function visitOf(node) {
  if (!node?.createdAt) return null;
  // A video's still is often the same frame as one of the visit's photos: it's only wanted
  // when there are few of those.
  const photos = list => {
    const stills = list.filter(m => m?.__typename !== "MediaVideo");
    return (stills.length >= PHOTOS_PER_VISIT ? stills : list).map(photoOf).filter(Boolean);
  };
  const feeder = feederOf(node.feeder);
  switch (node.__typename) {
    case "FeedItemNewPostcard": {
      const species = (node.sightingReportPreview?.sightings ?? [])
        .map(s => ({ name: speciesName(s?.species), isNew: s?.__typename === "SightingRecognizedBirdUnlocked" }))
        .filter(s => s.name);
      return postcardVisit(node, feeder, species, photos(node.medias ?? []));
    }
    case "FeedItemCollectedPostcard": {
      const species = (Array.isArray(node.species) ? node.species : [node.species])
        .map(sp => ({ name: speciesName(sp), isNew: node.hasNewSpecies === true })).filter(s => s.name);
      return postcardVisit(node, feeder, species, photos(node.medias ?? []));
    }
    case "FeedItemSpeciesSighting":
    case "FeedItemSpeciesUnlocked": {
      const name = speciesName(node.collection?.species);
      return name ? { at: node.createdAt, feeder: null, species: [{ name, isNew: node.__typename === "FeedItemSpeciesUnlocked" }], photos: photos([node.media]), postcard: false } : null;
    }
    default: return null;
  }
}

function postcardVisit(node, feeder, species, photos) {
  if (species.length) return { at: node.createdAt, feeder, species, photos, postcard: true };
  return feeder ? { at: node.createdAt, feeder, species: [], photos, postcard: true, unnamed: true } : null;
}

const slug = name => name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "bird";

/** Up to `max` of a visit's photos, newest first, evenly spread from its last to its first. */
export function spread(photos, max = PHOTOS_PER_VISIT) {
  const list = [...photos].sort((x, y) => (Date.parse(y.at) || 0) - (Date.parse(x.at) || 0));
  if (list.length <= max) return list;
  return Array.from({ length: max }, (_, i) => list[Math.round(i * (list.length - 1) / (max - 1))]);
}

/**
 * Feed items since `since` (ms) → one entry per species at each feeder, latest visit first:
 *   [{ id, name, feeder: { id, name } | null, visits, lastVisit, newSpecies, photos: [{ id, at, url }] }]
 * `visits` counts postcards (or, without any, sightings) this week. A sighting doesn't say
 * which feeder it was at (feeder null). The id is the species' (blue-jay), with the
 * feeder's when there is one (blue-jay-aaaaaaaa).
 */
export function birdsFromFeed(nodes, since, { photosPer = PHOTOS_PER_SPECIES } = {}) {
  const by = new Map();
  for (const node of nodes) {
    const v = visitOf(node);
    if (!v || !(Date.parse(v.at) >= since)) continue;
    for (const sp of v.unnamed ? [{ name: null, isNew: false }] : v.species) {
      const id = v.unnamed ? `visitor-${slug(v.feeder.id).slice(0, 8)}`
        : v.feeder ? `${slug(sp.name)}-${slug(v.feeder.id).slice(0, 8)}` : slug(sp.name);
      const b = by.get(id) ?? { id, name: sp.name, feeder: v.feeder, postcards: 0, sightings: 0, lastVisit: v.at, newSpecies: false, unnamed: !!v.unnamed, photos: new Map() };
      b[v.postcard ? "postcards" : "sightings"]++;
      if (Date.parse(v.at) > Date.parse(b.lastVisit)) b.lastVisit = v.at;
      b.newSpecies ||= sp.isNew;
      for (const p of spread(v.photos)) if (!b.photos.has(p.id)) b.photos.set(p.id, { ...p, at: p.at ?? v.at });
      by.set(id, b);
    }
  }
  return [...by.values()]
    .map(b => ({
      id: b.id, name: b.name, feeder: b.feeder, visits: b.postcards || b.sightings, lastVisit: b.lastVisit, newSpecies: b.newSpecies,
      ...(b.unnamed ? { unnamed: true } : {}),
      photos: [...b.photos.values()].sort((x, y) => (Date.parse(y.at) || 0) - (Date.parse(x.at) || 0)).slice(0, photosPer),
    }))
    // The birds Bird Buddy named first, latest visit first; then the visitors it couldn't.
    .sort((a, b) => (a.unnamed === true) - (b.unnamed === true) || Date.parse(b.lastVisit) - Date.parse(a.lastVisit))
    .slice(0, MAX_SPECIES);
}

/** Reads the week's birds from Bird Buddy's feed and keeps the list. Returns it. Throws if Bird Buddy fails. */
export async function refreshBirds(env, { now = Date.now(), fetchImpl = fetch } = {}) {
  if (!birdBuddyConfigured(env)) throw new BirdBuddyError("Bird Buddy isn't set up: set the BIRD_BUDDY_EMAIL and BIRD_BUDDY_PASSWORD Worker secrets");
  const request = client(env, fetchImpl);
  const since = now - RECENT_DAYS * 86_400_000;
  const nodes = [];
  let feeders = [];
  let after = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const me = (await request(FEED, { first: PAGE_SIZE, ...(after ? { after } : {}) }))?.me;
    if (page === 0) feeders = (me?.feeders ?? []).map(feederOf).filter(Boolean);
    const feed = me?.feed;
    const batch = (feed?.edges ?? []).map(e => e?.node).filter(Boolean);
    nodes.push(...batch);
    const oldest = Math.min(...batch.map(n => Date.parse(n.createdAt)).filter(Number.isFinite));
    if (!feed?.pageInfo?.hasNextPage || !feed.pageInfo.endCursor || !(oldest >= since)) break;
    after = feed.pageInfo.endCursor;
  }
  const visits = {};
  for (const v of nodes.map(visitOf)) if (v?.postcard && v.feeder && Date.parse(v.at) >= since) visits[v.feeder.id] = (visits[v.feeder.id] ?? 0) + 1;
  const list = { fetchedAt: now, feeders: feeders.map(f => ({ ...f, visits: visits[f.id] ?? 0 })), birds: birdsFromFeed(nodes, since) };
  await env.HUB_DATA?.put(LIST_KEY, JSON.stringify(list));
  return list;
}

/** The kept list, or null before the first refresh. */
export async function keptBirds(env) {
  return env.HUB_DATA ? env.HUB_DATA.get(LIST_KEY, "json") : null;
}

/** For the cron: refreshes the list when it's older than REFRESH_MS. Returns a line for the log. */
export async function warmBirds(env, { now = Date.now(), fetchImpl = fetch } = {}) {
  if (!birdBuddyConfigured(env) || !env.HUB_DATA) return null;
  const kept = await keptBirds(env);
  // A list kept before v2.30 has no feeders: read it again now rather than in half an hour.
  if (kept && Array.isArray(kept.feeders) && now - kept.fetchedAt < REFRESH_MS) return `Birds: kept (${tally(kept)})`;
  try {
    const list = await refreshBirds(env, { now, fetchImpl });
    await env.HUB_DATA.delete(ERROR_KEY);
    return `Birds: ${tally(list)}`;
  } catch (err) {
    await env.HUB_DATA.put(ERROR_KEY, JSON.stringify({ at: now, error: err.message }));
    return `Birds: refresh failed: ${err.message}`;
  }
}

/** The kept list's named species (a feeder's unnamed visitors aren't a species). */
const namedSpecies = list => (list?.birds ?? []).filter(b => !b.unnamed).length;

/** "3 species this week", "0 species this week, unnamed visitors at 1 feeder". */
function tally(list) {
  const unnamed = (list?.birds ?? []).length - namedSpecies(list);
  return `${namedSpecies(list)} species this week${unnamed ? `, unnamed visitors at ${unnamed} feeder${unnamed > 1 ? "s" : ""}` : ""}`;
}

/**
 * Which house a feeder is at: family.yaml's inputs.bird-buddy.feeders maps a feeder's name
 * (or id) to a house's name (or id) on /household/. Returns the place, or null.
 */
export function placeFor(feeder, houses, places) {
  if (!feeder || !houses) return null;
  const named = houses[feeder.name] ?? houses[feeder.id];
  if (named == null) return null;
  const want = String(named).trim().toLowerCase();
  return (places ?? []).find(p => p.id === named || String(p.name || "").trim().toLowerCase() === want) ?? null;
}

/**
 * For the health check: when the list was last read, the last refresh's error, each feeder
 * with its house, and any names in family.yaml that match no feeder or no house. Null
 * without the account.
 */
export async function birdsHealth(env, { houses = null, places = null } = {}) {
  if (!birdBuddyConfigured(env)) return null;
  const [kept, failed] = env.HUB_DATA ? await Promise.all([keptBirds(env), env.HUB_DATA.get(ERROR_KEY, "json")]) : [null, null];
  // A list kept before v2.30 doesn't know its feeders: say nothing until the next read.
  const known = Array.isArray(kept?.feeders);
  const feeders = known ? kept.feeders : [];
  const unmatched = [];
  for (const [feederName, houseName] of Object.entries(houses ?? {})) {
    const feeder = feeders.find(f => f.name === feederName || f.id === feederName);
    if (known && !feeder) unmatched.push(`feeder "${feederName}" isn't on this Bird Buddy account (it has ${feeders.map(f => `"${f.name}"`).join(", ") || "none"})`);
    else if (feeder && places && !placeFor(feeder, houses, places)) unmatched.push(`house "${houseName}" (for feeder "${feederName}") isn't one of the hub's houses (${places.map(p => `"${p.name}"`).join(", ") || "none"})`);
  }
  return {
    fetchedAt: kept?.fetchedAt ? new Date(kept.fetchedAt).toISOString() : null,
    species: namedSpecies(kept),
    error: failed?.error ?? null,
    feeders: feeders.map(f => ({ name: f.name, house: placeFor(f, houses, places)?.name ?? null })),
    unmatched,
  };
}

// ─── Photos ──────────────────────────────────────────────────────────────────

/** When a Bird Buddy photo link stops working (its Expires=, in seconds), or null. */
export function linkExpires(url) {
  try {
    const q = new URL(url).searchParams;
    const s = Number(q.get("Expires"));
    if (s > 0) return s * 1000;
    const signed = Date.parse((q.get("X-Amz-Date") || "").replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, "$1-$2-$3T$4:$5:$6Z"));
    const life = Number(q.get("X-Amz-Expires"));
    return signed && life ? signed + life * 1000 : null;
  } catch { return null; }
}

/**
 * A photo's type from its first bytes: JPEG, PNG, GIF or WebP, else null. Bird Buddy serves
 * some photos (a postcard's still, a video's thumbnail) as text/plain.
 */
export function sniffImage(bytes) {
  const b = new Uint8Array(bytes.slice(0, 12));
  const at = (i, ...xs) => xs.every((x, k) => b[i + k] === x);
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return "image/png";
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return "image/gif";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}

const findPhoto = (list, id) => list?.birds?.flatMap(b => b.photos).find(p => p.id === id) ?? null;

/**
 * One bird photo (a media id from the kept list) as a Response, cached at the edge for a
 * week. A link that has expired, or that Bird Buddy refuses, is read again once.
 */
export async function birdPhoto(env, photoId, { now = Date.now(), fetchImpl = fetch } = {}) {
  const notFound = () => new Response(JSON.stringify({ error: `No bird photo "${photoId}"` }), { status: 404, headers: { "Content-Type": "application/json" } });
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(photoId || "")) return notFound();
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const key = new Request(`https://family-hub.internal/bird-photo/${photoId}`);
  const hit = cache && (await cache.match(key));
  if (hit) return hit;

  let list = await keptBirds(env);
  let photo = findPhoto(list, photoId);
  const stale = p => { const e = linkExpires(p.url); return e != null && e - 60_000 < now; };
  if ((!photo || stale(photo)) && birdBuddyConfigured(env)) {
    list = await refreshBirds(env, { now, fetchImpl }).catch(() => list);
    photo = findPhoto(list, photoId);
  }
  if (!photo) return notFound();

  let res = await fetchImpl(photo.url, { signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => null);
  if ((!res || !res.ok) && birdBuddyConfigured(env)) {
    list = await refreshBirds(env, { now, fetchImpl }).catch(() => null);
    const again = findPhoto(list, photoId);
    if (again) res = await fetchImpl(again.url, { signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => null);
  }
  if (!res || !res.ok) return notFound();
  const bytes = await res.arrayBuffer();
  if (bytes.byteLength > MAX_PHOTO_BYTES) return notFound();
  const said = res.headers.get("Content-Type") || "";
  const type = /^image\//.test(said) ? said : sniffImage(bytes);
  if (!type) return notFound();
  const out = new Response(bytes, { headers: { "Content-Type": type, "Cache-Control": `private, max-age=${PHOTO_CACHE_SECONDS}` } });
  if (cache) await cache.put(key, new Response(bytes, { headers: { "Content-Type": type, "Cache-Control": `max-age=${PHOTO_CACHE_SECONDS}` } }));
  return out;
}

// ─── Collages ────────────────────────────────────────────────────────────────

export const COLLAGE_PHOTOS = 4;
// Bird Buddy's photos are 3:4 with the bird on a perch at the bottom, so a square cut from the
// bottom loses only the feeder's roof.
const TILE = { width: 640, height: 640, fit: "cover", gravity: "bottom" };
const GAP = 8;
// A 16×16 square of the hub's background color: stretched, it's what the photos are drawn on.
const CANVAS = "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR42mPg4OQhCTGMahjVMHw1AABppB0BNX6h9gAAAABJRU5ErkJggg==";
const canvas = () => new Response(Uint8Array.from(atob(CANVAS), c => c.charCodeAt(0))).body;

/** True when the Worker can draw collages: an Images binding named IMAGES in wrangler.jsonc. */
export const canCollage = env => typeof env?.IMAGES?.input === "function";

/**
 * Photos (byte streams) as one JPEG Response, drawn by Cloudflare Images: four in a 2×2 grid,
 * fewer in a row. Changing how it looks? Change COLLAGE_LAYOUT too, so no cache keeps the old one.
 */
export const COLLAGE_LAYOUT = "grid";
export async function composeCollage(images, photos) {
  const across = photos.length === 4 ? 2 : photos.length;
  const size = (n, tile) => n * tile + (n - 1) * GAP;
  let out = images.input(canvas()).transform({ width: size(across, TILE.width), height: size(Math.ceil(photos.length / across), TILE.height), fit: "cover" });
  photos.forEach((photo, i) => {
    out = out.draw(images.input(photo).transform(TILE), { top: Math.floor(i / across) * (TILE.height + GAP), left: (i % across) * (TILE.width + GAP) });
  });
  return (await out.output({ format: "image/jpeg", quality: 82 })).response();
}

/**
 * A collage of photos (their ids, joined with ".") as one picture, cached at the edge for a
 * week. A photo that can't be read is left out; if Images fails, the first photo stands in.
 */
export async function birdCollage(env, key, opts = {}) {
  const ids = String(key).split(".").slice(0, COLLAGE_PHOTOS);
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheKey = new Request(`https://family-hub.internal/bird-collage/${COLLAGE_LAYOUT}/${encodeURIComponent(ids.join("."))}`);
  const hit = cache && (await cache.match(cacheKey));
  if (hit) return hit;
  // One at a time: an expired link reads the whole list again, which then has every photo's new link.
  const found = [];
  for (const id of ids) {
    const res = await birdPhoto(env, id, opts);
    if (res.ok) found.push(res);
  }
  if (!found.length) return birdPhoto(env, ids[0], opts);
  if (found.length === 1 || !canCollage(env)) return found[0];
  const spare = found[0].clone();
  try {
    const bytes = await (await composeCollage(env.IMAGES, found.map(r => r.body))).arrayBuffer();
    const answer = scope => new Response(bytes, { headers: { "Content-Type": "image/jpeg", "Cache-Control": `${scope}max-age=${PHOTO_CACHE_SECONDS}` } });
    // With a photo missing, don't keep it: the next request may have them all.
    if (found.length < ids.length) return new Response(bytes, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store" } });
    if (cache) await cache.put(cacheKey, answer(""));
    return answer("private, ");
  } catch (err) {
    console.log(`Birds: collage failed: ${err.message}`);
    return new Response(spare.body, { headers: { "Content-Type": spare.headers.get("Content-Type"), "Cache-Control": "no-store" } });
  }
}
