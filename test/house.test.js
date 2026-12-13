import { test } from "node:test";
import assert from "node:assert/strict";
import { GUIDES, GUIDE_BY_ID } from "../app/worker/house/guides.js";
import { answers, review, planTasks, nextOn, taskId } from "../app/worker/house/engine.js";
import { cleanSystem, placeSummary } from "../app/worker/house/house.js";
import { handleHousehold } from "../app/worker/household.js";
import { byId } from "../app/worker/components/index.js";
import { memoryD1, ctxWith, HUB, NO_SQLITE } from "./helpers.js";
import { daysBetween } from "../app/worker/util.js";

const D1 = { skip: NO_SQLITE };
const BASE = "https://hub.example.com/api/household";
const as = (member, db) => ({ HUB_DB: db, ...(member ? { DEV_MEMBER: member } : {}) });
// "Now" in these tests is 2027-06-21, noon Pacific.
const NOW = { now: Date.parse("2027-06-21T19:00:00Z") };
const TODAY = "2027-06-21";
const JSON_BODY = { "Content-Type": "application/json" };
const get = (env, path = "/house") => handleHousehold(new Request(BASE + path), env, HUB, path, NOW).then(r => r.json());
const post = (env, path, body) => handleHousehold(new Request(BASE + path, { method: "POST", headers: JSON_BODY, body: JSON.stringify(body ?? {}) }), env, HUB, path, NOW);
const ok = async res => {
  const body = await res.json();
  assert.equal(res.status, 200, body.error);
  return body;
};

// ─── The guides ───────────────────────────────────────────────────────────────

test("every guide is well formed", () => {
  const ids = new Set();
  for (const g of GUIDES) {
    assert.ok(!ids.has(g.id), `${g.id}: two guides with this id`);
    ids.add(g.id);
    assert.ok(g.name && g.group, `${g.id}: needs a name and a group`);
    const keys = new Set();
    for (const q of g.questions) {
      assert.ok(!keys.has(q.key), `${g.id}.${q.key}: asked twice`);
      keys.add(q.key);
      assert.ok(["choice", "yesno", "text", "number", "year", "date", "day"].includes(q.type), `${g.id}.${q.key}: type ${q.type}`);
      if (q.type === "choice" || q.type === "yesno") assert.ok(q.options?.length >= 2, `${g.id}.${q.key}: needs options`);
      // A default must be a value the question accepts.
      if (q.default != null) {
        const { error } = cleanSystem({ id: "sys-check", placeId: "p", guide: g.id, facts: { [q.key]: q.default } }, new Set(["p"]));
        assert.equal(error, undefined, `${g.id}.${q.key}: default ${q.default}: ${error}`);
      }
    }
    const rules = new Set();
    for (const r of g.routines) {
      assert.ok(r.id.length <= 14 && /^[a-z0-9-]+$/.test(r.id), `${g.id}.${r.id}: a routine id is at most 14 lowercase letters, digits or -`);
      assert.ok(!rules.has(r.id), `${g.id}.${r.id}: two routines with this id`);
      rules.add(r.id);
      assert.equal([r.every, r.on, r.due].filter(Boolean).length, 1, `${g.id}.${r.id}: exactly one of every, on or due`);
      for (const k of r.needs ?? []) assert.ok(keys.has(k), `${g.id}.${r.id}: needs ${k}, which isn't a question`);
      if (r.from) assert.equal(g.questions.find(q => q.key === r.from)?.type, "date", `${g.id}.${r.id}: from must be a date question`);
      assert.equal(typeof r.title({}, "it"), "string");
      if (r.howto) assert.ok(r.howto.length <= 500, `${g.id}.${r.id}: howto is a task's notes, at most 500 characters`);
    }
  }
});

test("the house guides cover the systems a family records first", () => {
  for (const id of ["hvac", "water-heater", "water-treatment", "well", "septic", "smoke-co", "extinguisher", "fridge",
    "dishwasher", "range-hood", "dryer", "garage-door", "fireplace", "gutters", "paperwork"]) {
    assert.ok(GUIDE_BY_ID[id]?.routines.length, `${id}: missing or has no routines`);
  }
});

test("with every question answered, each guide plans tasks with valid ids and dates", () => {
  const sample = { choice: q => q.options[0][0], yesno: () => "yes", text: () => "x", number: () => "2", year: () => "2020", date: () => "2026-01-15", day: () => "03-01" };
  for (const g of GUIDES) {
    const facts = Object.fromEntries(g.questions.map(q => [q.key, sample[q.type](q)]));
    const tasks = planTasks({ id: "sys-abcdefgh1234", label: "", facts }, g, TODAY);
    for (const t of tasks) {
      assert.ok(t.id.length <= 40 && /^[A-Za-z0-9_-]+$/.test(t.id), `${t.id}: not a valid task id`);
      assert.match(t.due, /^\d{4}-\d{2}-\d{2}$/, `${t.id}: due`);
      assert.ok(t.due >= TODAY, `${t.id}: due in the past`);
      assert.ok(t.title.length > 0 && t.title.length <= 80);
    }
  }
});

// ─── The engine ───────────────────────────────────────────────────────────────

test("an unanswered question with a default is assumed, and says so", () => {
  const a = answers(GUIDE_BY_ID.hvac, {});
  assert.deepEqual(a.filterDepth, { value: "4", assumed: true });
  assert.equal(a.heat, undefined);
  assert.deepEqual(answers(GUIDE_BY_ID.hvac, { filterDepth: "1" }).filterDepth, { value: "1", assumed: false });
});

test("a 4-inch filter is changed every 6 months; a 1-inch one monthly; pets make it sooner", () => {
  const filter = facts => review(GUIDE_BY_ID.hvac, facts).routines.find(r => r.id === "filter").schedule;
  assert.equal(filter({}), "every 6 months");
  assert.equal(filter({ filterDepth: "1" }), "every month");
  assert.equal(filter({ filterDepth: "4", pets: "yes" }), "every 3 months");
  // Twelve months reads, and repeats, as a year.
  assert.equal(review(GUIDE_BY_ID.fridge, {}).routines.find(r => r.id === "coils").schedule, "every year");
  assert.equal(review(GUIDE_BY_ID.hvac, { filterSize: "20x25x4", filterRating: "MERV 11" }).routines[0].title,
    "Change the AC filter (20x25x4 MERV 11)");
  assert.equal(review(GUIDE_BY_ID.hvac, {}, "upstairs AC").routines[0].title, "Change the upstairs AC filter");
});

test("the unlock line counts the routines each unanswered question would unlock", () => {
  const r = review(GUIDE_BY_ID["water-heater"], {});
  assert.equal(r.kept, 0);
  assert.equal(r.locked, 6);
  assert.deepEqual(r.unlocks[0], { key: "type", label: "Type", count: 6 });
  assert.deepEqual(r.unlocks[1], { key: "installed", label: "Year installed", count: 1 });

  const tankless = review(GUIDE_BY_ID["water-heater"], { type: "tankless" });
  assert.deepEqual(tankless.routines.filter(x => x.state === "kept").map(x => x.id), ["descale", "inlet-screen"]);
  assert.deepEqual(tankless.routines.filter(x => x.state === "off").map(x => x.id), ["flush", "relief-valve", "anode"]);
  assert.equal(tankless.locked, 1);
  assert.equal(tankless.unlocks[0].key, "installed");
  assert.deepEqual(tankless.assumed, ["count", "softened"]);
});

test("a routine on days of the year is due on the next one, and keeps to them", () => {
  assert.equal(nextOn("10-15", "2027-06-21"), "2027-10-15");
  assert.equal(nextOn("03-15", "2027-06-21"), "2028-03-15");
  assert.equal(nextOn("06-21", "2027-06-21"), "2027-06-21");
  assert.equal(nextOn("02-29", "2027-01-01"), "2027-02-28");
  const tasks = planTasks({ id: "sys-gutters01", facts: {} }, GUIDE_BY_ID.gutters, TODAY);
  assert.deepEqual(tasks.map(t => [t.id, t.due, t.from]), [
    ["h-sys-gutters01-clean-0415", "2028-04-15", "due"],
    ["h-sys-gutters01-clean-1130", "2027-11-30", "due"],
  ]);
});

test("new repeating routines start a few days apart; one with a last date follows it", () => {
  const tasks = planTasks({ id: "sys-hvac0001", facts: {} }, GUIDE_BY_ID.hvac, TODAY);
  const filter = tasks.find(t => t.ruleId === "filter");
  const drain = tasks.find(t => t.ruleId === "drain");
  // A week out, plus the system's own day in the next fortnight; then 4 days apart.
  const first = daysBetween(TODAY, filter.due);
  assert.ok(first >= 7 && first <= 20, filter.due);
  assert.equal(daysBetween(filter.due, drain.due), 4);
  const other = planTasks({ id: "sys-hvac0002", facts: {} }, GUIDE_BY_ID.hvac, TODAY).find(t => t.ruleId === "filter");
  assert.notEqual(other.due, filter.due);
  assert.equal(filter.id, taskId("sys-hvac0001", "filter"));
  const septic = planTasks({ id: "sys-septic01", facts: { lastPumped: "2025-09-10" } }, GUIDE_BY_ID.septic, TODAY);
  assert.equal(septic[0].due, "2028-09-10");
  // Overdue by its last date: due today.
  assert.equal(planTasks({ id: "sys-septic01", facts: { lastPumped: "2020-01-01" } }, GUIDE_BY_ID.septic, TODAY)[0].due, TODAY);
});

test("a replacement is planned once, so many years after it went in", () => {
  const [t] = planTasks({ id: "sys-smoke001", facts: { power: "sealed", installed: "2019" } }, GUIDE_BY_ID["smoke-co"], TODAY).filter(x => x.ruleId === "replace-smoke");
  assert.equal(t.due, "2029-06-01");
  assert.equal(t.every, null);
});

test("a house's line adds up its systems, and offers the guides it hasn't added", () => {
  const sys = [
    { guide: "hvac", review: review(GUIDE_BY_ID.hvac, {}) },
    { guide: "water-heater", review: review(GUIDE_BY_ID["water-heater"], {}) },
  ];
  const s = placeSummary(sys);
  assert.equal(s.kept, 4);
  assert.equal(s.locked, 8);
  assert.equal(s.questions, 4);
  assert.ok(!s.suggest.some(x => x.guide === "hvac"));
  assert.deepEqual(s.suggest[0], { guide: "smoke-co", name: "Smoke and CO alarms", routines: 4 });
});

test("facts are checked against their questions", () => {
  const places = new Set(["place-home1"]);
  const sys = facts => cleanSystem({ id: "sys-hvac0001", placeId: "place-home1", guide: "hvac", facts }, places);
  assert.equal(sys({ filterDepth: "3" }).error, "facts.filterDepth: expected one of 1, 2, 4, 5");
  assert.equal(sys({ installed: "last year" }).error, "facts.installed: expected a year, like 2019");
  assert.match(sys({ color: "beige" }).error, /^facts\.color: not a question/);
  assert.equal(cleanSystem({ id: "sys-x", placeId: "place-home1", guide: "hvac" }, places).error, "id: expected 6 to 16 letters, digits, - or _");
  assert.equal(cleanSystem({ id: "sys-hvac0001", placeId: "nowhere", guide: "hvac" }, places).error, "placeId: no such place");
  assert.deepEqual(sys({ filterDepth: "1", installed: "", heat: null }).system.facts, { filterDepth: "1" });
});

// ─── The API ──────────────────────────────────────────────────────────────────

async function withHouse() {
  const db = memoryD1();
  const env = as("alex", db);
  await ok(await post(env, "/places", { id: "place-home1", name: "Home" }));
  return { db, env };
}

const guideTasks = (snap, systemId) => snap.tasks.filter(t => t.systemId === systemId && t.ruleId && !t.archived);

test("saving a system plans its routines into the house's tasks", D1, async () => {
  const { env } = await withHouse();
  const snap = await ok(await post(env, "/house/systems", { id: "sys-hvac0001", placeId: "place-home1", guide: "hvac", label: "upstairs AC", facts: { filterSize: "16x25x1" } }));
  const s = snap.systems[0];
  assert.equal(s.review.kept, 4);
  assert.deepEqual(s.review.unlocks.map(u => u.key), ["heat", "installed"]);
  assert.deepEqual(guideTasks(snap, "sys-hvac0001").map(t => t.ruleId).sort(), ["cool-tuneup", "drain", "filter", "thermostat", "thermostat"]);
  const filter = snap.tasks.find(t => t.ruleId === "filter");
  assert.equal(filter.title, "Change the upstairs AC filter (16x25x1)");
  assert.deepEqual([filter.repeatEvery, filter.repeatUnit, filter.dueDate], [6, "month", "2027-07-01"]);
  assert.equal(snap.places[0].kept, 4);
  // They're ordinary household tasks, so screens show them.
  const all = await get(env, "");
  assert.ok(all.tasks.some(t => t.id === "h-sys-hvac0001-filter" && t.kind === "maintenance" && t.placeId === "place-home1"));
});

test("a correction re-plans: a 1-inch filter comes due sooner, and a routine that no longer applies is archived", D1, async () => {
  const { env } = await withHouse();
  await ok(await post(env, "/house/systems", { id: "sys-wh000001", placeId: "place-home1", guide: "water-heater", facts: { type: "tank" } }));
  await ok(await post(env, "/house/systems", { id: "sys-hvac0001", placeId: "place-home1", guide: "hvac" }));
  // Done today: the 4-inch filter would be due in 6 months.
  await ok(await post(env, "/house/tasks/h-sys-hvac0001-filter/done", {}));
  let snap = await get(env);
  assert.equal(snap.tasks.find(t => t.id === "h-sys-hvac0001-filter").dueDate, "2027-12-21");
  snap = await ok(await post(env, "/house/systems", { id: "sys-hvac0001", placeId: "place-home1", guide: "hvac", facts: { filterDepth: "1" } }));
  assert.equal(snap.tasks.find(t => t.id === "h-sys-hvac0001-filter").dueDate, "2027-07-21");

  snap = await ok(await post(env, "/house/systems", { id: "sys-wh000001", placeId: "place-home1", guide: "water-heater", facts: { type: "tankless" } }));
  assert.deepEqual(guideTasks(snap, "sys-wh000001").map(t => t.ruleId).sort(), ["descale", "inlet-screen"]);
  // Back to a tank: its routines come back.
  snap = await ok(await post(env, "/house/systems", { id: "sys-wh000001", placeId: "place-home1", guide: "water-heater", facts: { type: "tank" } }));
  assert.deepEqual(guideTasks(snap, "sys-wh000001").map(t => t.ruleId).sort(), ["anode", "flush", "relief-valve"]);
});

test("a guide's task edited by hand is left alone until it's reset", D1, async () => {
  const { env } = await withHouse();
  let snap = await ok(await post(env, "/house/systems", { id: "sys-hvac0001", placeId: "place-home1", guide: "hvac" }));
  const filter = snap.tasks.find(t => t.ruleId === "filter");
  await ok(await post(env, "/tasks", { id: filter.id, area: "house", kind: "maintenance", title: "Filter (the big one)", placeId: "place-home1", dueDate: "2027-09-01", repeatEvery: 4, repeatUnit: "month" }));
  snap = await ok(await post(env, "/house/systems", { id: "sys-hvac0001", placeId: "place-home1", guide: "hvac", facts: { filterDepth: "1" } }));
  let t = snap.tasks.find(x => x.id === filter.id);
  assert.deepEqual([t.title, t.dueDate, t.repeatEvery, t.pinned], ["Filter (the big one)", "2027-09-01", 4, true]);
  snap = await ok(await post(env, `/house/tasks/${filter.id}/reset`, {}));
  t = snap.tasks.find(x => x.id === filter.id);
  assert.deepEqual([t.title, t.repeatEvery, t.repeatUnit, t.pinned], ["Change the AC filter", 1, "month", false]);
  // Archived by hand: it stays archived.
  await ok(await post(env, "/tasks/h-sys-hvac0001-drain/archive", {}));
  snap = await ok(await post(env, "/house/systems", { id: "sys-hvac0001", placeId: "place-home1", guide: "hvac", label: "AC" }));
  assert.ok(!guideTasks(snap, "sys-hvac0001").some(x => x.ruleId === "drain"));
});

test("archiving a system archives its tasks", D1, async () => {
  const { env } = await withHouse();
  await ok(await post(env, "/house/systems", { id: "sys-hvac0001", placeId: "place-home1", guide: "hvac" }));
  const snap = await ok(await post(env, "/house/systems", { id: "sys-hvac0001", placeId: "place-home1", guide: "hvac", archived: true }));
  assert.equal(guideTasks(snap, "sys-hvac0001").length, 0);
});

test("a project can wait on another, and comes round again if asked", D1, async () => {
  const { env } = await withHouse();
  await ok(await post(env, "/house/projects", { id: "proj-gate001", placeId: "place-home1", title: "Replace the rotten boards", kind: "fix" }));
  let snap = await ok(await post(env, "/house/projects", { id: "proj-rent001", placeId: "place-home1", title: "Repaint the porch", blockedBy: "proj-gate001", dueDate: "2027-07-01" }));
  assert.equal(snap.tasks.find(t => t.id === "proj-rent001").blocked, true);
  // Screens skip a task that's waiting.
  const { tasks } = await get(env, "");
  const cards = await byId["house-portraits"].cards(ctxWith({ household: tasks, places: [{ id: "place-home1", name: "Home", photos: [] }] }));
  assert.ok(!JSON.stringify(cards).includes("Repaint the porch"));

  snap = await ok(await post(env, "/house/tasks/proj-gate001/done", {}));
  assert.equal(snap.tasks.find(t => t.id === "proj-rent001").blocked, false);
  assert.equal(snap.tasks.find(t => t.id === "proj-gate001").archived, true);
  snap = await ok(await post(env, "/house/tasks/proj-gate001/again", { every: 2, unit: "year" }));
  const gate = snap.tasks.find(t => t.id === "proj-gate001");
  assert.deepEqual([gate.archived, gate.dueDate, gate.repeatEvery, gate.repeatUnit], [false, "2029-06-21", 2, "year"]);
  assert.equal((await post(env, "/house/projects", { id: "h-sys-x", placeId: "place-home1", title: "x", blockedBy: "h-sys-x" })).status, 400);
});

test("the record: parts, measurements, a list on a system, history", D1, async () => {
  const { env } = await withHouse();
  await ok(await post(env, "/house/systems", { id: "sys-sprink01", placeId: "place-home1", guide: "sprinklers" }));
  await ok(await post(env, "/house/items", { id: "item-led00001", placeId: "place-home1", kind: "part", name: "Porch light bulb", value: "4", url: "https://example.com/trim" }));
  await ok(await post(env, "/house/items", { id: "item-zone0001", placeId: "place-home1", systemId: "sys-sprink01", kind: "entry", name: "1: front lawn", value: "15 min" }));
  const snap = await ok(await post(env, "/house/history", { id: "hist-ac000001", placeId: "place-home1", title: "Dishwasher leaked", happened: "May 2027", fix: "Tightened the supply line", solved: true }));
  assert.equal(snap.items.length, 2);
  assert.equal(snap.history[0].solved, true);
  assert.equal((await post(env, "/house/items", { id: "item-zone0002", placeId: "place-home1", kind: "entry", name: "2" })).status, 400);
  assert.equal((await post(env, "/house/items", { id: "item-bad00001", placeId: "place-home1", kind: "car", name: "x" })).status, 400);
});

test("private facts reach adults only", D1, async () => {
  const { db, env } = await withHouse();
  await ok(await post(env, "/house/systems", { id: "sys-gate0001", placeId: "place-home1", guide: "other", label: "Front gate", extra: [{ name: "Code", value: "4821", private: true }, { name: "Opener", value: "LiftMaster" }] }));
  await ok(await post(env, "/house/items", { id: "item-wifi0001", placeId: "place-home1", kind: "note", name: "Wi-Fi", value: "hunter2", private: true }));
  const adult = await get(env);
  assert.equal(adult.systems[0].extra[0].value, "4821");
  const child = await get(as("sam", db));
  assert.equal(child.systems[0].extra[0].value, null);
  assert.equal(child.systems[0].extra[1].value, "LiftMaster");
  assert.equal(child.items[0].value, null);
  assert.equal((await post(as("sam", db), "/house/systems", { id: "sys-gate0001", placeId: "place-home1", guide: "other" })).status, 403);
});

test("a new release's guides re-plan every system on the next read", D1, async () => {
  const { db, env } = await withHouse();
  await ok(await post(env, "/house/systems", { id: "sys-hvac0001", placeId: "place-home1", guide: "hvac" }));
  await db.prepare("UPDATE household_meta SET v = 'old' WHERE k = 'house_guides'").run();
  await db.prepare("UPDATE tasks SET title = 'stale' WHERE id = 'h-sys-hvac0001-filter'").run();
  const snap = await get(env);
  assert.equal(snap.tasks.find(t => t.id === "h-sys-hvac0001-filter").title, "Change the AC filter");
});
