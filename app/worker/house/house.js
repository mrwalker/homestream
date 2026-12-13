/**
 * The house app's records (app/public/house/): each house's systems and what's known
 * about them, the parts, measurements, rooms, people and notes recorded for it, what
 * went wrong and how it was fixed, and its projects. The guides (guides.js) turn a
 * system's facts into routine tasks (engine.js); they're ordinary household tasks, so
 * every screen shows them on the house's card with no changes.
 *
 *   GET  /api/household/house                  → { enabled, viewer, can, today, guides, places,
 *                                                  systems, items, history, tasks, log, … }
 *   POST /api/household/house/systems          { id, placeId, guide, label?, facts?, extra?, notes?, archived? }
 *   POST /api/household/house/items            { id, placeId, systemId?, kind, name, value?, url?, notes?, private?, sort?, archived? }
 *        kind: part, measurement, room, person, note, entry (a row of a system's list: a sprinkler zone)
 *   POST /api/household/house/history          { id, placeId, systemId?, title, happened?, fix?, solved?, notes?, archived? }
 *   POST /api/household/house/projects         { id, placeId, title, kind?: project|fix, dueDate?, blockedBy?, assignee?, notes?, systemId? }
 *   POST /api/household/house/tasks/:id/done   { doneOn?, note? }
 *   POST /api/household/house/tasks/:id/undo   takes back the last time it was done
 *   POST /api/household/house/tasks/:id/again  { every, unit }  a finished project comes round again
 *   POST /api/household/house/tasks/:id/reset  a guide's task edited by hand goes back to the guide
 *
 * Every POST answers with the same body as GET.
 *
 * Re-planning. Saving a system plans its routines into tasks with ids made from the
 * system and routine ("h-<system>-<routine>"). An existing task keeps its own date
 * unless its schedule changed (a 1-inch filter instead of a 4-inch one). A routine that
 * no longer applies archives its task. A task someone edited or archived on
 * /household/ is pinned, and re-planning leaves it alone until it's reset. When the
 * guides themselves change in a new release, every system is re-planned on the next read.
 *
 * Private facts (a gate code, a Wi-Fi password) are only sent to adults, and never
 * reach a task, a card or a screen.
 */

import { GUIDES, GUIDE_BY_ID } from "./guides.js";
import { review, planTasks, taskId } from "./engine.js";
import { ID_RE, isDate, text, canManage, canComplete, cleanTask, getTask, doneStatements, undoStatements, upsertTask, addInterval } from "../household.js";
import { ymd, daysBetween, addDays } from "../util.js";
import { VEHICLE_GUIDES, VEHICLE_GUIDE_BY_ID } from "./vehicle-guides.js";

const SYSTEM_ID_RE = /^[A-Za-z0-9_-]{6,16}$/;
const ITEM_KINDS = ["part", "measurement", "room", "person", "note", "entry"];
const MAX_SYSTEMS = 300;
const MAX_VEHICLES = 50;
const MAX_ITEMS = 2000;
const MAX_HISTORY = 500;
const MAX_EXTRA = 30;
const MAX_TASKS = 500;
const UNITS = ["day", "week", "month", "year"];
// The guides a house is offered first, with what each would keep.
const SUGGESTED = ["hvac", "water-heater", "smoke-co", "extinguisher", "dryer", "gutters", "paperwork"];
// Bump when guides.js changes what it plans: every system is re-planned on the next read.
export const GUIDES_VERSION = "2026-12-13.4";

// ─── Validation ───────────────────────────────────────────────────────────────

/** A fact's value from a client, checked against its question. Returns { value } or { error }. */
function cleanFact(q, v) {
  if (v == null || v === "") return { value: null };
  const s = String(v).trim();
  switch (q.type) {
    case "choice":
    case "yesno":
      return q.options.some(([o]) => o === s) ? { value: s } : { error: `expected one of ${q.options.map(([o]) => o).join(", ")}` };
    case "number":
      return /^\d{1,6}$/.test(s) ? { value: s } : { error: "expected a whole number" };
    case "miles": {
      const m = s.replace(/,/g, "");
      return /^\d{1,7}$/.test(m) ? { value: m } : { error: "expected the miles, like 84210" };
    }
    case "year":
      return /^(19|20)\d{2}$/.test(s) ? { value: s } : { error: "expected a year, like 2019" };
    case "date":
      return isDate(s) ? { value: s } : { error: "expected YYYY-MM-DD" };
    case "day":
      return /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(s) ? { value: s } : { error: "expected MM-DD, a day each year" };
    default:
      return { value: text(s, 200) || null };
  }
}

/**
 * A thing's facts, extra facts and job notes from a client, checked against its guide.
 * Returns { facts, extra, jobs } or { error }.
 */
function cleanRecord(c, guide) {
  const facts = {};
  const given = c.facts && typeof c.facts === "object" && !Array.isArray(c.facts) ? c.facts : {};
  for (const [key, v] of Object.entries(given)) {
    const q = guide.questions.find(x => x.key === key);
    if (!q) return { error: `facts.${key}: not a question the ${guide.name.toLowerCase()} guide asks. Add it under extra` };
    const { value, error } = cleanFact(q, v);
    if (error) return { error: `facts.${key}: ${error}` };
    if (value != null) facts[key] = value;
  }
  const rawExtra = Array.isArray(c.extra) ? c.extra : [];
  if (rawExtra.length > MAX_EXTRA) return { error: `extra: at most ${MAX_EXTRA} facts` };
  const extra = [];
  for (const [i, x] of rawExtra.entries()) {
    const name = text(x?.name, 40);
    if (!name) return { error: `extra[${i}].name: required` };
    extra.push({ name, value: text(x.value, 200), private: x.private === true });
  }
  // The family's own note on a routine, shown with its task: "this fluid only; the fill port is behind the battery".
  const jobs = {};
  const rawJobs = c.jobs && typeof c.jobs === "object" && !Array.isArray(c.jobs) ? c.jobs : {};
  for (const [id, v] of Object.entries(rawJobs)) {
    if (!guide.routines.some(r => r.id === id)) return { error: `jobs.${id}: not one of the ${guide.name.toLowerCase()} guide's routines` };
    const note = typeof v === "string" ? v.trim().slice(0, 300) : "";
    if (note) jobs[id] = note;
  }
  return { facts, extra, jobs };
}

const long = v => (typeof v === "string" ? v.trim().slice(0, 2000) || null : null);

/** Validates a system from a client. Returns { system } or { error }. */
export function cleanSystem(c, placeIds) {
  if (!c || typeof c.id !== "string" || !SYSTEM_ID_RE.test(c.id)) return { error: "id: expected 6 to 16 letters, digits, - or _" };
  if (!placeIds.has(c.placeId)) return { error: "placeId: no such place" };
  const guide = GUIDE_BY_ID[c.guide];
  if (!guide) return { error: `guide: expected one of ${GUIDES.map(g => g.id).join(", ")}` };
  const rec = cleanRecord(c, guide);
  if (rec.error) return rec;
  return { system: {
    id: c.id, placeId: c.placeId, guide: guide.id, label: text(c.label, 40) || null,
    ...rec, notes: long(c.notes), archived: c.archived === true,
  } };
}

/**
 * Validates a vehicle from a client. Its mileage (facts.miles) isn't kept as a fact but
 * returned as `miles`, to be an odometer reading. Returns { vehicle, miles } or { error }.
 */
export function cleanVehicle(c) {
  if (!c || typeof c.id !== "string" || !SYSTEM_ID_RE.test(c.id)) return { error: "id: expected 6 to 16 letters, digits, - or _" };
  const guide = VEHICLE_GUIDE_BY_ID[c.guide];
  if (!guide) return { error: `guide: expected one of ${VEHICLE_GUIDES.map(g => g.id).join(", ")}` };
  const label = text(c.label, 40);
  if (!label) return { error: "label: required, a name everyone knows it by (Outback, the blue truck)" };
  const rec = cleanRecord(c, guide);
  if (rec.error) return rec;
  const miles = rec.facts.miles != null ? Number(rec.facts.miles) : null;
  delete rec.facts.miles;
  return { miles, vehicle: {
    id: c.id, guide: guide.id, label, ...rec, notes: long(c.notes), archived: c.archived === true,
  } };
}

function cleanItem(c, placeIds, systems) {
  if (!c || typeof c.id !== "string" || !ID_RE.test(c.id)) return { error: "id: expected 6 to 40 letters, digits, - or _" };
  if (!placeIds.has(c.placeId)) return { error: "placeId: no such place" };
  if (!ITEM_KINDS.includes(c.kind)) return { error: `kind: expected one of ${ITEM_KINDS.join(", ")}` };
  const systemId = c.systemId || null;
  if (systemId && systems.get(systemId) !== c.placeId) return { error: "systemId: no such system at this place" };
  if (c.kind === "entry" && !systemId) return { error: "systemId: required for a list entry" };
  const name = text(c.name, 80);
  if (!name) return { error: "name: required" };
  const url = text(c.url, 300) || null;
  if (url && !/^https?:\/\//i.test(url)) return { error: "url: expected a link starting with http:// or https://" };
  const sort = Number.isInteger(c.sort) ? c.sort : 0;
  return { item: {
    id: c.id, placeId: c.placeId, systemId, kind: c.kind, name,
    value: text(c.value, 200) || null, url, notes: text(c.notes, 500) || null,
    private: c.private === true, sort, archived: c.archived === true,
  } };
}

function cleanHistory(c, placeIds, systems) {
  if (!c || typeof c.id !== "string" || !ID_RE.test(c.id)) return { error: "id: expected 6 to 40 letters, digits, - or _" };
  if (!placeIds.has(c.placeId)) return { error: "placeId: no such place" };
  const systemId = c.systemId || null;
  if (systemId && systems.get(systemId) !== c.placeId) return { error: "systemId: no such system at this place" };
  const title = text(c.title, 120);
  if (!title) return { error: "title: required" };
  const long = v => (typeof v === "string" ? v.trim().slice(0, 2000) || null : null);
  return { entry: {
    id: c.id, placeId: c.placeId, systemId, title,
    happened: text(c.happened, 40) || null, fix: long(c.fix), solved: c.solved === true,
    notes: long(c.notes), archived: c.archived === true,
  } };
}

// ─── Reading ──────────────────────────────────────────────────────────────────

const systemFromRow = r => ({
  id: r.id, placeId: r.place_id ?? null, guide: r.guide, label: r.label ?? null,
  facts: parse(r.facts, {}), extra: parse(r.extra, []), jobs: parse(r.jobs, {}), notes: r.notes ?? null, archived: !!r.archived,
});

function parse(s, fallback) {
  try { return s ? JSON.parse(s) : fallback; } catch { return fallback; }
}

/** What the app needs to know about the guides: their questions and notes, not their rules. */
export const guideCatalog = () => [...GUIDES.map(g => [g, "house"]), ...VEHICLE_GUIDES.map(g => [g, "vehicles"])].map(([g, area]) => ({
  id: g.id, area, name: g.name, group: g.group, icon: g.icon ?? null, hint: g.hint ?? null, list: g.list ?? null,
  questions: g.questions, routines: g.routines.length,
  where: g.where ?? null, trouble: g.trouble ?? null, sources: g.sources ?? null,
}));

/** A private value, for someone who may see it. */
const reveal = (show, v) => (show ? v : null);

export async function houseSnapshot(db, hub, who, now) {
  const today = ymd(new Date(now), hub.timezone);
  await replanIfGuidesChanged(db, today, now);
  const [places, systems, items, history, tasks, log, vehicles, readings] = await Promise.all([
    db.prepare("SELECT * FROM places ORDER BY archived, name").all(),
    db.prepare("SELECT * FROM house_systems ORDER BY archived, created_at").all(),
    db.prepare("SELECT * FROM house_items ORDER BY archived, kind, sort, created_at").all(),
    db.prepare("SELECT * FROM house_history ORDER BY archived, created_at DESC").all(),
    db.prepare(`SELECT t.*, EXISTS (SELECT 1 FROM tasks b WHERE b.id = t.blocked_by AND b.archived = 0) AS blocked,
                  (SELECT MAX(done_on) FROM task_log l WHERE l.task_id = t.id) AS last_done
                FROM tasks t WHERE t.area IN ('house', 'vehicles')
                  AND (t.archived = 0 OR (t.kind IN ('project', 'fix') AND t.updated_at >= ?))
                ORDER BY t.archived, t.due_date IS NULL, t.due_date, t.title`).bind(now - 45 * 86_400_000).all(),
    db.prepare(`SELECT l.id, l.task_id, l.done_on, l.done_by, l.note, t.title, t.place_id, t.system_id
                FROM task_log l JOIN tasks t ON t.id = l.task_id WHERE t.area IN ('house', 'vehicles')
                ORDER BY l.created_at DESC, l.rowid DESC LIMIT 100`).all(),
    db.prepare("SELECT * FROM vehicles ORDER BY archived, label").all(),
    db.prepare("SELECT vehicle_id, read_on, miles FROM vehicle_miles ORDER BY read_on DESC, created_at DESC").all(),
  ]);
  const adult = canManage(who.viewer);
  const sys = systems.results.map(systemFromRow).map(s => {
    const guide = GUIDE_BY_ID[s.guide];
    const facts = { ...s.facts };
    for (const q of guide?.questions ?? []) if (q.private && !adult && q.key in facts) facts[q.key] = null;
    return {
      ...s, facts,
      extra: s.extra.map(x => ({ ...x, value: x.private ? reveal(adult, x.value) : x.value })),
      review: guide ? review(guide, s.facts, s.label ?? "") : null,
    };
  });
  const cars = vehicles.results.map(systemFromRow).map(v => {
    const guide = VEHICLE_GUIDE_BY_ID[v.guide];
    const odometer = mileageFrom(readings.results.filter(r => r.vehicle_id === v.id), v.facts, today);
    const facts = { ...v.facts };
    for (const q of guide?.questions ?? []) if (q.private && !adult && q.key in facts) facts[q.key] = null;
    const known = odometer.miles != null ? { ...v.facts, miles: String(odometer.miles) } : v.facts;
    return {
      ...v, facts, odometer: { ...odometer, perDay: Math.round(odometer.perDay * 10) / 10 },
      extra: v.extra.map(x => ({ ...x, value: x.private ? reveal(adult, x.value) : x.value })),
      review: guide ? review(guide, known, v.label) : null,
    };
  });
  return {
    enabled: true,
    viewer: who.viewer,
    can: { manage: adult },
    problem: who.viewer ? null : who.problem,
    today,
    guides: guideCatalog(),
    vehicles: cars,
    places: places.results.map(p => ({
      id: p.id, name: p.name, address: p.address ?? null, notes: p.notes ?? null, archived: !!p.archived,
      ...placeSummary(sys.filter(s => s.placeId === p.id && !s.archived)),
    })),
    systems: sys,
    items: items.results.map(r => ({
      id: r.id, placeId: r.place_id, systemId: r.system_id ?? null, kind: r.kind, name: r.name,
      value: r.private ? reveal(adult, r.value ?? null) : r.value ?? null, url: r.url ?? null, notes: r.notes ?? null,
      private: !!r.private, sort: r.sort, archived: !!r.archived,
    })),
    history: history.results.map(r => ({
      id: r.id, placeId: r.place_id, systemId: r.system_id ?? null, title: r.title, happened: r.happened ?? null,
      fix: r.fix ?? null, solved: !!r.solved, notes: r.notes ?? null, archived: !!r.archived,
    })),
    tasks: tasks.results.map(r => ({
      id: r.id, area: r.area, kind: r.kind, title: r.title, placeId: r.place_id ?? null, systemId: r.system_id ?? null, ruleId: r.rule_id ?? null,
      dueDate: r.due_date ?? null, repeatEvery: r.repeat_every ?? null, repeatUnit: r.repeat_unit ?? null, repeatFrom: r.repeat_from,
      leadDays: r.lead_days ?? null, assignee: r.assignee ?? null, notes: r.notes ?? null,
      pinned: !!r.pinned, blockedBy: r.blocked_by ?? null, blocked: !!r.blocked, lastDone: r.last_done ?? null, archived: !!r.archived,
    })),
    log: log.results.map(r => ({ id: r.id, taskId: r.task_id, title: r.title, placeId: r.place_id ?? null, systemId: r.system_id ?? null, doneOn: r.done_on, doneBy: r.done_by ?? null, note: r.note ?? null })),
    members: hub.members.map(({ id, name, color, role }) => ({ id, name, color, role: role === "child" ? "child" : "adult" })),
    serverTime: now,
  };
}

/**
 * A house's line: how many routines it keeps, how many more its unanswered questions
 * would unlock, and the guides it hasn't added yet with what each would keep.
 */
export function placeSummary(systems) {
  const kept = systems.reduce((n, s) => n + (s.review?.kept ?? 0), 0);
  const locked = systems.reduce((n, s) => n + (s.review?.locked ?? 0), 0);
  const questions = systems.reduce((n, s) => n + (s.review?.unlocks.length ?? 0), 0);
  const have = new Set(systems.map(s => s.guide));
  const suggest = SUGGESTED.filter(id => !have.has(id)).map(id => ({ guide: id, name: GUIDE_BY_ID[id].name, routines: GUIDE_BY_ID[id].routines.length }));
  return { kept, locked, questions, suggest };
}

// ─── Planning into tasks ──────────────────────────────────────────────────────

/**
 * The statements that make a system's (or a vehicle's) tasks match its plan. New routines
 * get tasks; changed ones are updated (their date only when their schedule changed); ones
 * that no longer apply are archived. Pinned tasks are left alone, unless the thing is
 * archived. `vehicle` plans a vehicle: the vehicles area, no place, and its miles.
 * Returns { statements, added }.
 */
export async function replanStatements(db, system, today, now, by, { vehicle = false } = {}) {
  const guide = (vehicle ? VEHICLE_GUIDE_BY_ID : GUIDE_BY_ID)[system.guide];
  const area = vehicle ? "vehicles" : "house";
  const placeId = vehicle ? null : system.placeId;
  const { results: have } = await db.prepare(
    "SELECT id, due_date, plan_key, pinned, archived FROM tasks WHERE system_id = ? AND rule_id IS NOT NULL").bind(system.id).all();
  const byId = Object.fromEntries(have.map(r => [r.id, r]));
  const last = have.length ? Object.fromEntries((await db.prepare(
    `SELECT task_id, MAX(done_on) AS d FROM task_log WHERE task_id IN (${have.map(() => "?").join(",")}) GROUP BY task_id`)
    .bind(...have.map(r => r.id)).all()).results.map(r => [r.task_id, r.d])) : {};
  let ctx = {};
  let facts = system.facts;
  if (vehicle) {
    const m = await mileage(db, system, today);
    // The odometer is the "miles" question's answer.
    if (m.miles != null) facts = { ...facts, miles: String(m.miles) };
    const doneMiles = have.length ? Object.fromEntries((await db.prepare(
      `SELECT task_id, miles FROM vehicle_miles WHERE task_id IN (${have.map(() => "?").join(",")}) ORDER BY read_on, created_at`)
      .bind(...have.map(r => r.id)).all()).results.map(r => [r.task_id, r.miles])) : {};
    ctx = { miles: m.now, on: m.on, perDay: m.perDay, done: Object.fromEntries(Object.entries(last).map(([id, d]) => [id, { date: d, miles: doneMiles[id] ?? null }])) };
  }
  const want = system.archived || !guide ? [] : planTasks({ ...system, facts }, guide, today, ctx);
  // "Note the mileage" comes a month after the last reading, however it was noted.
  if (vehicle && ctx.on) {
    for (const w of want) {
      if (w.ruleId !== "mileage") continue;
      const next = addInterval(ctx.on, w.every, w.unit);
      w.due = next < today ? today : next;
      w.exact = true;
      w.planKey = `${w.planKey}:${ctx.on}`;
    }
  }
  // A clash with a task that isn't this system's (or a hand-made one with this id) stays as it is.
  const taken = want.length ? (await db.prepare(`SELECT id FROM tasks WHERE id IN (${want.map(() => "?").join(",")}) AND (system_id IS NOT ? OR rule_id IS NULL)`)
    .bind(...want.map(w => w.id), system.id).all()).results.map(r => r.id) : [];
  const statements = [];
  let added = 0;
  for (const w of want) {
    if (taken.includes(w.id)) continue;
    const e = byId[w.id];
    if (!e) {
      added += 1;
      statements.push(db.prepare(`INSERT INTO tasks (id, area, kind, title, place_id, due_date, repeat_every, repeat_unit, repeat_from,
                                    lead_days, booked, notes, archived, system_id, rule_id, plan_key, pinned,
                                    created_at, created_by, updated_at, updated_by)
                                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?, ?, ?, 0, ?, ?, ?, ?)`)
        .bind(w.id, area, w.kind, w.title, placeId, w.due, w.every, w.unit, w.from, w.lead, w.notes, system.id, w.ruleId, w.planKey, now, by, now, by));
      continue;
    }
    if (e.pinned) continue;
    let due = e.due_date;
    let archived = e.archived;
    if (e.plan_key !== w.planKey) {
      archived = 0;
      if (!w.exact && w.every && w.from === "done" && !e.archived && e.due_date) {
        // A new interval: the sooner of its own date and the new interval from when it was last done.
        const fromLast = last[e.id] ? addInterval(last[e.id], w.every, w.unit) : w.due;
        due = fromLast < e.due_date ? (fromLast < today ? today : fromLast) : e.due_date;
      } else {
        due = w.due;
      }
    }
    statements.push(db.prepare(`UPDATE tasks SET title = ?, kind = ?, place_id = ?, due_date = ?, repeat_every = ?, repeat_unit = ?,
                                  repeat_from = ?, lead_days = ?, notes = ?, archived = ?, plan_key = ?, updated_at = ?, updated_by = ?
                                WHERE id = ?`)
      .bind(w.title, w.kind, placeId, due, w.every, w.unit, w.from, w.lead, w.notes, archived, w.planKey, now, by, e.id));
  }
  const wanted = new Set(want.map(w => w.id));
  for (const e of have) {
    if (wanted.has(e.id) || e.archived) continue;
    if (e.pinned && !system.archived) continue;
    statements.push(db.prepare("UPDATE tasks SET archived = 1, plan_key = NULL, updated_at = ?, updated_by = ? WHERE id = ?").bind(now, by, e.id));
  }
  return { statements, added };
}

const DEFAULT_MILES_PER_YEAR = 12000;

/**
 * A vehicle's odometer: the last reading, an estimate for today, and how far it goes a
 * day (from readings at least a month apart in the last 400 days, or else its "miles a
 * year" answer).
 *   { miles, on, now, perDay }   miles and on are null with no reading
 */
export async function mileage(db, vehicle, today) {
  const { results } = await db.prepare("SELECT read_on, miles FROM vehicle_miles WHERE vehicle_id = ? ORDER BY read_on DESC, created_at DESC LIMIT 50").bind(vehicle.id).all();
  return mileageFrom(results, vehicle.facts, today);
}

export function mileageFrom(readings, facts, today) {
  const yearly = Number(facts?.milesPerYear) > 0 ? Number(facts.milesPerYear) : DEFAULT_MILES_PER_YEAR;
  let perDay = yearly / 365;
  const latest = readings[0];
  if (!latest) return { miles: null, on: null, now: null, perDay };
  const old = readings.filter(r => {
    const days = daysBetween(r.read_on, latest.read_on);
    return days >= 30 && days <= 400 && r.miles < latest.miles;
  }).pop();
  if (old) perDay = (latest.miles - old.miles) / daysBetween(old.read_on, latest.read_on);
  const ahead = Math.max(0, daysBetween(latest.read_on, today));
  return { miles: latest.miles, on: latest.read_on, now: Math.round(latest.miles + perDay * ahead), perDay };
}

/** After a release that changed the guides: re-plan every system once. */
async function replanIfGuidesChanged(db, today, now) {
  const seen = (await db.prepare("SELECT v FROM household_meta WHERE k = 'house_guides'").first())?.v ?? null;
  if (seen === GUIDES_VERSION) return;
  const { results } = await db.prepare("SELECT * FROM house_systems").all();
  const statements = [];
  for (const s of results.map(systemFromRow)) statements.push(...(await replanStatements(db, s, today, now, null)).statements);
  const cars = (await db.prepare("SELECT * FROM vehicles").all()).results;
  for (const v of cars.map(systemFromRow)) statements.push(...(await replanStatements(db, v, today, now, null, { vehicle: true })).statements);
  statements.push(db.prepare("INSERT INTO household_meta (k, v) VALUES ('house_guides', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v").bind(GUIDES_VERSION));
  await db.batch(statements);
}

// ─── Writing ──────────────────────────────────────────────────────────────────

/** POST /house/…: null when the path isn't one of these. */
export async function handleHouseWrite({ db, hub, path, body, viewer, now, today, json, answer }) {
  const forbidden = what => json({ error: `Only adults can ${what}` }, 403);
  const placeIds = async () => new Set((await db.prepare("SELECT id FROM places").all()).results.map(r => r.id));
  const systemPlaces = async () => new Map((await db.prepare("SELECT id, place_id FROM house_systems").all()).results.map(r => [r.id, r.place_id]));
  const count = async (table) => (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()).n;

  if (path === "/house/systems") {
    if (!canManage(viewer)) return forbidden("change the house record");
    const { system, error } = cleanSystem(body, await placeIds());
    if (error) return json({ error }, 400);
    const exists = await db.prepare("SELECT id FROM house_systems WHERE id = ?").bind(system.id).first();
    if (!exists && (await count("house_systems")) >= MAX_SYSTEMS) return json({ error: `No more than ${MAX_SYSTEMS} systems` }, 400);
    const { statements, added } = await replanStatements(db, system, today, now, viewer.id);
    if (added && (await count("tasks")) + added > MAX_TASKS) return json({ error: `That would make more than ${MAX_TASKS} tasks. Archive some old ones on /household/ first` }, 400);
    await db.batch([
      db.prepare(`INSERT INTO house_systems (id, place_id, guide, label, facts, extra, jobs, notes, archived, created_at, created_by, updated_at, updated_by)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                  ON CONFLICT (id) DO UPDATE SET place_id = excluded.place_id, guide = excluded.guide, label = excluded.label,
                    facts = excluded.facts, extra = excluded.extra, jobs = excluded.jobs, notes = excluded.notes, archived = excluded.archived,
                    updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
        .bind(system.id, system.placeId, system.guide, system.label, JSON.stringify(system.facts), JSON.stringify(system.extra),
              JSON.stringify(system.jobs), system.notes, system.archived ? 1 : 0, now, viewer.id, now, viewer.id),
      ...statements,
    ]);
    return answer();
  }

  if (path === "/house/vehicles") {
    if (!canManage(viewer)) return forbidden("change the vehicles");
    const { vehicle, miles, error } = cleanVehicle(body);
    if (error) return json({ error }, 400);
    const exists = await db.prepare("SELECT id FROM vehicles WHERE id = ?").bind(vehicle.id).first();
    if (!exists && (await count("vehicles")) >= MAX_VEHICLES) return json({ error: `No more than ${MAX_VEHICLES} vehicles` }, 400);
    // Saving sends the mileage every time: it's only a new reading when it changed.
    const last = await db.prepare("SELECT miles FROM vehicle_miles WHERE vehicle_id = ? ORDER BY read_on DESC, created_at DESC LIMIT 1").bind(vehicle.id).first();
    await db.batch([
      db.prepare(`INSERT INTO vehicles (id, guide, label, facts, extra, jobs, notes, archived, created_at, created_by, updated_at, updated_by)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                  ON CONFLICT (id) DO UPDATE SET guide = excluded.guide, label = excluded.label, facts = excluded.facts,
                    extra = excluded.extra, jobs = excluded.jobs, notes = excluded.notes, archived = excluded.archived,
                    updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
        .bind(vehicle.id, vehicle.guide, vehicle.label, JSON.stringify(vehicle.facts), JSON.stringify(vehicle.extra),
              JSON.stringify(vehicle.jobs), vehicle.notes, vehicle.archived ? 1 : 0, now, viewer.id, now, viewer.id),
      ...(miles != null && last?.miles !== miles ? readingStatements(db, vehicle.id, miles, today, null, now, viewer.id) : []),
    ]);
    const { statements, added } = await replanStatements(db, vehicle, today, now, viewer.id, { vehicle: true });
    if (added && (await count("tasks")) + added > MAX_TASKS) return json({ error: `That would make more than ${MAX_TASKS} tasks. Archive some old ones on /household/ first` }, 400);
    if (statements.length) await db.batch(statements);
    return answer();
  }

  const reading = path.match(/^\/house\/vehicles\/([A-Za-z0-9_-]{6,16})\/miles$/);
  if (reading) {
    // Adults note the mileage, as they tick maintenance tasks.
    if (!canComplete(viewer, { kind: "maintenance" })) return forbidden("note the mileage");
    if (!(await db.prepare("SELECT id FROM vehicles WHERE id = ?").bind(reading[1]).first())) return json({ error: "No such vehicle" }, 404);
    const miles = Number(String(body.miles ?? "").replace(/,/g, ""));
    if (!validMiles(miles)) return json({ error: "miles: expected the odometer reading, like 84210" }, 400);
    const on = body.on || today;
    if (!isDate(on) || on > today) return json({ error: "on: expected a date (YYYY-MM-DD) that isn't in the future" }, 400);
    const statements = readingStatements(db, reading[1], miles, on, null, now, viewer.id);
    // "Note the mileage" is done by noting it.
    const ask = await getTask(db, taskId(reading[1], "mileage"));
    if (ask && !ask.archived && ask.area === "vehicles" && !ask.blocked && (!ask.dueDate || ask.dueDate <= addDays(today, 7))) {
      statements.push(...doneStatements(db, ask, { doneOn: on, note: null, actionId: crypto.randomUUID(), viewer, now }));
    }
    await db.batch(statements);
    await replanVehicle(db, reading[1], today, now, viewer.id);
    return answer();
  }

  if (path === "/house/items") {
    if (!canManage(viewer)) return forbidden("change the house record");
    const { item, error } = cleanItem(body, await placeIds(), await systemPlaces());
    if (error) return json({ error }, 400);
    const exists = await db.prepare("SELECT id FROM house_items WHERE id = ?").bind(item.id).first();
    if (!exists && (await count("house_items")) >= MAX_ITEMS) return json({ error: `No more than ${MAX_ITEMS} entries` }, 400);
    await db.prepare(`INSERT INTO house_items (id, place_id, system_id, kind, name, value, url, notes, private, sort, archived, created_at, updated_at, updated_by)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                      ON CONFLICT (id) DO UPDATE SET place_id = excluded.place_id, system_id = excluded.system_id, kind = excluded.kind,
                        name = excluded.name, value = excluded.value, url = excluded.url, notes = excluded.notes,
                        private = excluded.private, sort = excluded.sort, archived = excluded.archived,
                        updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
      .bind(item.id, item.placeId, item.systemId, item.kind, item.name, item.value, item.url, item.notes,
            item.private ? 1 : 0, item.sort, item.archived ? 1 : 0, now, now, viewer.id).run();
    return answer();
  }

  if (path === "/house/history") {
    if (!canManage(viewer)) return forbidden("change the house record");
    const { entry, error } = cleanHistory(body, await placeIds(), await systemPlaces());
    if (error) return json({ error }, 400);
    const exists = await db.prepare("SELECT id FROM house_history WHERE id = ?").bind(entry.id).first();
    if (!exists && (await count("house_history")) >= MAX_HISTORY) return json({ error: `No more than ${MAX_HISTORY} history entries` }, 400);
    await db.prepare(`INSERT INTO house_history (id, place_id, system_id, title, happened, fix, solved, notes, archived, created_at, updated_at, updated_by)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                      ON CONFLICT (id) DO UPDATE SET place_id = excluded.place_id, system_id = excluded.system_id, title = excluded.title,
                        happened = excluded.happened, fix = excluded.fix, solved = excluded.solved, notes = excluded.notes,
                        archived = excluded.archived, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
      .bind(entry.id, entry.placeId, entry.systemId, entry.title, entry.happened, entry.fix, entry.solved ? 1 : 0,
            entry.notes, entry.archived ? 1 : 0, now, now, viewer.id).run();
    return answer();
  }

  if (path === "/house/projects") {
    if (!canManage(viewer)) return forbidden("add or change projects");
    const kind = body.kind === "fix" ? "fix" : "project";
    const known = { memberIds: new Set(hub.members.map(m => m.id)), petIds: new Set(), placeIds: await placeIds() };
    const vehicleId = body.vehicleId || null;
    const { task, error } = cleanTask({ ...body, area: vehicleId ? "vehicles" : "house", placeId: vehicleId ? null : body.placeId, kind, repeatEvery: null }, known);
    if (error) return json({ error }, 400);
    let systemId = body.systemId || null;
    if (vehicleId) {
      if (!(await db.prepare("SELECT id FROM vehicles WHERE id = ?").bind(vehicleId).first())) return json({ error: "vehicleId: no such vehicle" }, 400);
      systemId = vehicleId;
    } else {
      if (!task.placeId) return json({ error: "placeId: required (or vehicleId, for a vehicle's project)" }, 400);
      if (systemId && (await systemPlaces()).get(systemId) !== task.placeId) return json({ error: "systemId: no such system at this place" }, 400);
    }
    const existing = await db.prepare("SELECT rule_id FROM tasks WHERE id = ?").bind(task.id).first();
    if (existing?.rule_id) return json({ error: "id: that's a guide's task, not a project" }, 400);
    if (!existing && (await count("tasks")) >= MAX_TASKS) return json({ error: `No more than ${MAX_TASKS} tasks. Archive some first` }, 400);
    await db.batch([
      upsertTask(db, task, viewer, now),
      db.prepare("UPDATE tasks SET system_id = ? WHERE id = ?").bind(systemId, task.id),
    ]);
    return answer();
  }

  const action = path.match(/^\/house\/tasks\/([A-Za-z0-9_-]{6,40})\/(done|undo|again|reset)$/);
  if (!action) return null;
  const task = await getTask(db, action[1]);
  if (!task || (task.area !== "house" && task.area !== "vehicles")) return json({ error: "No such house or vehicle task" }, 404);
  const isVehicle = task.area === "vehicles";

  if (action[2] === "done") {
    if (!canComplete(viewer, task)) return forbidden("mark house tasks done");
    if (task.archived) return json({ error: "This task is already done or archived" }, 400);
    const doneOn = body.doneOn || today;
    if (!isDate(doneOn) || doneOn > today) return json({ error: "doneOn: expected a date (YYYY-MM-DD) that isn't in the future" }, 400);
    // A vehicle's job done at so many miles is an odometer reading too, and the next one is timed from it.
    const miles = body.miles == null || body.miles === "" ? null : Number(String(body.miles).replace(/,/g, ""));
    if (miles != null && !isVehicle) return json({ error: "miles: only for a vehicle's task" }, 400);
    if (miles != null && !validMiles(miles)) return json({ error: "miles: expected the odometer reading, like 84210" }, 400);
    await db.batch([
      ...doneStatements(db, task, { doneOn, note: text(body.note, 200) || null, actionId: crypto.randomUUID(), viewer, now }),
      ...(miles != null ? readingStatements(db, task.systemId, miles, doneOn, task.id, now, viewer.id) : []),
    ]);
    if (isVehicle && task.systemId) await replanVehicle(db, task.systemId, today, now, viewer.id);
    return answer();
  }

  if (action[2] === "undo") {
    if (!canComplete(viewer, task)) return forbidden("undo house tasks");
    const last = await db.prepare("SELECT * FROM task_log WHERE task_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1").bind(task.id).first();
    if (!last) return json({ error: "This task hasn't been marked done" }, 400);
    await db.batch([
      ...undoStatements(db, last, viewer, now),
      // The reading taken when it was done goes with it.
      db.prepare("DELETE FROM vehicle_miles WHERE task_id = ? AND read_on = ?").bind(task.id, last.done_on),
    ]);
    if (isVehicle && task.systemId) await replanVehicle(db, task.systemId, today, now, viewer.id);
    return answer();
  }

  if (!canManage(viewer)) return forbidden("change house tasks");

  if (action[2] === "again") {
    // "Again in…?" after a project: it comes round from the day it was last done.
    const every = Number(body.every);
    if (!Number.isInteger(every) || every < 1 || every > 365) return json({ error: "every: expected a whole number from 1 to 365" }, 400);
    if (!UNITS.includes(body.unit)) return json({ error: `unit: expected one of ${UNITS.join(", ")}` }, 400);
    const last = (await db.prepare("SELECT MAX(done_on) AS d FROM task_log WHERE task_id = ?").bind(task.id).first())?.d ?? today;
    await db.prepare(`UPDATE tasks SET repeat_every = ?, repeat_unit = ?, repeat_from = 'done', due_date = ?, archived = 0,
                        updated_at = ?, updated_by = ? WHERE id = ?`)
      .bind(every, body.unit, addInterval(last, every, body.unit), now, viewer.id, task.id).run();
    return answer();
  }

  // reset: back to what the guide plans.
  if (!task.systemId || !task.ruleId) return json({ error: "Only a guide's task can be reset" }, 400);
  const row = await db.prepare(`SELECT * FROM ${isVehicle ? "vehicles" : "house_systems"} WHERE id = ?`).bind(task.systemId).first();
  if (!row) return json({ error: isVehicle ? "Its vehicle is gone" : "Its system is gone" }, 400);
  await db.prepare("UPDATE tasks SET pinned = 0, plan_key = NULL WHERE id = ?").bind(task.id).run();
  const { statements } = await replanStatements(db, systemFromRow(row), today, now, viewer.id, { vehicle: isVehicle });
  if (statements.length) await db.batch(statements);
  return answer();
}

const validMiles = m => Number.isInteger(m) && m >= 0 && m <= 9_999_999;

/** The statement that adds an odometer reading. */
function readingStatements(db, vehicleId, miles, on, taskId, now, by) {
  return [db.prepare("INSERT INTO vehicle_miles (id, vehicle_id, read_on, miles, task_id, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(`odo-${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`, vehicleId, on, miles, taskId, now, by)];
}

/** Re-plans one vehicle: after a reading, or a job done at so many miles. */
async function replanVehicle(db, id, today, now, by) {
  const row = await db.prepare("SELECT * FROM vehicles WHERE id = ?").bind(id).first();
  if (!row) return;
  const { statements } = await replanStatements(db, systemFromRow(row), today, now, by, { vehicle: true });
  if (statements.length) await db.batch(statements);
}
