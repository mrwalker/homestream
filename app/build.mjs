#!/usr/bin/env node
/**
 * Builds a family's hub from its repo (run from that repo's root):
 *
 *   workspace/family.yaml        members (+ color, shortName), inputs, stream, outputs,
 *                                hub.title, hub.shortTitle, hub.guests, hub.tripApps, hub.access, hub.householdCalendar, hub.demo,
 *                                hub.agent
 *                                (and the older hub.photos and hub.groceryEmailUrl)
 *   workspace/members/<id>.yaml  calendarIds, email, slack
 *     → .generated/hub-config.json   imported by the family's worker.js (never served)
 *
 *   homestream/app/public/    the hub page, the grocery app, and the shared trip-app engine
 *   <trip dir>/ for each tripApp the family's trip pages
 *   public/ (optional)           extra static files, or overrides of the above
 *     → .generated/site/             the Worker's static assets, with the home-screen
 *                                    manifest.webmanifest named for the family, and the
 *                                    grocery app's service worker stamped with this build
 *
 * With --check (family-hub check), it validates and summarizes without writing.
 *
 * Run it as the wrangler build.command, so it runs before every dev/deploy:
 *   "build": { "command": "node node_modules/homestream/app/build.mjs" }
 * Fails with "<file>: <path>: <problem>" lines if the workspace is inconsistent.
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, cpSync } from "node:fs";
import { dirname, join } from "node:path";
import { runInNewContext } from "node:vm";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";
import { albumKey } from "./worker/photos.js";
import { COMPONENT_IDS, canonical, canonicalList, canonicalKeys } from "./worker/components/index.js";
import { OUTPUT_DEFAULTS } from "./worker/stream.js";

const root = process.cwd();                                        // the family's repo
const toolkitPublic = join(dirname(fileURLToPath(import.meta.url)), "public");
const ws = (...p) => join(root, "workspace", ...p);
const GENERATED = join(root, ".generated");
const OUT = join(GENERATED, "hub-config.json");
const SITE = join(GENERATED, "site");

const errors = [];
const fail = (file, path, problem) => errors.push(`${file}: ${path}: ${problem}`);

function load(file) {
  const p = ws(file);
  if (!existsSync(p)) {
    fail(file, "(file)", "not found");
    return {};
  }
  try {
    return yaml.load(readFileSync(p, "utf8")) ?? {};
  } catch (e) {
    fail(file, "(file)", `invalid YAML: ${e.message.split("\n")[0]}`);
    return {};
  }
}

const ID_RE = /^[a-z0-9-]+$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const strings = v => (Array.isArray(v) ? v.filter(x => typeof x === "string") : []);
// Chat ids. Slack's have a known shape: a channel is C… (or G…), a person U… (or W…).
// Other chat apps (hub.agent.chat) write theirs differently: Discord's are long numbers,
// WhatsApp's look like 1203…@g.us, Telegram's can start with a minus.
const CHAT_ID_RE = /^[A-Za-z0-9@._:+-]{3,128}$/;
let CHAT_CHANNEL_RE = /^[CG][A-Z0-9]{5,19}$/;
let CHAT_PERSON_RE = /^[UW][A-Z0-9]{5,19}$/;
// Chat id → who that is, for the assistant's log (hub.agent); and the same by name,
// for an assistant that only knows what someone is called.
const chatPeople = {};
const chatNames = {};
const chatName = (who, ...names) => {
  for (const n of names) if (typeof n === "string" && n.trim()) chatNames[n.trim().toLowerCase()] ??= who;
};
function chatId(file, at, v, who) {
  if (v == null) return;
  if (typeof v !== "string" || !CHAT_PERSON_RE.test(v)) return fail(file, at, `expected the person's chat member id (${chatExample.person}), got ${JSON.stringify(v)}`);
  if (chatPeople[v]) return fail(file, at, `${v} is also ${chatPeople[v].id}'s`);
  chatPeople[v] = who;
}

const family = load("family.yaml");
const hub = family.hub ?? {};
// hub.agent.chat: the chat app the assistant is in (docs/assistant.md). Slack unless it says.
const CHAT = typeof hub.agent?.chat === "string" && hub.agent.chat.trim() ? hub.agent.chat.trim().toLowerCase() : "slack";
if (CHAT !== "slack") CHAT_CHANNEL_RE = CHAT_PERSON_RE = CHAT_ID_RE;
const chatExample = CHAT === "slack" ? { person: "U0123ABCD", channel: "C0123ABCD" } : { person: "their id in the chat app", channel: "the channel's id in the chat app" };
const memberIds = new Set();

const members = (Array.isArray(family.members) ? family.members : []).map((m, i) => {
  const at = `members[${i}]`;
  if (!ID_RE.test(m?.id ?? "")) fail("family.yaml", `${at}.id`, `expected a lowercase id, got ${JSON.stringify(m?.id)}`);
  if (!COLOR_RE.test(m?.color ?? "")) fail("family.yaml", `${at}.color`, `expected a #rrggbb color, got ${JSON.stringify(m?.color)}`);
  memberIds.add(m.id);
  const profile = load(`members/${m.id}.yaml`);
  const calendars = strings(profile.calendarIds);
  const emails = [...new Set([profile.email, ...calendars].filter(e => typeof e === "string" && e.includes("@")))]
    .map(e => e.toLowerCase());
  // Anyone not marked a child is an adult: adults manage household records.
  const role = m.role === "child" ? "child" : "adult";
  const who = { id: m.id, role, name: m.shortName || m.name };
  // chat: their id in the family's chat app. slack: is its older name, still read.
  chatId(`members/${m.id}.yaml`, profile.chat != null ? "chat" : "slack", profile.chat ?? profile.slack, who);
  chatName(who, m.id, m.shortName, m.name, profile.displayName, profile.name);
  return { id: m.id, name: m.shortName || m.name, color: m.color, role, calendars, emails };
});
if (!members.length) fail("family.yaml", "members", "no members listed");
const inputs = objectAt(family.inputs, "inputs");
const outputs = objectAt(family.outputs, "outputs");

// The photo album and grocery email moved from hub: to inputs: and outputs: in v0.7.
const album = inputs["icloud-album"]?.album ?? hub.photos?.icloudAlbum;
const albumAt = inputs["icloud-album"]?.album != null ? "inputs.icloud-album.album" : "hub.photos.icloudAlbum";
if (inputs["icloud-album"] && inputs["icloud-album"].album == null) fail("family.yaml", "inputs.icloud-album.album", "required (the shared album's link)");
if (album != null && !albumKey(album)) {
  fail("family.yaml", albumAt, "expected an iCloud shared album link (https://photos.icloud.com/shared/album/… or https://www.icloud.com/sharedalbum/#…)");
}
const groceryEmailUrl = outputs["grocery-email"]?.url ?? hub.groceryEmailUrl;
const groceryAt = outputs["grocery-email"]?.url != null ? "outputs.grocery-email.url" : "hub.groceryEmailUrl";
if (outputs["grocery-email"] && outputs["grocery-email"].url == null) fail("family.yaml", "outputs.grocery-email.url", "required (the Apps Script web app's URL)");
if (groceryEmailUrl != null && !/^https:\/\//.test(String(groceryEmailUrl))) fail("family.yaml", groceryAt, "expected an https:// URL");

// The Bird Buddy feeders' houses: feeder name (as in the app) → a house's name on /household/.
const birdBuddy = inputs["bird-buddy"];
const birdFeeders = {};
if (birdBuddy != null && !isObj(birdBuddy)) fail("family.yaml", "inputs.bird-buddy", "expected a map, like {} or { feeders: { \"Backyard\": \"Home\" } }");
else if (birdBuddy) {
  for (const k of Object.keys(birdBuddy)) if (k !== "feeders") fail("family.yaml", `inputs.bird-buddy.${k}`, "unknown setting. Expected feeders");
  if (birdBuddy.feeders != null) {
    if (!isObj(birdBuddy.feeders)) fail("family.yaml", "inputs.bird-buddy.feeders", "expected a map of a feeder's name (as in the Bird Buddy app) to a house's name on /household/");
    else for (const [f, h] of Object.entries(birdBuddy.feeders)) {
      if (typeof h !== "string" || !h.trim()) fail("family.yaml", `inputs.bird-buddy.feeders.${f}`, "expected a house's name on /household/");
      else birdFeeders[f] = h.trim();
    }
  }
}

// Inputs: the built-in ones, or a family's own module in integrations/inputs/<id>/.
const KNOWN_INPUTS = ["google-calendar", "icloud-album", "trips", "trip-apps", "grocery", "escape-rooms", "movies", "notes", "apple-reminders", "strava", "bird-buddy"];
for (const id of Object.keys(inputs)) {
  if (!KNOWN_INPUTS.includes(id) && !existsSync(join(root, "integrations", "inputs", id))) {
    fail("family.yaml", `inputs.${id}`, `unknown input. Known: ${KNOWN_INPUTS.join(", ")}`);
  }
}

// Outputs: screens (which can have a stream of their own) and pushes.
const SCREENS = Object.keys(OUTPUT_DEFAULTS);
const PUSHES = ["google-calendar", "grocery-email"];
const outputStreams = {};
for (const [id, o] of Object.entries(outputs)) {
  if (SCREENS.includes(id)) {
    if (o?.stream != null) outputStreams[id] = { stream: checkStream(o.stream, `outputs.${id}.stream`) };
  } else if (PUSHES.includes(id) || existsSync(join(root, "integrations", "outputs", id))) {
    if (o?.stream != null) fail("family.yaml", `outputs.${id}.stream`, "only screens have a stream");
  } else {
    fail("family.yaml", `outputs.${id}`, `unknown output. Screens: ${SCREENS.join(", ")}. Pushes: ${PUSHES.join(", ")}`);
  }
}
const stream = family.stream == null ? {} : checkStream(family.stream, "stream");

/** Validates a stream: section (docs/stream.md) and returns it. */
function checkStream(st, at) {
  if (!isObj(st)) { fail("family.yaml", at, "expected a map (components, dwell, photosBetween, max)"); return {}; }
  const out = {};
  for (const k of Object.keys(st)) {
    if (!["components", "dwell", "photosBetween", "max"].includes(k)) fail("family.yaml", `${at}.${k}`, "unknown setting. Expected components, dwell, photosBetween, or max");
  }
  if (st.components != null) {
    if (!Array.isArray(st.components) || !st.components.length) fail("family.yaml", `${at}.components`, "expected a list of components");
    else {
      st.components.forEach((c, i) => {
        if (!COMPONENT_IDS.includes(canonical(c))) fail("family.yaml", `${at}.components[${i}]`, `unknown component ${JSON.stringify(c)}. Known: ${COMPONENT_IDS.join(", ")}`);
      });
      // pets and house (before v2.24) are the portraits now; a list naming both keeps one.
      out.components = canonicalList(st.components);
    }
  }
  const seconds = (v, p) => {
    if (typeof v !== "number" || !(v >= 3 && v <= 3600)) { fail("family.yaml", p, `expected seconds between 3 and 3600, got ${JSON.stringify(v)}`); return false; }
    return true;
  };
  if (st.dwell != null) {
    if (typeof st.dwell === "number") { if (seconds(st.dwell, `${at}.dwell`)) out.dwell = st.dwell; }
    else if (isObj(st.dwell)) {
      for (const [k, v] of Object.entries(st.dwell)) {
        if (k !== "default" && !COMPONENT_IDS.includes(canonical(k))) fail("family.yaml", `${at}.dwell.${k}`, `expected "default" or a component`);
        else seconds(v, `${at}.dwell.${k}`);
      }
      out.dwell = canonicalKeys(st.dwell);
    } else fail("family.yaml", `${at}.dwell`, "expected seconds, or a map of component to seconds");
  }
  if (st.photosBetween != null) {
    if (!Number.isInteger(st.photosBetween) || st.photosBetween < 0 || st.photosBetween > 10) fail("family.yaml", `${at}.photosBetween`, `expected a whole number from 0 to 10, got ${JSON.stringify(st.photosBetween)}`);
    else out.photosBetween = st.photosBetween;
  }
  if (st.max != null) {
    if (!isObj(st.max)) fail("family.yaml", `${at}.max`, "expected a map of component to a number of cards");
    else {
      for (const [k, v] of Object.entries(st.max)) {
        if (!COMPONENT_IDS.includes(canonical(k))) fail("family.yaml", `${at}.max.${k}`, "unknown component");
        else if (!Number.isInteger(v) || v < 1) fail("family.yaml", `${at}.max.${k}`, `expected a whole number of cards, got ${JSON.stringify(v)}`);
      }
      out.max = canonicalKeys(st.max);
    }
  }
  return out;
}

function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
function objectAt(v, at) {
  if (v == null) return {};
  if (!isObj(v)) { fail("family.yaml", at, "expected a map of ids to their settings"); return {}; }
  // `id: {}` and a bare `id:` both mean "on, with no settings".
  return Object.fromEntries(Object.entries(v).map(([k, o]) => [k, o ?? {}]));
}

// hub.shortTitle: the name under the hub's icon on a phone's home screen.
if (hub.shortTitle != null && (typeof hub.shortTitle !== "string" || !hub.shortTitle.trim())) {
  fail("family.yaml", "hub.shortTitle", "expected a short name, like \"Rivera Hub\"");
}

// hub.demo: a public, read-only showcase of a (made-up) family: fixture calendar, one
// viewer, every write refused. docs/workspace.md#demo-mode.
if (hub.demo != null && typeof hub.demo !== "boolean") fail("family.yaml", "hub.demo", "expected true or false");
const demo = hub.demo === true;

// hub.access: what the Worker needs to check a Cloudflare Access sign-in itself,
// before it lets anyone change household records (docs/workspace.md).
let access = null;
if (hub.access != null) {
  const a = hub.access;
  if (!isObj(a)) fail("family.yaml", "hub.access", "expected a map with teamDomain and aud");
  else {
    const teamDomain = String(a.teamDomain ?? "").trim().toLowerCase().replace(/^https:\/\//, "").replace(/\/+$/, "");
    if (!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(teamDomain)) fail("family.yaml", "hub.access.teamDomain", `expected "<team>.cloudflareaccess.com", got ${JSON.stringify(a.teamDomain)}`);
    if (!/^[0-9a-f]{32,128}$/.test(String(a.aud ?? ""))) fail("family.yaml", "hub.access.aud", "expected the Access application's audience (AUD) tag, a long hex string");
    access = { teamDomain, aud: String(a.aud) };
  }
}

// hub.householdCalendar: the Google Calendar booked household appointments go on.
const householdCalendar = hub.householdCalendar == null ? null : String(hub.householdCalendar).trim();
if (householdCalendar != null && !/^[^\s@]+@[^\s@]+$/.test(householdCalendar)) {
  fail("family.yaml", "hub.householdCalendar", "expected a Google Calendar ID (Calendar settings → Integrate calendar), like \"abc123@group.calendar.google.com\"");
}

const guests = Object.entries(hub.guests ?? {}).map(([id, g]) => {
  if (!ID_RE.test(id)) fail("family.yaml", `hub.guests.${id}`, "expected a lowercase id");
  if (memberIds.has(id)) fail("family.yaml", `hub.guests.${id}`, "is also a family member");
  if (g?.email != null && !String(g.email).includes("@")) fail("family.yaml", `hub.guests.${id}.email`, "not an email address");
  const who = { id, role: "guest", name: typeof g?.name === "string" ? g.name : id.replace(/(^|-)([a-z])/g, (_, s, c) => `${s ? " " : ""}${c.toUpperCase()}`) };
  chatId("family.yaml", `hub.guests.${id}.${g?.chat != null ? "chat" : "slack"}`, g?.chat ?? g?.slack, who);
  chatName(who, id, g?.name);
  return { id, email: g?.email ? String(g.email).toLowerCase() : null };
});
const guestIds = new Set(guests.map(g => g.id));

const tripApps = (Array.isArray(hub.tripApps) ? hub.tripApps : []).map((t, i) => {
  const at = `hub.tripApps[${i}]`;
  if (typeof t?.trip !== "string") fail("family.yaml", `${at}.trip`, "required (the trip's id: on /household/ › Trips, or in trips.yaml)");
  if (!/^\/[a-z0-9-]+\/$/.test(t?.path ?? "")) fail("family.yaml", `${at}.path`, `expected "/<dir>/", got ${JSON.stringify(t?.path)}`);
  if (["/trip-app/", "/api/", "/household/", "/grocery/", "/play/", "/house/", "/vehicles/", "/icons/"].includes(t?.path)) fail("family.yaml", `${at}.path`, `${t.path} is reserved by the hub`);
  if (!ID_RE.test(t?.appId ?? "")) fail("family.yaml", `${at}.appId`, "expected a lowercase id");
  else if (t.appId.length > 40) fail("family.yaml", `${at}.appId`, "longer than 40 characters");
  const extra = strings(t?.guests);
  for (const g of extra) if (!guestIds.has(g)) fail("family.yaml", `${at}.guests`, `"${g}" is not listed under hub.guests`);
  if (t?.path && !existsSync(join(root, t.path, "index.html"))) fail("family.yaml", `${at}.path`, `no ${t.path}index.html in the repo`);
  const summary = t?.path ? tripSummary(t.path, at) : null;
  return { trip: t.trip, path: t.path, appId: t.appId, players: [...memberIds, ...extra], summary };
});

/**
 * What screens outside the trip app (the Roku screensaver, widgets) need from a
 * trip's trip-data.js: title, dates, hero photo, people, and the quest scoring
 * table. The file sets window.TRIP; it runs here in an empty sandbox.
 */
function tripSummary(path, at) {
  const file = join(root, path, "trip-data.js");
  if (!existsSync(file)) return null;
  let T;
  try {
    const window = {};
    runInNewContext(readFileSync(file, "utf8"), { window }, { filename: file, timeout: 1000 });
    T = window.TRIP;
  } catch (err) {
    fail(`${path}trip-data.js`, "", `couldn't run it: ${err.message}`);
    return null;
  }
  if (!T || typeof T !== "object") { fail(`${path}trip-data.js`, "", "doesn't set window.TRIP"); return null; }
  const str = v => (typeof v === "string" ? v : null);
  // A plan item's `who` names members or groups (T.groups); this gives member ids.
  const tripMembers = new Set((T.members ?? []).map(m => m.id));
  const groups = new Map((T.groups ?? []).map(g => [g.id, strings(g.members)]));
  for (const [g, ms] of groups) for (const m of ms)
    if (!tripMembers.has(m)) fail(`${path}trip-data.js`, `groups.${g}`, `"${m}" is not one of its members`);
  const whoIds = (who, where) => [...new Set(strings(who).flatMap(w => {
    if (groups.has(w)) return groups.get(w);
    if (tripMembers.has(w)) return [w];
    fail(`${path}trip-data.js`, where, `who: "${w}" is neither a member nor a group`);
    return [];
  }))];
  return {
    title: str(T.title), titleAccent: str(T.titleAccent), resort: str(T.resort),
    // For the assistant: when the family leaves, and the trip's quick facts.
    departNote: str(T.departNote),
    quickFacts: (T.quickFacts ?? []).map(f => ({ label: str(f.label), value: str(f.value) })).filter(f => f.label && f.value),
    start: str(T.start), end: str(T.end), tz: str(T.tz),
    countdown: str(T.text?.countdown), team: str(T.text?.team),
    hero: str(T.photo?.src) ? `${path}${T.photo.src.replace(/^\.?\//, "")}` : null,
    members: (T.members ?? []).map(m => ({ id: m.id, name: m.name, color: m.color })),
    scoring: { firstBonus: Number(T.scoring?.firstBonus) || 0, varietyBonus: Number(T.scoring?.varietyBonus) || 0 },
    categories: (T.categories ?? []).map(c => c.id),
    quests: Object.fromEntries((T.quests ?? []).map(q => [q.id, { pts: Number(q.pts) || 0, cat: q.cat }])),
    days: (T.days ?? []).map(d => ({
      date: str(d.date), title: str(d.title), emoji: str(d.emoji),
      items: (d.items ?? []).map(i => ({ time: str(i.time) ?? str(i.when), emoji: str(i.emoji), title: str(i.title),
        ...(Array.isArray(i.who) ? { who: whoIds(i.who, `days[${d.date}] "${i.title}"`) } : {}) })),
    })),
    // For the assistant's briefings (worker/agent.js): what's on each packing list and
    // for whom, and the plan's "!" tags, which mark something still to book or ask.
    packing: (T.packing ?? []).flatMap(g => (g.items ?? [])
      .filter(i => str(i.id))
      .map(i => ({ id: i.id, ...(Array.isArray(i.who) ? { who: strings(i.who) } : {}) }))),
    flags: (T.days ?? []).flatMap(d => (d.items ?? []).flatMap(i => strings(i.tags)
      .filter(t => t.startsWith("!"))
      .map(t => ({ date: str(d.date), title: str(i.title), flag: t.slice(1).trim(),
        ...(Array.isArray(i.who) ? { who: whoIds(i.who, `days[${d.date}] "${i.title}"`) } : {}) })))),
  };
}

// hub.agent: the family's assistant (docs/assistant.md). Each chat channel it works in
// names what it may touch there: one trip, one place, or a part of the household. A game's
// channel ({ game: <id>, name }) only answers questions from that game's app (docs/games.md).
const CRON_RE = /^\S+(\s+\S+){4}$/;
const AGENT_SCOPES = ["household", "ops", "grocery", "pets", "movies"];
const GAME_ID_RE = /^[a-z0-9][a-z0-9-]*$/;
let agent = null;
if (hub.agent != null) {
  if (!isObj(hub.agent) || !isObj(hub.agent.channels ?? {})) fail("family.yaml", "hub.agent", "expected a map with channels");
  else {
    const channels = {};
    for (const [id, c] of Object.entries(hub.agent.channels ?? {})) {
      const at = `hub.agent.channels.${id}`;
      if (!CHAT_CHANNEL_RE.test(id)) { fail("family.yaml", at, `expected a channel id (${chatExample.channel}), not the channel's name`); continue; }
      // agent: which of the host's agents answers in this channel; briefing: when a trip's
      // briefing is checked (the assistant's jobs, docs/assistant.md). Only the host reads them.
      if (isObj(c) && c.agent != null && (typeof c.agent !== "string" || !c.agent.trim())) fail("family.yaml", `${at}.agent`, "expected the id of the agent that answers here");
      if (isObj(c) && c.briefing != null) {
        if (c.trip == null) fail("family.yaml", `${at}.briefing`, "only a trip's channel has a briefing");
        else if (!CRON_RE.test(String(c.briefing))) fail("family.yaml", `${at}.briefing`, `expected when to check for a briefing, as cron: "35 7 * * *" is 7:35 every morning; got ${JSON.stringify(c.briefing)}`);
      }
      // name: what the channel is called in the chat app, for the assistant's instructions.
      if (isObj(c) && c.name != null && (typeof c.name !== "string" || !c.name.trim())) fail("family.yaml", `${at}.name`, "expected the channel's name in the chat app, like \"#groceries\"");
      const keys = isObj(c) ? Object.keys(c).filter(k => k !== "agent" && k !== "briefing" && !(k === "name" && c.game == null)) : [];
      if (isObj(c) && c.game != null && keys.every(k => k === "game" || k === "name")) {
        if (typeof c.game !== "string" || !GAME_ID_RE.test(c.game)) fail("family.yaml", `${at}.game`, `expected the game's id from its published cards, like "pokemon-sleep", got ${JSON.stringify(c.game)}`);
        else if (c.name != null && (typeof c.name !== "string" || !c.name.trim())) fail("family.yaml", `${at}.name`, "expected the game's name, as the Ask box shows it");
        else channels[id] = { scope: "game", game: c.game, name: c.name?.trim() ?? null };
      } else if (keys.length !== 1 || !["trip", "place", "scope"].includes(keys[0])) {
        fail("family.yaml", at, `expected one of { trip: <trip id> }, { place: <place id> }, { game: <game id>, name } or { scope: ${AGENT_SCOPES.join(" | ")} }`);
      } else if (c.scope != null) {
        if (!AGENT_SCOPES.includes(c.scope)) fail("family.yaml", `${at}.scope`, `expected one of ${AGENT_SCOPES.join(", ")}, got ${JSON.stringify(c.scope)}`);
        else channels[id] = { scope: c.scope };
      } else {
        const [kind] = keys;
        if (typeof c[kind] !== "string" || !ID_RE.test(c[kind])) fail("family.yaml", `${at}.${kind}`, `expected the ${kind}'s id (on /household/), got ${JSON.stringify(c[kind])}`);
        else channels[id] = { scope: kind, [kind]: c[kind] };
      }
    }
    // How the host runs the assistant's jobs (hub/assistant/runner.ts). Only the host reads
    // these; they're checked here so a mistake fails the build, not a 6 a.m. job.
    const RUNNERS = ["openclaw", "command"];
    if (hub.agent.runner != null && !RUNNERS.includes(hub.agent.runner)) fail("family.yaml", "hub.agent.runner", `expected one of ${RUNNERS.join(", ")}, got ${JSON.stringify(hub.agent.runner)}`);
    if (hub.agent.chat != null && !/^[a-z-]+$/.test(CHAT)) fail("family.yaml", "hub.agent.chat", `expected the chat app's name, like "slack", "discord" or "whatsapp", got ${JSON.stringify(hub.agent.chat)}`);
    if (hub.agent.defaultAgent != null && (typeof hub.agent.defaultAgent !== "string" || !hub.agent.defaultAgent.trim())) fail("family.yaml", "hub.agent.defaultAgent", "expected the id of the host's agent that answers where a channel names none");
    if (hub.agent.jobs != null) {
      if (!isObj(hub.agent.jobs)) fail("family.yaml", "hub.agent.jobs", "expected a map of job → cron expression (or false)");
      else for (const [k, v] of Object.entries(hub.agent.jobs)) {
        if (!["daily", "inbox", "doctor", "movies"].includes(k)) fail("family.yaml", `hub.agent.jobs.${k}`, "expected one of daily, inbox, doctor, movies");
        else if (v !== false && !CRON_RE.test(String(v))) fail("family.yaml", `hub.agent.jobs.${k}`, `expected a cron expression like "0 6 * * *", or false to turn it off; got ${JSON.stringify(v)}`);
      }
    }
    if (hub.agent.runner === "command") {
      const cmd = v => (typeof v === "string" && v.trim()) || (Array.isArray(v) && v.length && v.every(x => typeof x === "string"));
      for (const k of ["ask", "post"]) if (!cmd(hub.agent.commands?.[k])) fail("family.yaml", `hub.agent.commands.${k}`, "expected the program to run (a string, or a list of its words); see docs/assistant.md");
    }
    if (hub.agent.runner != null && !Object.values(channels).some(c => c.scope === "ops")) fail("family.yaml", "hub.agent.channels", "needs a { scope: ops } channel: approvals happen there, and the assistant's jobs report to it");
    agent = { name: typeof hub.agent.name === "string" && hub.agent.name.trim() ? hub.agent.name.trim() : "Assistant", channels, people: chatPeople, names: chatNames };
  }
}

// Since v2.9 the hub keeps a family's trips (edited on /household/), and trips.yaml is
// only the list it imports once. While the file is here, check it; without it, a trip
// app's trip id can't be checked until the Worker runs (an app whose trip it doesn't
// know still gets a card).
const trips = existsSync(ws("trips.yaml")) ? load("trips.yaml") : null;
// A trip's shared album (trips.yaml → album) has to be a link the Worker can read.
(Array.isArray(trips) ? trips : []).forEach((t, i) => {
  if (t?.album != null && !albumKey(t.album)) {
    fail("trips.yaml", `[${i}] (${t.id ?? "?"}).album`, "expected an iCloud shared album link (https://photos.icloud.com/shared/album/… or https://www.icloud.com/sharedalbum/#…) with Public Website on");
  }
});
if (Array.isArray(trips)) {
  const knownTrips = new Set(trips.map(t => t?.id));
  for (const [i, t] of tripApps.entries()) {
    if (t.trip && !knownTrips.has(t.trip)) fail("family.yaml", `hub.tripApps[${i}].trip`, `"${t.trip}" is not an id in trips.yaml`);
  }
}

if (errors.length) {
  console.error(`Hub config is invalid (${errors.length} problem(s)):\n` + errors.map(e => `  - ${e}`).join("\n"));
  process.exit(1);
}

if (process.argv.includes("--check")) {
  const legacy = Array.isArray(family.integrations?.active) ? family.integrations.active : [];
  const list = xs => (xs.length ? xs.join(", ") : "none");
  console.log(`✓ family.yaml and members/ are valid
  Members:    ${list(members.map(m => m.id))}
  Inputs:     ${list([...new Set([...Object.keys(inputs), ...legacy.filter(id => KNOWN_INPUTS.includes(id))])])}${legacy.length ? "  (some from integrations.active)" : ""}
  Stream:     ${list(stream.components ?? COMPONENT_IDS)}
  Screens:    ${list(SCREENS.map(id => (outputStreams[id] ? `${id} (own stream)` : id)))}
  Pushes:     ${list([...new Set([...Object.keys(outputs).filter(id => !SCREENS.includes(id)), ...legacy.filter(id => PUSHES.includes(id))])])}
  Trip apps:  ${list(tripApps.map(t => t.path))}
  Assistant:  ${agent ? `${Object.keys(agent.channels).length} channels, ${Object.keys(agent.people).length} chat ids` : "not set up"}`);
  process.exit(0);
}

const config = {
  title: hub.title || `${family.family?.name ?? "Family"} Hub`,
  timezone: family.family?.timezone || "UTC",
  locale: family.family?.locale || "en-US",
  members,
  guests,
  access,
  householdCalendar,
  tripApps,
  agent,
  demo,
  build: {
    toolkit: JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "package.json"), "utf8")).version,
    builtAt: new Date().toISOString(),
    commit: process.env.WORKERS_CI_COMMIT_SHA || null,
  },
  groceryEmailUrl: groceryEmailUrl || null,
  photos: album ? { icloudAlbum: String(album) } : null,
  birdBuddy: Object.keys(birdFeeders).length ? { feeders: birdFeeders } : null,
  stream,
  outputs: outputStreams,
};
mkdirSync(GENERATED, { recursive: true });
writeFileSync(OUT, JSON.stringify(config, null, 2) + "\n");
console.log(`Hub config: ${members.length} members, ${guests.length} guests, ${tripApps.length} trip apps, stream of ${(stream.components ?? COMPONENT_IDS).length} components → .generated/hub-config.json`);

// Static site: toolkit pages, then each trip's folder, then the family's public/ overrides.
rmSync(SITE, { recursive: true, force: true });
cpSync(toolkitPublic, SITE, { recursive: true });
for (const t of tripApps) cpSync(join(root, t.path), join(SITE, t.path), { recursive: true });
if (existsSync(join(root, "public"))) cpSync(join(root, "public"), SITE, { recursive: true });
writeHomeScreen();
writeGroceryApp();
writePlayApp();
writeHouseApp();
writeVehiclesApp();
console.log(`Hub site: hub page + ${tripApps.length} trip apps → .generated/site/`);

/**
 * Makes the hub installable on a phone's home screen (docs/outputs.md): a web app manifest
 * named for the family, and the family's names in the pages' <title> and iOS app title.
 * A family's own public/manifest.webmanifest or icons/ win, since public/ was copied last.
 */
function writeHomeScreen() {
  const name = config.title;
  const shortName = hub.shortTitle?.trim() || name;
  const manifest = join(SITE, "manifest.webmanifest");
  if (!existsSync(join(root, "public", "manifest.webmanifest"))) {
    writeFileSync(manifest, JSON.stringify({
      name,
      short_name: shortName,
      start_url: "/",
      scope: "/",
      display: "standalone",
      background_color: "#08090c",
      theme_color: "#08090c",
      icons: [
        { src: "/icons/hub-192.png", sizes: "192x192", type: "image/png" },
        { src: "/icons/hub-512.png", sizes: "512x512", type: "image/png" },
        { src: "/icons/hub-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
    }, null, 2) + "\n");
  }
  const attr = s => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  for (const page of ["index.html", "household/index.html"]) {
    const p = join(SITE, page);
    if (!existsSync(p)) continue;
    const html = readFileSync(p, "utf8")
      .replace(/<title>Family Hub<\/title>/, `<title>${attr(name)}</title>`)
      .replace(/(<meta name="apple-mobile-web-app-title" content=")Family Hub(")/, `$1${attr(shortName)}$2`);
    writeFileSync(p, html);
  }
}

/**
 * The Games app (/play/, docs/games.md#on-your-phone): the same for every family, like the
 * grocery app. Its own home-screen icon, and a service worker named for this build.
 */
function writePlayApp() {
  const dir = join(SITE, "play");
  if (!existsSync(join(dir, "index.html"))) return;
  writeFileSync(join(dir, "manifest.webmanifest"), JSON.stringify({
    name: "Games",
    short_name: "Games",
    start_url: "/play/",
    scope: "/play/",
    display: "standalone",
    background_color: "#0b0c10",
    theme_color: "#0b0c10",
    icons: [
      { src: "/play/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/play/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/play/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  }, null, 2) + "\n");
  const sw = join(dir, "sw.js");
  if (existsSync(sw)) writeFileSync(sw, readFileSync(sw, "utf8").replace('"hub-play-v0"', `"hub-play-v${Date.now()}"`));
}

/**
 * The house app (/house/, docs/houses.md): the same for every family, like the grocery
 * app. Its manifest gives it its own home-screen icon; its service worker's cache is
 * named for this build.
 */
function writeHouseApp() {
  const dir = join(SITE, "house");
  if (!existsSync(join(dir, "index.html"))) return;
  writeFileSync(join(dir, "manifest.webmanifest"), JSON.stringify({
    name: "House",
    short_name: "House",
    start_url: "/house/",
    scope: "/house/",
    display: "standalone",
    background_color: "#0c0e0d",
    theme_color: "#0c0e0d",
    icons: [
      { src: "/house/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/house/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/house/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  }, null, 2) + "\n");
  const sw = join(dir, "sw.js");
  if (existsSync(sw)) writeFileSync(sw, readFileSync(sw, "utf8").replace('"hub-house-v0"', `"hub-house-v${Date.now()}"`));
}

/**
 * The vehicles app (/vehicles/, docs/vehicles.md) runs the house app's script and styles
 * in its vehicles mode, so they're copied in beside its page; the rest as for the house app.
 */
function writeVehiclesApp() {
  const dir = join(SITE, "vehicles");
  if (!existsSync(join(dir, "index.html"))) return;
  for (const f of ["app.js", "app.css"]) {
    if (!existsSync(join(dir, f))) writeFileSync(join(dir, f), readFileSync(join(SITE, "house", f)));
  }
  writeFileSync(join(dir, "manifest.webmanifest"), JSON.stringify({
    name: "Vehicles",
    short_name: "Vehicles",
    start_url: "/vehicles/",
    scope: "/vehicles/",
    display: "standalone",
    background_color: "#0c0e0d",
    theme_color: "#0c0e0d",
    icons: [
      { src: "/vehicles/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/vehicles/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/vehicles/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  }, null, 2) + "\n");
  const sw = join(dir, "sw.js");
  if (existsSync(sw)) writeFileSync(sw, readFileSync(sw, "utf8").replace('"hub-vehicles-v0"', `"hub-vehicles-v${Date.now()}"`));
}

/**
 * The grocery app (/grocery/, docs/grocery-app.md) is the same for every family, so it
 * has no folder in a hub repo. Its manifest goes on its own home-screen icon, and its
 * service worker's cache is named for this build: phones pick up a new version of the
 * app after each deploy, with no version for a family to bump.
 */
function writeGroceryApp() {
  const dir = join(SITE, "grocery");
  if (!existsSync(join(dir, "index.html"))) return;
  if (!existsSync(join(root, "public", "grocery", "manifest.webmanifest"))) {
    writeFileSync(join(dir, "manifest.webmanifest"), JSON.stringify({
      name: "Grocery list",
      short_name: "Groceries",
      start_url: "/grocery/",
      scope: "/grocery/",
      display: "standalone",
      background_color: "#0b0d12",
      theme_color: "#0b0d12",
      icons: [
        { src: "/grocery/icon-192.png", sizes: "192x192", type: "image/png" },
        { src: "/grocery/icon-512.png", sizes: "512x512", type: "image/png" },
        { src: "/grocery/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
    }, null, 2) + "\n");
  }
  const sw = join(dir, "sw.js");
  if (existsSync(sw)) writeFileSync(sw, readFileSync(sw, "utf8").replace('"hub-grocery-v0"', `"hub-grocery-v${Date.now()}"`));
}
