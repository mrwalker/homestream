/**
 * Published hub data (plan, family, strava, games, events), stored in the HUB_DATA KV namespace.
 *
 * The pipeline publishes each kind with an authenticated PUT. The Worker validates
 * it before storing, so a malformed plan can never reach the page. The page loads
 * everything with one synchronous <script src="/api/data.js">, which sets the same
 * window globals the old static data files did.
 *
 *   PUT /api/data/:kind   Authorization: Bearer <PUBLISH_TOKEN>, JSON body
 *                         → 200 { ok, kind, bytes, publishedAt }
 *                         → 400 { error, errors: ["plan.days[2].date: expected YYYY-MM-DD, got \"Nov 20\""] }
 *   GET /api/data/:kind   → { kind, publishedAt, data }   (404 if never published)
 *   /api/data/uploads…    pictures sent from games' apps, for the publisher (game-uploads.js)
 *   GET /api/data.js      → window.PLAN_DATA = …; window.FAMILY_DATA = …; window.STRAVA_DATA = …;
 *
 * Each PUT keeps the previous value at data:<kind>:prev for manual rollback.
 */

import { mergePlanShopping } from "./grocery.js";
import { albumKey } from "./photos.js";
import { handlePublisherUploads } from "./game-uploads.js";
import { ensureSchema } from "./db/migrations.js";

const MAX_BYTES = 1_000_000;

export const DATA_KINDS = {
  plan:   { global: "PLAN_DATA",   validate: validatePlan },
  family: { global: "FAMILY_DATA", validate: validateFamily },
  strava: { global: "STRAVA_DATA", validate: validateStrava },
  // Games publish their own cards (components/games.js); not on the page's data.js, since a
  // game's app data can be large. Pages read it from GET /api/data/games.
  games:  { global: null,          validate: validateGames },
  // Fixture calendar events for a demo hub (demo.js). Read only when hub.demo is on.
  events: { global: null,          validate: validateEvents },
};

const key = kind => `data:${kind}`;

/** Returns a Response for /api/data… paths, or null if the path isn't ours. */
export async function handleDataApi(request, env) {
  const url = new URL(request.url);

  if (url.pathname === "/api/data.js") {
    if (request.method !== "GET" && request.method !== "HEAD") return text("Method not allowed", 405);
    return dataScript(env);
  }

  if (/^\/api\/data\/uploads(\/|$)/.test(url.pathname)) {
    const authorized = !!env.PUBLISH_TOKEN && timingSafeEqual(request.headers.get("Authorization") || "", `Bearer ${env.PUBLISH_TOKEN}`);
    if (authorized && env.HUB_DB) await ensureSchema(env.HUB_DB);
    return handlePublisherUploads(request, env, url.pathname, Date.now(), { authorized, db: env.HUB_DB ?? null });
  }

  const m = url.pathname.match(/^\/api\/data\/([a-z]+)$/);
  if (!m) return null;
  const kind = m[1];
  if (!DATA_KINDS[kind]) {
    return json({ error: `Unknown kind "${kind}". Expected one of: ${Object.keys(DATA_KINDS).join(", ")}` }, 404);
  }
  if (!env.HUB_DATA) return json({ error: "HUB_DATA KV binding not configured" }, 503);

  if (request.method === "PUT") return putData(request, env, kind);
  if (request.method === "GET") {
    const { value, metadata } = await env.HUB_DATA.getWithMetadata(key(kind), "json");
    if (value == null) return json({ error: `No ${kind} data has been published yet` }, 404);
    return json({ kind, publishedAt: metadata?.publishedAt ?? null, data: forPages(kind, value) });
  }
  return text("Method not allowed", 405);
}

async function putData(request, env, kind) {
  if (!env.PUBLISH_TOKEN) return json({ error: "PUBLISH_TOKEN secret not configured on the Worker" }, 503);
  const auth = request.headers.get("Authorization") || "";
  if (!timingSafeEqual(auth, `Bearer ${env.PUBLISH_TOKEN}`)) {
    return json({ error: "Missing or wrong publish token (Authorization: Bearer …)" }, 401);
  }

  const body = await request.text();
  if (body.length > MAX_BYTES) {
    return json({ error: `Body is ${body.length} bytes; the limit is ${MAX_BYTES}` }, 413);
  }
  let data;
  try {
    data = JSON.parse(body);
  } catch (e) {
    return json({ error: `Body is not valid JSON: ${e.message}` }, 400);
  }

  const errors = [];
  DATA_KINDS[kind].validate(data, kind, errors);
  if (errors.length) {
    return json({ error: `${kind} failed validation (${errors.length} problem(s))`, errors: errors.slice(0, 50) }, 400);
  }

  const publishedAt = new Date().toISOString();
  const prev = await env.HUB_DATA.getWithMetadata(key(kind), "text");
  if (prev.value != null) {
    await env.HUB_DATA.put(`${key(kind)}:prev`, prev.value, { metadata: prev.metadata ?? {} });
  }
  await env.HUB_DATA.put(key(kind), body, { metadata: { publishedAt, bytes: body.length } });
  // The plan's shopping items join the shared grocery list. A failure here
  // shouldn't fail the publish: the plan itself is stored.
  let groceryAdded;
  if (kind === "plan") {
    try { groceryAdded = await mergePlanShopping(env, data.shoppingList); } catch (e) { console.error("grocery merge:", e.message); }
  }
  return json({ ok: true, kind, bytes: body.length, publishedAt, ...(groceryAdded != null ? { groceryAdded } : {}) });
}

async function dataScript(env) {
  const parts = ["// Published hub data (see data-api.js)"];
  for (const [kind, { global }] of Object.entries(DATA_KINDS)) {
    if (!global) continue;
    const raw = env.HUB_DATA ? await env.HUB_DATA.get(key(kind), "json") : null;
    const stored = raw == null ? null : JSON.stringify(forPages(kind, raw));
    // JSON is valid JS; escape "</" so the payload can't close a <script> element.
    parts.push(stored != null
      ? `window.${global} = ${stored.replace(/<\//g, "<\\/")};`
      : `// ${kind}: no data published yet`);
  }
  return new Response(parts.join("\n"), {
    headers: { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-store" },
  });
}

/**
 * What pages may see of published data: everything but trips' album links,
 * which stay on the server like the family album's (screens get the photos
 * through /api/stream).
 */
function forPages(kind, value) {
  if (kind !== "family" || !Array.isArray(value?.trips)) return value;
  return { ...value, trips: value.trips.map(t => {
    if (!t || typeof t !== "object" || !("album" in t)) return t;
    const { album, ...rest } = t;
    return { ...rest, hasAlbum: true };
  }) };
}

// ─── Validation ───────────────────────────────────────────────────────────────
// Errors read as "<path>: <problem>" so whoever wrote the data can fix it
// without reading this code.

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function typeName(v) {
  return v === null ? "null" : Array.isArray(v) ? "array" : typeof v;
}
function show(v) {
  const s = JSON.stringify(v);
  return s === undefined ? String(v) : s.length > 40 ? s.slice(0, 37) + "..." : s;
}
function isObj(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function need(errors, v, path, type, { optional = false } = {}) {
  if (v === undefined) {
    if (!optional) errors.push(`${path}: required ${type} is missing`);
    return false;
  }
  const actual = typeName(v);
  if (actual !== type) {
    errors.push(`${path}: expected ${type}, got ${actual} ${show(v)}`);
    return false;
  }
  return true;
}
function needDate(errors, v, path, opts) {
  if (need(errors, v, path, "string", opts) && !DATE_RE.test(v)) {
    errors.push(`${path}: expected YYYY-MM-DD, got ${show(v)}`);
  }
}
function needEnum(errors, v, path, allowed) {
  if (need(errors, v, path, "string") && !allowed.includes(v)) {
    errors.push(`${path}: expected one of ${allowed.join("|")}, got ${show(v)}`);
  }
}
function eachObj(errors, arr, path, fn, { optional = true } = {}) {
  if (!need(errors, arr, path, "array", { optional })) return;
  arr.forEach((item, i) => {
    const p = `${path}[${i}]`;
    if (isObj(item)) fn(item, p);
    else errors.push(`${p}: expected object, got ${typeName(item)} ${show(item)}`);
  });
}

function validatePlan(d, path, errors) {
  if (!isObj(d)) return errors.push(`${path}: expected object, got ${typeName(d)}`);
  need(errors, d.generatedAt, `${path}.generatedAt`, "string", { optional: true });
  needDate(errors, d.weekStarting, `${path}.weekStarting`);
  need(errors, d.summary, `${path}.summary`, "string");
  eachObj(errors, d.days, `${path}.days`, (day, p) => {
    needDate(errors, day.date, `${p}.date`);
    need(errors, day.notes, `${p}.notes`, "string", { optional: true });
    need(errors, day.logistics, `${p}.logistics`, "string", { optional: true });
  }, { optional: false });
  eachObj(errors, d.actionItems, `${path}.actionItems`, (a, p) => {
    need(errors, a.description, `${p}.description`, "string");
    needEnum(errors, a.priority, `${p}.priority`, ["high", "medium", "low"]);
    need(errors, a.assignedTo, `${p}.assignedTo`, "string", { optional: true });
    needDate(errors, a.dueDate, `${p}.dueDate`, { optional: true });
  });
  eachObj(errors, d.flags, `${path}.flags`, (f, p) => {
    needEnum(errors, f.severity, `${p}.severity`, ["info", "warning", "urgent"]);
    need(errors, f.message, `${p}.message`, "string");
  });
  eachObj(errors, d.enrichedEvents, `${path}.enrichedEvents`, (e, p) => {
    need(errors, e.id, `${p}.id`, "string");
  });
  eachObj(errors, d.shoppingList, `${path}.shoppingList`, () => {});
}

function validateFamily(d, path, errors) {
  if (!isObj(d)) return errors.push(`${path}: expected object, got ${typeName(d)}`);
  eachObj(errors, d.trips, `${path}.trips`, (t, p) => {
    need(errors, t.id, `${p}.id`, "string");
    need(errors, t.name, `${p}.name`, "string");
    needDate(errors, t.startDate, `${p}.startDate`);
    needDate(errors, t.endDate, `${p}.endDate`);
    if (t.album != null && !albumKey(t.album)) {
      errors.push(`${p}.album: expected an iCloud shared album link (https://photos.icloud.com/shared/album/… or https://www.icloud.com/sharedalbum/#…), got ${show(t.album)}`);
    }
  }, { optional: false });
  eachObj(errors, d.escapeRooms, `${path}.escapeRooms`, () => {});
  eachObj(errors, d.movies, `${path}.movies`, () => {});
}

function validateEvents(d, path, errors) {
  if (!isObj(d)) return errors.push(`${path}: expected object, got ${typeName(d)}`);
  if (!need(errors, d.events, `${path}.events`, "array")) return;
  d.events.forEach((e, i) => {
    const at = `${path}.events[${i}]`;
    if (!isObj(e)) return errors.push(`${at}: expected object, got ${typeName(e)}`);
    if (typeof e.title !== "string" || !e.title.trim()) errors.push(`${at}.title: required`);
    if (!Array.isArray(e.members) || !e.members.length || e.members.some(m => typeof m !== "string")) errors.push(`${at}.members: expected a list of member ids`);
    if (!Number.isInteger(e.day) || e.day < -30 || e.day > 90) errors.push(`${at}.day: expected a whole number of days from today, -30 to 90, got ${JSON.stringify(e.day)}`);
    if (e.time != null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(e.time))) errors.push(`${at}.time: expected "HH:MM" (24-hour), got ${JSON.stringify(e.time)}`);
    if (e.minutes != null && (!Number.isInteger(e.minutes) || e.minutes < 1 || e.minutes > 1440)) errors.push(`${at}.minutes: expected 1 to 1440, got ${JSON.stringify(e.minutes)}`);
    if (e.location != null && typeof e.location !== "string") errors.push(`${at}.location: expected text`);
  });
}

function validateStrava(d, path, errors) {
  if (!isObj(d)) return errors.push(`${path}: expected object, got ${typeName(d)}`);
  if (!need(errors, d.members, `${path}.members`, "object")) return;
  for (const [m, list] of Object.entries(d.members)) {
    need(errors, list, `${path}.members.${m}`, "array");
  }
}

const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const MAX_GAMES = 20, MAX_CARDS = 100, MAX_LINES = 8, MAX_BARS = 3;
const BAR_TONES = ["good", "meh", "bad", "info"];

function validateGames(d, path, errors) {
  if (!isObj(d)) return errors.push(`${path}: expected object, got ${typeName(d)}`);
  if (!need(errors, d.games, `${path}.games`, "array")) return;
  if (d.games.length > MAX_GAMES) errors.push(`${path}.games: at most ${MAX_GAMES} games`);
  const str = (v, p, max, required = false) => {
    if (v == null) { if (required) errors.push(`${p}: required`); return; }
    if (typeof v !== "string") return errors.push(`${p}: expected string, got ${typeName(v)}`);
    if (required && !v.trim()) errors.push(`${p}: required`);
    if (v.length > max) errors.push(`${p}: at most ${max} characters`);
  };
  const link = (v, p, relativeOk) => {
    if (v == null) return;
    if (typeof v !== "string" || !(/^https:\/\//.test(v) || (relativeOk && /^\/[^/]/.test(v))))
      errors.push(`${p}: ${relativeOk ? "a path on the hub (/…) or an https:// link" : "an https:// link"}`);
  };
  const ids = new Set();
  d.games.forEach((g, i) => {
    const gp = `${path}.games[${i}]`;
    if (!isObj(g)) return errors.push(`${gp}: expected object, got ${typeName(g)}`);
    if (typeof g.id !== "string" || !ID_RE.test(g.id)) errors.push(`${gp}.id: a kebab-case id, like "chess-club"`);
    else if (ids.has(g.id)) errors.push(`${gp}.id: "${g.id}" is used twice`);
    else ids.add(g.id);
    str(g.name, `${gp}.name`, 60, true);
    str(g.emoji, `${gp}.emoji`, 16);
    link(g.url, `${gp}.url`, true);
    if (g.app != null && !isObj(g.app)) errors.push(`${gp}.app: expected object, got ${typeName(g.app)}`);
    if (!need(errors, g.cards, `${gp}.cards`, "array")) return;
    if (g.cards.length > MAX_CARDS) errors.push(`${gp}.cards: at most ${MAX_CARDS} cards`);
    const cardIds = new Set();
    g.cards.forEach((c, j) => {
      const cp = `${gp}.cards[${j}]`;
      if (!isObj(c)) return errors.push(`${cp}: expected object, got ${typeName(c)}`);
      if (typeof c.id !== "string" || !ID_RE.test(c.id)) errors.push(`${cp}.id: a kebab-case id, like "event-week-4"`);
      else if (cardIds.has(c.id)) errors.push(`${cp}.id: "${c.id}" is used twice in this game`);
      else cardIds.add(c.id);
      str(c.kicker, `${cp}.kicker`, 40);
      str(c.group, `${cp}.group`, 40);
      str(c.headline, `${cp}.headline`, 80, true);
      str(c.detail, `${cp}.detail`, 160);
      str(c.emoji, `${cp}.emoji`, 16);
      link(c.imageUrl, `${cp}.imageUrl`, false);
      if (c.art != null && typeof c.art !== "boolean") errors.push(`${cp}.art: true or false`);
      if (c.lines != null) {
        if (!Array.isArray(c.lines)) errors.push(`${cp}.lines: expected array, got ${typeName(c.lines)}`);
        else {
          if (c.lines.length > MAX_LINES) errors.push(`${cp}.lines: at most ${MAX_LINES}`);
          c.lines.forEach((l, k) => str(l, `${cp}.lines[${k}]`, 120, true));
        }
      }
      if (c.bars != null) {
        if (!Array.isArray(c.bars)) errors.push(`${cp}.bars: expected array, got ${typeName(c.bars)}`);
        else {
          if (c.bars.length > MAX_BARS) errors.push(`${cp}.bars: at most ${MAX_BARS}`);
          const share = x => typeof x === "number" && x >= 0 && x <= 1;
          c.bars.forEach((b, k) => {
            const bp = `${cp}.bars[${k}]`;
            if (!isObj(b)) return errors.push(`${bp}: expected object, got ${typeName(b)}`);
            str(b.label, `${bp}.label`, 60, true);
            if (!share(b.value)) errors.push(`${bp}.value: a share from 0 to 1`);
            for (const f of ["now", "mark"]) if (b[f] != null && !share(b[f])) errors.push(`${bp}.${f}: a share from 0 to 1`);
            if (b.tone != null && !BAR_TONES.includes(b.tone)) errors.push(`${bp}.tone: one of ${BAR_TONES.join(", ")}`);
          });
        }
      }
      for (const k of ["from", "until"])
        if (c[k] != null && !(typeof c[k] === "string" && DATE_RE.test(c[k]))) errors.push(`${cp}.${k}: YYYY-MM-DD`);
    });
  });
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

export function timingSafeEqual(a, b) {
  const enc = new TextEncoder();
  const x = enc.encode(a), y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}
function text(body, status) {
  return new Response(body, { status });
}
