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
import { review, planTasks } from "./engine.js";
import { ID_RE, isDate, text, canManage, canComplete, cleanTask, getTask, doneStatements, undoStatements, upsertTask, addInterval } from "../household.js";
import { ymd } from "../util.js";

const SYSTEM_ID_RE = /^[A-Za-z0-9_-]{6,16}$/;
const ITEM_KINDS = ["part", "measurement", "room", "person", "note", "entry"];
const MAX_SYSTEMS = 300;
const MAX_ITEMS = 2000;
const MAX_HISTORY = 500;
const MAX_EXTRA = 30;
const MAX_TASKS = 500;
const UNITS = ["day", "week", "month", "year"];
// The guides a house is offered first, with what each would keep.
const SUGGESTED = ["hvac", "water-heater", "smoke-co", "extinguisher", "dryer", "gutters", "paperwork"];
// Bump when guides.js changes what it plans: every system is re-planned on the next read.
export const GUIDES_VERSION = "2026-12-13.2";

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
      return /^\d{1,4}$/.test(s) ? { value: s } : { error: "expected a whole number" };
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

/** Validates a system from a client. Returns { system } or { error }. */
export function cleanSystem(c, placeIds) {
  if (!c || typeof c.id !== "string" || !SYSTEM_ID_RE.test(c.id)) return { error: "id: expected 6 to 16 letters, digits, - or _" };
  if (!placeIds.has(c.placeId)) return { error: "placeId: no such place" };
  const guide = GUIDE_BY_ID[c.guide];
  if (!guide) return { error: `guide: expected one of ${GUIDES.map(g => g.id).join(", ")}` };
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
  return { system: {
    id: c.id, placeId: c.placeId, guide: guide.id,
    label: text(c.label, 40) || null,
    facts, extra,
    notes: typeof c.notes === "string" ? c.notes.trim().slice(0, 2000) || null : null,
    archived: c.archived === true,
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
  id: r.id, placeId: r.place_id, guide: r.guide, label: r.label ?? null,
  facts: parse(r.facts, {}), extra: parse(r.extra, []), notes: r.notes ?? null, archived: !!r.archived,
});

function parse(s, fallback) {
  try { return s ? JSON.parse(s) : fallback; } catch { return fallback; }
}

/** What the app needs to know about the guides: their questions and notes, not their rules. */
export const guideCatalog = () => GUIDES.map(g => ({
  id: g.id, name: g.name, group: g.group, icon: g.icon ?? null, hint: g.hint ?? null, list: g.list ?? null,
  questions: g.questions, routines: g.routines.length,
  where: g.where ?? null, trouble: g.trouble ?? null, sources: g.sources ?? null,
}));

/** A private value, for someone who may see it. */
const reveal = (show, v) => (show ? v : null);

export async function houseSnapshot(db, hub, who, now) {
  const today = ymd(new Date(now), hub.timezone);
  await replanIfGuidesChanged(db, today, now);
  const [places, systems, items, history, tasks, log] = await Promise.all([
    db.prepare("SELECT * FROM places ORDER BY archived, name").all(),
    db.prepare("SELECT * FROM house_systems ORDER BY archived, created_at").all(),
    db.prepare("SELECT * FROM house_items ORDER BY archived, kind, sort, created_at").all(),
    db.prepare("SELECT * FROM house_history ORDER BY archived, created_at DESC").all(),
    db.prepare(`SELECT t.*, EXISTS (SELECT 1 FROM tasks b WHERE b.id = t.blocked_by AND b.archived = 0) AS blocked,
                  (SELECT MAX(done_on) FROM task_log l WHERE l.task_id = t.id) AS last_done
                FROM tasks t WHERE t.area = 'house'
                  AND (t.archived = 0 OR (t.kind IN ('project', 'fix') AND t.updated_at >= ?))
                ORDER BY t.archived, t.due_date IS NULL, t.due_date, t.title`).bind(now - 45 * 86_400_000).all(),
    db.prepare(`SELECT l.id, l.task_id, l.done_on, l.done_by, l.note, t.title, t.place_id, t.system_id
                FROM task_log l JOIN tasks t ON t.id = l.task_id WHERE t.area = 'house'
                ORDER BY l.created_at DESC, l.rowid DESC LIMIT 100`).all(),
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
  return {
    enabled: true,
    viewer: who.viewer,
    can: { manage: adult },
    problem: who.viewer ? null : who.problem,
    today,
    guides: guideCatalog(),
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
      id: r.id, kind: r.kind, title: r.title, placeId: r.place_id ?? null, systemId: r.system_id ?? null, ruleId: r.rule_id ?? null,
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
 * The statements that make a system's tasks match its plan. New routines get tasks;
 * changed ones are updated (their date only when their schedule changed); ones that no
 * longer apply are archived. Pinned tasks are left alone, unless the system is archived.
 * Returns { statements, added }.
 */
export async function replanStatements(db, system, today, now, by) {
  const guide = GUIDE_BY_ID[system.guide];
  const want = system.archived || !guide ? [] : planTasks(system, guide, today);
  const { results: have } = await db.prepare(
    "SELECT id, due_date, plan_key, pinned, archived FROM tasks WHERE system_id = ? AND rule_id IS NOT NULL").bind(system.id).all();
  const byId = Object.fromEntries(have.map(r => [r.id, r]));
  // A clash with a task that isn't this system's (or a hand-made one with this id) stays as it is.
  const taken = want.length ? (await db.prepare(`SELECT id FROM tasks WHERE id IN (${want.map(() => "?").join(",")}) AND (system_id IS NOT ? OR rule_id IS NULL)`)
    .bind(...want.map(w => w.id), system.id).all()).results.map(r => r.id) : [];
  const last = have.length ? Object.fromEntries((await db.prepare(
    `SELECT task_id, MAX(done_on) AS d FROM task_log WHERE task_id IN (${have.map(() => "?").join(",")}) GROUP BY task_id`)
    .bind(...have.map(r => r.id)).all()).results.map(r => [r.task_id, r.d])) : {};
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
                                  VALUES (?, 'house', 'maintenance', ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?, ?, ?, 0, ?, ?, ?, ?)`)
        .bind(w.id, w.title, system.placeId, w.due, w.every, w.unit, w.from, w.lead, w.notes, system.id, w.ruleId, w.planKey, now, by, now, by));
      continue;
    }
    if (e.pinned) continue;
    let due = e.due_date;
    let archived = e.archived;
    if (e.plan_key !== w.planKey) {
      archived = 0;
      if (w.every && w.from === "done" && !e.archived && e.due_date) {
        // A new interval: the sooner of its own date and the new interval from when it was last done.
        const fromLast = last[e.id] ? addInterval(last[e.id], w.every, w.unit) : w.due;
        due = fromLast < e.due_date ? (fromLast < today ? today : fromLast) : e.due_date;
      } else {
        due = w.due;
      }
    }
    statements.push(db.prepare(`UPDATE tasks SET title = ?, kind = 'maintenance', place_id = ?, due_date = ?, repeat_every = ?, repeat_unit = ?,
                                  repeat_from = ?, lead_days = ?, notes = ?, archived = ?, plan_key = ?, updated_at = ?, updated_by = ?
                                WHERE id = ?`)
      .bind(w.title, system.placeId, due, w.every, w.unit, w.from, w.lead, w.notes, archived, w.planKey, now, by, e.id));
  }
  const wanted = new Set(want.map(w => w.id));
  for (const e of have) {
    if (wanted.has(e.id) || e.archived) continue;
    if (e.pinned && !system.archived) continue;
    statements.push(db.prepare("UPDATE tasks SET archived = 1, plan_key = NULL, updated_at = ?, updated_by = ? WHERE id = ?").bind(now, by, e.id));
  }
  return { statements, added };
}

/** After a release that changed the guides: re-plan every system once. */
async function replanIfGuidesChanged(db, today, now) {
  const seen = (await db.prepare("SELECT v FROM household_meta WHERE k = 'house_guides'").first())?.v ?? null;
  if (seen === GUIDES_VERSION) return;
  const { results } = await db.prepare("SELECT * FROM house_systems").all();
  const statements = [];
  for (const s of results.map(systemFromRow)) statements.push(...(await replanStatements(db, s, today, now, null)).statements);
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
      db.prepare(`INSERT INTO house_systems (id, place_id, guide, label, facts, extra, notes, archived, created_at, created_by, updated_at, updated_by)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                  ON CONFLICT (id) DO UPDATE SET place_id = excluded.place_id, guide = excluded.guide, label = excluded.label,
                    facts = excluded.facts, extra = excluded.extra, notes = excluded.notes, archived = excluded.archived,
                    updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
        .bind(system.id, system.placeId, system.guide, system.label, JSON.stringify(system.facts), JSON.stringify(system.extra),
              system.notes, system.archived ? 1 : 0, now, viewer.id, now, viewer.id),
      ...statements,
    ]);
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
    const { task, error } = cleanTask({ ...body, area: "house", kind, repeatEvery: null }, known);
    if (error) return json({ error }, 400);
    if (!task.placeId) return json({ error: "placeId: required" }, 400);
    const systemId = body.systemId || null;
    if (systemId && (await systemPlaces()).get(systemId) !== task.placeId) return json({ error: "systemId: no such system at this place" }, 400);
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
  if (!task || task.area !== "house") return json({ error: "No such house task" }, 404);

  if (action[2] === "done") {
    if (!canComplete(viewer, task)) return forbidden("mark house tasks done");
    if (task.archived) return json({ error: "This task is already done or archived" }, 400);
    const doneOn = body.doneOn || today;
    if (!isDate(doneOn) || doneOn > today) return json({ error: "doneOn: expected a date (YYYY-MM-DD) that isn't in the future" }, 400);
    await db.batch(doneStatements(db, task, { doneOn, note: text(body.note, 200) || null, actionId: crypto.randomUUID(), viewer, now }));
    return answer();
  }

  if (action[2] === "undo") {
    if (!canComplete(viewer, task)) return forbidden("undo house tasks");
    const last = await db.prepare("SELECT * FROM task_log WHERE task_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1").bind(task.id).first();
    if (!last) return json({ error: "This task hasn't been marked done" }, 400);
    await db.batch(undoStatements(db, last, viewer, now));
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
  const row = await db.prepare("SELECT * FROM house_systems WHERE id = ?").bind(task.systemId).first();
  if (!row) return json({ error: "Its system is gone" }, 400);
  await db.prepare("UPDATE tasks SET pinned = 0, plan_key = NULL WHERE id = ?").bind(task.id).run();
  const { statements } = await replanStatements(db, systemFromRow(row), today, now, viewer.id);
  if (statements.length) await db.batch(statements);
  return answer();
}
