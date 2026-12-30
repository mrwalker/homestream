import { test } from "node:test";
import assert from "node:assert/strict";
import { handleHousehold, loadDueTasks, addInterval, nextDue, cleanTask, cleanPet, canComplete, canManage, leadDays } from "../app/worker/household.js";
import { ensureSchema, SCHEMA_VERSION } from "../app/worker/db/migrations.js";
import { byId } from "../app/worker/components/index.js";
import { memoryD1, ctxWith, HUB, NO_SQLITE } from "./helpers.js";

const D1 = { skip: NO_SQLITE };
const BASE = "https://hub.example.com/api/household";

// DEV_MEMBER stands in for a verified sign-in (access.test.js covers the real check).
const as = (member, db) => ({ HUB_DB: db, ...(member ? { DEV_MEMBER: member } : {}) });
// "Now" in these tests is 2027-06-21, noon Pacific.
const NOW = { now: Date.parse("2027-06-21T19:00:00Z") };
const get = env => handleHousehold(new Request(BASE), env, HUB, "", NOW);
const JSON_BODY = { "Content-Type": "application/json" };
const post = (env, path, body) => handleHousehold(new Request(BASE + path, { method: "POST", headers: JSON_BODY, body: JSON.stringify(body ?? {}) }), env, HUB, path, NOW);

const PET = { id: "pet-biscuit", name: "Biscuit", species: "dog" };
const task = (extra = {}) => ({ id: "task-rabies", area: "pets", kind: "vaccination", title: "Rabies shot", petId: PET.id, dueDate: "2027-06-30", ...extra });

/** A database with one pet, as an adult. */
async function withPet() {
  const db = memoryD1();
  const env = as("alex", db);
  assert.equal((await post(env, "/pets", PET)).status, 200);
  return { db, env };
}

// ─── Dates ────────────────────────────────────────────────────────────────────

test("intervals keep the day of the month, or its last day", () => {
  assert.equal(addInterval("2027-06-21", 3, "day"), "2027-06-24");
  assert.equal(addInterval("2027-06-21", 2, "week"), "2027-07-05");
  assert.equal(addInterval("2027-01-31", 1, "month"), "2027-02-28");
  assert.equal(addInterval("2027-11-15", 3, "month"), "2028-02-15");
  assert.equal(addInterval("2028-02-29", 1, "year"), "2029-02-28");
});

test("a task repeats from the day it was done, or keeps to its schedule", () => {
  const filter = { repeatEvery: 3, repeatUnit: "month", repeatFrom: "done", dueDate: "2027-06-01" };
  assert.equal(nextDue(filter, "2027-06-21"), "2027-09-21", "three months after it was changed");
  const pill = { repeatEvery: 1, repeatUnit: "month", repeatFrom: "due", dueDate: "2027-06-01" };
  assert.equal(nextDue(pill, "2027-06-04"), "2027-07-01", "given late, still due on the 1st");
  assert.equal(nextDue(pill, "2027-05-30"), "2027-07-01", "given early, it counts for June's");
  assert.equal(nextDue(pill, "2027-08-15"), "2027-09-01", "skipped months aren't owed");
  assert.equal(nextDue({ dueDate: "2027-06-01" }, "2027-06-01"), null, "a one-off doesn't repeat");
});

// ─── Validation and permissions ───────────────────────────────────────────────

test("tasks and pets are validated", () => {
  const known = { memberIds: new Set(["alex", "sam"]), petIds: new Set([PET.id]) };
  assert.equal(cleanTask(task({ title: "  Rabies   shot " }), known).task.title, "Rabies shot");
  assert.match(cleanTask(task({ id: "x" }), known).error, /^id:/);
  assert.match(cleanTask(task({ area: "garden" }), known).error, /^area:/);
  assert.match(cleanTask(task({ kind: "chore" }), known).error, /^kind:/);
  assert.match(cleanTask(task({ title: " " }), known).error, /^title:/);
  assert.match(cleanTask(task({ petId: "pet-nobody" }), known).error, /^petId:/);
  assert.match(cleanTask(task({ petId: null }), known).error, /^petId:/);
  assert.match(cleanTask(task({ assignee: "pat" }), known).error, /^assignee:/);
  assert.match(cleanTask(task({ dueDate: "June 30" }), known).error, /^dueDate:/);
  assert.match(cleanTask(task({ dueDate: "2027-13-40" }), known).error, /^dueDate:/);
  assert.match(cleanTask(task({ dueTime: "3pm" }), known).error, /^dueTime:/);
  assert.match(cleanTask(task({ repeatEvery: 0, repeatUnit: "month" }), known).error, /^repeatEvery:/);
  assert.match(cleanTask(task({ repeatEvery: 2, repeatUnit: "fortnight" }), known).error, /^repeatUnit:/);
  assert.match(cleanTask(task({ leadDays: 400 }), known).error, /^leadDays:/);
  assert.match(cleanTask(task({ url: "javascript:alert(1)" }), known).error, /^url:/);
  assert.equal(cleanTask(task({ repeatUnit: "month" }), known).task.repeatUnit, null, "a unit without a number doesn't repeat");
  assert.match(cleanPet({ id: "pet-biscuit", name: "" }).error, /^name:/);
  assert.match(cleanPet({ ...PET, birthday: "last spring" }).error, /^birthday:/);
});

test("adults manage; a child completes only their own chore; guests don't write", () => {
  const adult = { id: "alex", role: "adult" }, child = { id: "sam", role: "child" }, guest = { id: "pat", role: "guest" };
  assert.equal(canManage(adult), true);
  for (const v of [child, guest, null]) assert.equal(canManage(v), false);
  const dishes = { kind: "chore", assignee: "sam" };
  assert.equal(canComplete(adult, dishes), true);
  assert.equal(canComplete(child, dishes), true);
  assert.equal(canComplete(child, { kind: "chore", assignee: "riley" }), false, "someone else's chore");
  assert.equal(canComplete(child, { kind: "vaccination", assignee: "sam" }), false, "not a chore");
  assert.equal(canComplete(guest, dishes), false);
  assert.equal(canComplete(null, dishes), false);
});

// ─── A hub without a database ─────────────────────────────────────────────────

test("without a database, household records are simply off", async () => {
  assert.deepEqual(await (await get({})).json(), { enabled: false });
  assert.equal((await post({ DEV_MEMBER: "alex" }, "/pets", PET)).status, 503);
  assert.equal(await loadDueTasks({}, "2027-06-21"), null);
  assert.deepEqual(await byId["pet-portraits"].cards(ctxWith()), []);
});

// ─── The API ──────────────────────────────────────────────────────────────────

test("the schema is applied once, and again is a no-op", D1, async () => {
  const db = memoryD1();
  await ensureSchema(db);
  await ensureSchema(db);
  assert.equal((await db.prepare("SELECT MAX(version) AS v FROM schema_migrations").first()).v, SCHEMA_VERSION);
  // A second isolate against the same database finds it current.
  const again = { prepare: db.prepare, batch: db.batch };
  await ensureSchema(again);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM schema_migrations").first()).n, SCHEMA_VERSION);
});

test("an empty database answers, and makes no cards", D1, async () => {
  const db = memoryD1();
  const body = await (await get(as("alex", db))).json();
  assert.equal(body.enabled, true);
  assert.deepEqual([body.pets, body.tasks, body.log], [[], [], []]);
  assert.deepEqual(body.viewer, { id: "alex", name: "Alex", role: "adult" });
  assert.deepEqual(await loadDueTasks({ HUB_DB: db }, "2027-06-21"), []);
});

test("an adult adds a pet and a task, and edits them", D1, async () => {
  const { db, env } = await withPet();
  let body = await (await post(env, "/tasks", task({ provider: "Oak Vet", phone: "555-0100" }))).json();
  assert.deepEqual(body.tasks.map(t => [t.title, t.petName, t.dueDate, t.provider]), [["Rabies shot", "Biscuit", "2027-06-30", "Oak Vet"]]);
  body = await (await post(env, "/tasks", task({ title: "Rabies booster", dueDate: "2027-07-02" }))).json();
  assert.deepEqual(body.tasks.map(t => [t.title, t.dueDate, t.provider]), [["Rabies booster", "2027-07-02", null]], "the same id is an edit");
  body = await (await post(env, "/pets", { ...PET, name: "Biscuit II" })).json();
  assert.deepEqual(body.pets.map(p => p.name), ["Biscuit II"]);
  const row = await db.prepare("SELECT created_by, updated_by FROM tasks").first();
  assert.deepEqual(row, { created_by: "alex", updated_by: "alex" }, "who changed it comes from the sign-in");
});

test("who made a change can't be set from the request", D1, async () => {
  const { db, env } = await withPet();
  await post(env, "/tasks", task({ createdBy: "sam", updatedBy: "sam", created_by: "sam" }));
  await post(env, "/tasks/task-rabies/done", { doneBy: "sam", done_by: "sam" });
  assert.equal((await db.prepare("SELECT created_by FROM tasks").first()).created_by, "alex");
  assert.equal((await db.prepare("SELECT done_by FROM task_log").first()).done_by, "alex");
});

test("bad input is refused with what's wrong", D1, async () => {
  const { env } = await withPet();
  const res = await post(env, "/tasks", task({ dueDate: "soon" }));
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /^dueDate:/);
  const notJson = await handleHousehold(new Request(BASE + "/tasks", { method: "POST", headers: JSON_BODY, body: "{nope" }), env, HUB, "/tasks", NOW);
  assert.equal(notJson.status, 400);
  assert.equal((await post(env, "/tasks/task-missing/done")).status, 404);
  assert.equal((await post(env, "/nonsense")).status, 404);
  assert.equal((await handleHousehold(new Request(BASE, { method: "DELETE" }), env, HUB, "", NOW)).status, 405);
});

test("a form posted from another site can't write", D1, async () => {
  const { env } = await withPet();
  // What a cross-site <form enctype="text/plain"> can send: JSON-shaped text, but not as JSON.
  for (const type of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data"]) {
    const req = new Request(BASE + "/pets", { method: "POST", headers: { "Content-Type": type }, body: JSON.stringify({ id: "pet-other1", name: "Other" }) });
    assert.equal((await handleHousehold(req, env, HUB, "/pets", NOW)).status, 415, type);
  }
  assert.equal((await (await get(env)).json()).pets.length, 1);
});

test("children, guests and strangers can't manage records", D1, async () => {
  const { db, env } = await withPet();
  await post(env, "/tasks", task());
  for (const [who, label] of [["sam", "a child"], ["pat", "a guest"]]) {
    const e = as(who, db);
    assert.equal((await post(e, "/pets", { id: "pet-other1", name: "Other" })).status, 403, `${label}: pets`);
    assert.equal((await post(e, "/tasks", task({ id: "task-other" }))).status, 403, `${label}: tasks`);
    assert.equal((await post(e, "/tasks/task-rabies/archive")).status, 403, `${label}: archive`);
    assert.equal((await post(e, "/tasks/task-rabies/done")).status, 403, `${label}: done`);
    assert.equal((await post(e, "/tasks/task-rabies/undo")).status, 403, `${label}: undo`);
    assert.equal((await get(e)).status, 200, `${label} can still read`);
  }
  const body = await (await get(as("alex", db))).json();
  assert.deepEqual([body.pets.length, body.tasks.length, body.tasks[0].archived, body.log.length], [1, 1, false, 0], "nothing changed");
});

test("with no way to check the sign-in, writes are refused and reads say why", D1, async () => {
  const { db } = await withPet();
  const env = { HUB_DB: db };   // no DEV_MEMBER, and HUB has no hub.access
  const res = await post(env, "/pets", { id: "pet-other1", name: "Other" });
  assert.equal(res.status, 503);
  assert.match((await res.json()).error, /hub\.access/);
  const body = await (await get(env)).json();
  assert.equal(body.viewer, null);
  assert.equal(body.can.manage, false);
  assert.match(body.problem, /hub\.access/);
  assert.equal(body.pets.length, 1, "reading still works");
});

test("DEV_MEMBER is ignored for a request that came through Cloudflare", D1, async () => {
  const { db } = await withPet();
  const req = new Request(BASE + "/pets", { method: "POST", headers: { ...JSON_BODY, "CF-Ray": "8a1b2c3d4e5f-DFW" }, body: JSON.stringify({ id: "pet-other1", name: "Other" }) });
  assert.equal((await handleHousehold(req, as("alex", db), HUB, "/pets", NOW)).status, 503);
});

test("done moves a repeating task on and logs it; undo puts it back", D1, async () => {
  const { env } = await withPet();
  await post(env, "/tasks", task({ dueDate: "2027-06-01", repeatEvery: 1, repeatUnit: "year", repeatFrom: "done" }));
  let body = await (await post(env, "/tasks/task-rabies/done", { doneOn: "2027-06-10", note: "3-year vaccine next time" })).json();
  assert.deepEqual(body.tasks.map(t => [t.dueDate, t.archived]), [["2028-06-10", false]]);
  assert.deepEqual(body.log.map(l => [l.title, l.doneOn, l.doneBy, l.note]), [["Rabies shot", "2027-06-10", "alex", "3-year vaccine next time"]]);
  body = await (await post(env, "/tasks/task-rabies/undo")).json();
  assert.deepEqual(body.tasks.map(t => [t.dueDate, t.archived]), [["2027-06-01", false]]);
  assert.deepEqual(body.log, []);
  assert.equal((await post(env, "/tasks/task-rabies/undo")).status, 400, "nothing left to undo");
});

test("done finishes a one-off; undo and archive bring it back or put it away", D1, async () => {
  const { env } = await withPet();
  await post(env, "/tasks", task({ id: "task-dental", kind: "vet-visit", title: "Dental cleaning", dueTime: "09:30" }));
  let body = await (await post(env, "/tasks/task-dental/done")).json();
  assert.equal(body.tasks[0].archived, true);
  assert.equal(body.log[0].doneOn, "2027-06-21", "done today unless told otherwise");
  assert.equal((await post(env, "/tasks/task-dental/done")).status, 400, "an archived task can't be done again");
  body = await (await post(env, "/tasks/task-dental/undo")).json();
  assert.deepEqual([body.tasks[0].archived, body.tasks[0].dueDate], [false, "2027-06-30"]);
  body = await (await post(env, "/tasks/task-dental/archive")).json();
  assert.equal(body.tasks[0].archived, true);
  body = await (await post(env, "/tasks/task-dental/archive", { archived: false })).json();
  assert.equal(body.tasks[0].archived, false);
  assert.equal((await post(env, "/tasks/task-dental/done", { doneOn: "2999-01-01" })).status, 400, "not in the future");
});

// ─── The house ────────────────────────────────────────────────────────────────

const houseTask = (extra = {}) => ({ id: "task-filter1", area: "house", kind: "maintenance", title: "HVAC filter", dueDate: "2027-06-18", repeatEvery: 3, repeatUnit: "month", ...extra });

test("house tasks: a fix can wait without a date; a pet can't be attached", D1, async () => {
  const { env } = await withPet();
  let res = await post(env, "/tasks", houseTask({ petId: PET.id }));
  assert.equal(res.status, 200);
  let body = await res.json();
  assert.equal(body.tasks[0].petId, null, "a house task belongs to no pet");
  assert.match((await (await post(env, "/tasks", houseTask({ id: "task-kind01", kind: "vaccination" }))).json()).error, /^kind:/);
  body = await (await post(env, "/tasks", { id: "task-squeak", area: "house", kind: "fix", title: "Squeaky door", dueDate: null, assignee: "alex" })).json();
  assert.deepEqual(body.tasks.filter(t => t.area === "house").map(t => [t.title, t.dueDate, t.assignee]), [["HVAC filter", "2027-06-18", null], ["Squeaky door", null, "alex"]]);
  body = await (await post(env, "/tasks/task-squeak/done")).json();
  assert.equal(body.tasks.find(t => t.id === "task-squeak").archived, true, "a fix is done once");
  body = await (await post(env, "/tasks/task-filter1/done", { doneOn: "2027-06-20" })).json();
  assert.equal(body.tasks.find(t => t.id === "task-filter1").dueDate, "2027-09-20");
  assert.deepEqual(body.log.map(l => [l.title, l.area]), [["HVAC filter", "house"], ["Squeaky door", "house"]]);
});

test("house tasks without a place: on the one house's card, or on a Home card", async () => {
  const t = (id, kind, title, dueDate, extra = {}) => ({ id, area: "house", kind, title, dueDate, dueTime: null, assignee: null, leadDays: null, provider: null, ...extra });
  const household = [
    t("a", "maintenance", "HVAC filter", "2027-06-02", { repeatEvery: 3, repeatUnit: "month" }),
    t("b", "service", "Lawn", "2027-06-23", { dueTime: "08:00", provider: "Green Co" }),
    t("c", "service", "Cleaning", "2027-06-28", { provider: "Sparkle" }),     // past a service's 2 days
    t("d", "fix", "Squeaky door", null),
    t("e", "maintenance", "Smoke detector batteries", "2027-06-21", { assignee: "sam" }),
    { ...t("f", "vaccination", "Rabies shot", "2027-06-21"), area: "pets", petId: "pet-x" },
  ];
  const homeCard = async (extra = {}) => (await byId["house-portraits"].cards(ctxWith({ places: [], household, ...extra })))[0];
  const home = await homeCard();
  assert.deepEqual([home.id, home.title, home.glance.headline, home.glance.detail], ["house-portraits:home", "House", "Home", "HVAC filter overdue"]);
  assert.deepEqual(home.data.next.map(n => [n.title, n.soon, n.note]), [
    ["HVAC filter", true, null], ["Smoke detector batteries", true, null], ["Lawn", true, "8:00 AM · Green Co"],
  ]);
  assert.deepEqual([home.data.place.id, home.data.photo, home.url], [null, null, "https://hub.example.com/household/#house"]);
  const [alex, sam] = HUB.members;
  assert.deepEqual((await homeCard({ view: alex })).data.next.map(n => n.title), ["HVAC filter", "Lawn", "Cleaning"]);
  assert.deepEqual((await homeCard({ view: sam })).data.next.map(n => n.title), ["Smoke detector batteries"]);
  const [maple] = await byId["house-portraits"].cards(ctxWith({ places: [{ id: "place-home1", name: "Maple St", photos: [] }], household }));
  assert.deepEqual([maple.id, maple.glance.headline, maple.data.next[0].title], ["house-portraits:place-home1", "Maple St", "HVAC filter"], "one house has them all");
  assert.deepEqual(await byId["house-portraits"].cards(ctxWith({ places: [], household: [] })), [], "no places, no tasks: no card");
});

// ─── The planner's export ─────────────────────────────────────────────────────

const exportReq = (token, query = "") => new Request(`${BASE}/export${query}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
const exportAs = (env, token, query) => handleHousehold(exportReq(token, query), { ...env, PUBLISH_TOKEN: "pub-secret" }, HUB, "/export", NOW);

test("the export needs the publish token, and a sign-in isn't enough", D1, async () => {
  const { env } = await withPet();
  assert.equal((await exportAs(env, null)).status, 401);
  assert.equal((await exportAs(env, "wrong")).status, 401);
  assert.equal((await handleHousehold(exportReq("pub-secret"), env, HUB, "/export", NOW)).status, 503, "no PUBLISH_TOKEN on the Worker");
  assert.equal((await exportAs(env, "pub-secret")).status, 200);
});

test("without a database the export says it's off", async () => {
  assert.deepEqual(await (await exportAs({}, "pub-secret")).json(), { enabled: false });
});

test("the export has what's due soon or overdue, and what was lately done, by name", D1, async () => {
  const { env } = await withPet();
  await post(env, "/tasks", task({ id: "task-late01", kind: "medication", title: "Heartworm pill", dueDate: "2027-06-01", repeatEvery: 1, repeatUnit: "month", repeatFrom: "due" }));
  await post(env, "/tasks", task({ id: "task-soon01", dueDate: "2027-06-30", provider: "Oak Vet" }));
  await post(env, "/tasks", task({ id: "task-far001", dueDate: "2027-09-01" }));
  await post(env, "/tasks", task({ id: "task-brush1", kind: "grooming", title: "Brush", dueDate: "2027-06-15", assignee: "sam", repeatEvery: 1, repeatUnit: "week" }));
  await post(env, "/tasks/task-brush1/done", { doneOn: "2027-06-20", note: "Matted behind the ears" });
  const body = await (await exportAs(env, "pub-secret")).json();
  assert.equal(body.today, "2027-06-21");
  assert.deepEqual(body.pets, [{ name: "Biscuit", species: "dog", birthday: null, notes: null }]);
  assert.deepEqual(body.tasks.map(t => [t.title, t.pet, t.dueDate, t.daysUntil, t.overdue, t.repeats]), [
    ["Heartworm pill", "Biscuit", "2027-06-01", -20, true, "every month"],
    ["Brush", "Biscuit", "2027-06-27", 6, false, "every week"],
    ["Rabies shot", "Biscuit", "2027-06-30", 9, false, null],
  ], "the far-off task waits");
  assert.equal(body.tasks[1].assignee, "Sam");
  assert.deepEqual(body.recent, [{ title: "Brush", area: "pets", pet: "Biscuit", place: null, doneOn: "2027-06-20", doneBy: "Alex", note: "Matted behind the ears" }]);
  const wider = await (await exportAs(env, "pub-secret", "?days=90")).json();
  assert.equal(wider.days, 60, "at most 60 days ahead");
  assert.equal(wider.tasks.length, 3, "September is still past 60 days");
  assert.ok(!JSON.stringify(body).includes("task-"), "names, not ids");
});

// ─── Cards ────────────────────────────────────────────────────────────────────

test("the stream reads what could show today, with one query's worth of rows", D1, async () => {
  const { db, env } = await withPet();
  await post(env, "/tasks", task({ id: "task-soon01", dueDate: "2027-07-10" }));
  await post(env, "/tasks", task({ id: "task-far001", dueDate: "2027-12-01" }));
  await post(env, "/tasks", task({ id: "task-nodate", dueDate: null }));
  await post(env, "/tasks", task({ id: "task-gone01", dueDate: "2027-06-22" }));
  await post(env, "/tasks/task-gone01/archive");
  const due = await loadDueTasks({ HUB_DB: db }, "2027-06-21");
  assert.deepEqual(due.map(t => [t.id, t.petName]), [["task-soon01", "Biscuit"]]);
});

test("a task leads its pet's card once it's within its lead days, or overdue", async () => {
  const pets = [{ id: "pet-biscuit", name: "Biscuit", species: "Dog", birthday: "2023-01-10", photos: [] }];
  const t = (id, kind, title, dueDate, extra = {}) => ({ id, area: "pets", kind, title, petId: "pet-biscuit", dueDate, dueTime: null, assignee: null, leadDays: null, ...extra });
  const card = async household => (await byId["pet-portraits"].cards(ctxWith({ pets, household })))[0];
  // Today is 2027-06-21. Grooming leads 14 days ahead.
  let c = await card([t("e", "grooming", "Bath", "2027-07-15")]);
  assert.deepEqual([c.glance.detail, c.data.next[0].soon], ["4 years old", false], "further off than grooming's 14 days");
  const haircut = t("f", "grooming", "Haircut", "2027-07-15", { leadDays: 30 });
  c = await card([haircut]);
  assert.deepEqual([c.glance.detail, c.data.next[0].soon], ["Haircut Thu, Jul 15", true], "its own lead time");
  assert.equal(leadDays(haircut), 30);
  c = await card([
    t("a", "medication", "Heartworm pill", "2027-06-04", { repeatEvery: 1, repeatUnit: "month" }),
    t("c", "vet-visit", "Checkup", "2027-06-23", { booked: true, apptDate: "2027-06-22", apptTime: "15:30", provider: "Oak Vet" }),
    t("d", "vaccination", "Rabies shot", "2027-06-30"),
  ]);
  assert.equal(c.glance.detail, "Heartworm pill overdue");
  assert.deepEqual(c.data.next.map(n => [n.title, n.when, n.note]), [
    ["Heartworm pill", "overdue since Jun 4", null], ["Checkup", "Tomorrow", "3:30 PM · Oak Vet"], ["Rabies shot", "Wed, Jun 30", "not booked yet"],
  ], "a booked appointment's date is what counts");
});

test("a member's view lists the tasks that are theirs; unassigned ones are for the adults", async () => {
  const [alex, sam] = HUB.members;
  const pets = [{ id: "pet-biscuit", name: "Biscuit", species: "Dog", photos: [] }];
  const household = [
    { id: "a", area: "pets", kind: "grooming", title: "Brush", petId: "pet-biscuit", dueDate: "2027-06-21", assignee: "sam" },
    { id: "b", area: "pets", kind: "grooming", title: "Bath", petId: "pet-biscuit", dueDate: "2027-06-22", assignee: null },
  ];
  const titles = async view => (await byId["pet-portraits"].cards(ctxWith({ pets, household, view })))[0].data.next.map(n => n.title);
  assert.deepEqual(await titles(null), ["Brush", "Bath"]);
  assert.deepEqual(await titles(alex), ["Bath"]);
  assert.deepEqual(await titles(sam), ["Brush"]);
});

// ─── Places, groups, booking and stays (v2.3) ─────────────────────────────────

const DOGS = [["pet-peppr1", "Pepper"], ["pet-mochi1", "Mochi"], ["pet-waffl1", "Waffles"], ["pet-junip1", "Juniper"]];

/** A database with four dogs, as an adult. */
async function withDogs() {
  const db = memoryD1();
  const env = as("alex", db);
  for (const [id, name] of DOGS) assert.equal((await post(env, "/pets", { id, name, species: "Dog" })).status, 200);
  return { db, env };
}

/** The same task for several dogs, as the page sends it. */
const forDogs = (groupId, ids, extra) => ({ tasks: ids.map(id => ({ id: `${groupId}-${id.slice(4)}`, area: "pets", petId: id, groupId, ...extra })) });

test("places: a house task belongs to a place, and is on that house's card", D1, async () => {
  const { env } = await withDogs();
  let body = await (await post(env, "/places", { id: "place-home1", name: "Home", address: "1 Main St" })).json();
  body = await (await post(env, "/places", { id: "place-farm1", name: "The farm" })).json();
  assert.deepEqual(body.places.map(p => p.name), ["Home", "The farm"]);
  const places = body.places;
  assert.match((await (await post(env, "/tasks", houseTask({ placeId: "place-nope1" }))).json()).error, /^placeId:/);
  body = await (await post(env, "/tasks", houseTask({ placeId: "place-farm1", dueDate: "2027-06-22" }))).json();
  assert.equal(body.tasks[0].placeName, "The farm");
  const cards = await byId["house-portraits"].cards(ctxWith({ places, household: body.tasks }));
  assert.deepEqual(cards.map(c => [c.glance.headline, c.glance.detail]), [["Home", "Nothing due soon"], ["The farm", "HVAC filter tomorrow"]]);
  assert.equal((await post(as("sam", env.HUB_DB), "/places", { id: "place-kid01", name: "Fort" })).status, 403, "only adults");
});

test("a task for several dogs: one card while they share a day, each dog its own history", D1, async () => {
  const { env } = await withDogs();
  const all = DOGS.map(d => d[0]);
  let body = await (await post(env, "/tasks", forDogs("grp-heart1", all, { kind: "medication", title: "Heartworm pill", dueDate: "2027-06-22", repeatEvery: 1, repeatUnit: "month", repeatFrom: "due" }))).json();
  assert.equal(body.tasks.length, 4);
  const dogs = DOGS.map(([id, name]) => ({ id, name, species: "Dog" }));
  const portraits = async tasks => (await byId["pet-portraits"].cards(ctxWith({ pets: dogs, household: tasks }))).map(c => [c.glance.headline, c.glance.detail]);
  assert.deepEqual(await portraits(body.tasks), DOGS.map(([, name]) => [name, "Heartworm pill tomorrow"]));

  // Mochi gets hers early: just Mochi moves on.
  body = await (await post(env, "/tasks/grp-heart1-mochi1/done")).json();
  const mochi = body.tasks.find(t => t.petName === "Mochi");
  assert.equal(mochi.dueDate, "2027-07-22");
  assert.deepEqual(await portraits(body.tasks.filter(t => !t.archived)), [
    ["Pepper", "Heartworm pill tomorrow"], ["Mochi", "Dog"], ["Waffles", "Heartworm pill tomorrow"], ["Juniper", "Heartworm pill tomorrow"],
  ], "Mochi's next one is a month off");

  // The rest together, then undo that in one go.
  body = await (await post(env, "/tasks/grp-heart1-peppr1/done", { group: true })).json();
  assert.deepEqual([...new Set(body.tasks.map(t => t.dueDate))], ["2027-07-22"], "every dog moved on, and Mochi, already there, didn't move again");
  const action = body.log[0].actionId;
  assert.equal(body.log.filter(l => l.actionId === action).length, 3, "the three that shared the card");
  body = await (await post(env, "/undo", { actionId: action })).json();
  assert.deepEqual(body.tasks.map(t => [t.petName, t.dueDate]).sort(), [["Juniper", "2027-06-22"], ["Mochi", "2027-07-22"], ["Pepper", "2027-06-22"], ["Waffles", "2027-06-22"]]);
  assert.equal(body.log.length, 1, "Mochi's own done stays");
});

test("booking: an appointment has its own date and time, and done uses it up", D1, async () => {
  const { env } = await withDogs();
  let body = await (await post(env, "/tasks", forDogs("grp-teeth1", ["pet-peppr1"], { kind: "dental", title: "Teeth cleaning", dueDate: "2027-07-01", repeatEvery: 1, repeatUnit: "year", provider: "Oak Vet" }))).json();
  const pepper = [{ id: "pet-peppr1", name: "Pepper", species: "Dog" }];
  const next = async tasks => (await byId["pet-portraits"].cards(ctxWith({ pets: pepper, household: tasks })))[0].data.next[0];
  let n = await next(body.tasks);
  assert.deepEqual([n.title, n.when, n.note], ["Teeth cleaning", "Thu, Jul 1", "not booked yet"]);
  const booked = { ...body.tasks[0], booked: true, apptDate: "2027-06-24", apptTime: "09:30" };
  body = await (await post(env, "/tasks", booked)).json();
  n = await next(body.tasks);
  assert.deepEqual([n.when, n.note], ["Thu, Jun 24", "9:30 AM · Oak Vet"], "the appointment, not the due date");
  assert.match((await (await post(env, "/tasks", { ...booked, apptTime: "9:30am" })).json()).error, /^apptTime:/);
  body = await (await post(env, "/tasks/grp-teeth1-peppr1/done", { doneOn: "2027-06-21" })).json();
  assert.deepEqual([body.tasks[0].dueDate, body.tasks[0].booked, body.tasks[0].apptDate], ["2028-06-21", false, null], "next year's isn't booked yet");
  body = await (await post(env, "/tasks/grp-teeth1-peppr1/undo")).json();
  assert.deepEqual([body.tasks[0].dueDate, body.tasks[0].booked, body.tasks[0].apptDate, body.tasks[0].apptTime], ["2027-07-01", true, "2027-06-24", "09:30"], "undo restores the booking");
});

test("boarding: a stay for some of the dogs, shown until they're home", D1, async () => {
  const { env } = await withDogs();
  const stay = { kind: "boarding", title: "Boarding", dueDate: "2027-06-25", endDate: "2027-06-29", provider: "Paws Inn" };
  assert.match((await (await post(env, "/tasks", forDogs("grp-stay01", ["pet-peppr1"], { ...stay, endDate: "2027-06-20" }))).json()).error, /endDate:/);
  let body = await (await post(env, "/tasks", forDogs("grp-stay01", ["pet-peppr1", "pet-mochi1"], stay))).json();
  const dogs = DOGS.map(([id, name]) => ({ id, name, species: "Dog" }));
  const card = async (today, tasks = body.tasks) => (await byId["pet-portraits"].cards(ctxWith({ pets: dogs, household: tasks, now: new Date(`${today}T19:00:00Z`) })))[0];
  let c = await card("2027-06-21");
  assert.deepEqual([c.glance.headline, c.glance.detail, c.data.next[0].note], ["Pepper", "Boarding Fri, Jun 25", "not booked yet"]);
  body = await (await post(env, "/tasks", { tasks: body.tasks.map(t => ({ ...t, booked: true, apptDate: "2027-06-25", apptTime: "08:00" })) })).json();
  c = await card("2027-06-21");
  assert.equal(c.data.next[0].note, "8:00 AM · Paws Inn");
  c = await card("2027-06-27");
  assert.deepEqual([c.glance.detail, c.data.next[0].overdue, c.data.next[0].note], ["Boarding now", false, "home Tue, Jun 29 · Paws Inn"], "a stay that's on isn't overdue");
  c = await card("2027-06-29");
  assert.equal(c.data.next[0].note, "home today · Paws Inn");
  c = await card("2027-06-30");
  assert.equal(c.glance.detail, "Boarding overdue", "until someone marks it done");
  body = await (await post(env, "/tasks/grp-stay01-peppr1/done", { group: true })).json();
  assert.ok(body.tasks.every(t => t.archived), "a one-off stay is finished");
});

test("editing a group: change them all, add a dog, take one out", D1, async () => {
  const { env } = await withDogs();
  let body = await (await post(env, "/tasks", forDogs("grp-rabie1", ["pet-peppr1", "pet-mochi1"], { kind: "vaccination", title: "Rabies", dueDate: "2027-08-01" }))).json();
  const edit = forDogs("grp-rabie1", ["pet-peppr1", "pet-waffl1"], { kind: "vaccination", title: "Rabies (3-year)", dueDate: "2027-08-01", repeatEvery: 3, repeatUnit: "year" });
  body = await (await post(env, "/tasks", { ...edit, archive: ["grp-rabie1-mochi1"] })).json();
  assert.deepEqual(body.tasks.map(t => [t.petName, t.title, t.archived]).sort(), [["Mochi", "Rabies", true], ["Pepper", "Rabies (3-year)", false], ["Waffles", "Rabies (3-year)", false]]);
  const tooMany = { tasks: Array.from({ length: 51 }, (_, i) => ({ ...edit.tasks[0], id: `task-many${String(i).padStart(2, "0")}` })) };
  assert.equal((await post(env, "/tasks", tooMany)).status, 400);
  const bad = await (await post(env, "/tasks", { tasks: [edit.tasks[0], { ...edit.tasks[1], dueDate: "soon" }] })).json();
  assert.match(bad.error, /^tasks\[1\]\.dueDate:/, "says which one");
});

test("the migration from v2.2 keeps tasks and their history", D1, async () => {
  const db = memoryD1();
  // A v2.2 database: migration 1 only, with a task done once.
  const { MIGRATIONS } = await import("../app/worker/db/migrations.js");
  db.sqlite.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)");
  for (const s of MIGRATIONS[0].statements) db.sqlite.exec(s);
  db.sqlite.exec("INSERT INTO schema_migrations VALUES (1, 0)");
  db.sqlite.exec("INSERT INTO tasks (id, area, kind, title, due_date, repeat_every, repeat_unit, created_at, updated_at) VALUES ('task-septic', 'house', 'service', 'Septic', '2027-09-01', 1, 'year', 0, 0)");
  db.sqlite.exec("INSERT INTO task_log (id, task_id, done_on, due_before, created_at) VALUES ('log-1', 'task-septic', '2026-09-01', '2026-09-01', 0)");
  const env = as("alex", db);
  let body = await (await get(env)).json();
  assert.deepEqual(body.tasks.map(t => [t.title, t.placeId, t.booked]), [["Septic", null, false]]);
  body = await (await post(env, "/tasks/task-septic/undo")).json();
  assert.equal(body.tasks[0].dueDate, "2026-09-01", "a pre-v2.3 log row still undoes");
});

test("a save that never arrived is reported, and logged", async () => {
  const logged = [];
  const log = console.log;
  console.log = s => logged.push(s);
  try {
    const res = await handleHousehold(new Request(`${BASE}/diag?path=%2Fpets&error=Load%20failed&name=TypeError`, { headers: { "User-Agent": "iPhone Safari" } }), {}, HUB, "/diag", NOW);
    assert.equal(res.status, 204);
  } finally { console.log = log; }
  assert.deepEqual(JSON.parse(logged[0]), { household: "save-failed", path: "/pets", error: "Load failed", name: "TypeError", online: "", resent: "", page: "", ua: "iPhone Safari" });
});

// ─── Pet photos and portraits (v2.5) ──────────────────────────────────────────

// The smallest real JPEG and PNG starts are enough for the checks.
const JPEG = "data:image/jpeg;base64," + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]).toString("base64");
const PNG_AS_JPEG = "data:image/jpeg;base64," + Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString("base64");

test("an adult adds and removes a pet's photo; it's served back exactly", D1, async () => {
  const { db, env } = await withPet();
  assert.match((await (await post(env, `/pets/${PET.id}/photo`, { data: "data:image/gif;base64,R0lGOD" })).json()).error, /JPEG, PNG or WebP/);
  assert.match((await (await post(env, `/pets/${PET.id}/photo`, { data: PNG_AS_JPEG })).json()).error, /isn't a JPEG/);
  const big = "data:image/jpeg;base64," + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(1_100_000)]).toString("base64");
  assert.match((await (await post(env, `/pets/${PET.id}/photo`, { data: big })).json()).error, /at most 1000 KB/);
  assert.equal((await post(as("sam", db), `/pets/${PET.id}/photo`, { data: JPEG })).status, 403, "a child can't");
  assert.equal((await post(env, "/pets/pet-nobody/photo", { data: JPEG })).status, 404);
  let body = await (await post(env, `/pets/${PET.id}/photo`, { data: JPEG, width: 1600, height: 1200 })).json();
  const [photo] = body.pets[0].photos;
  assert.deepEqual([photo.width, photo.height], [1600, 1200]);
  assert.ok(!JSON.stringify(body).includes(JPEG.slice(30)), "the page gets no image data, just ids");
  const res = await handleHousehold(new Request(`${BASE}/photo/${photo.id}`), env, HUB, `/photo/${photo.id}`, NOW);
  assert.equal(res.headers.get("Content-Type"), "image/jpeg");
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), Buffer.from(JPEG.split(",")[1], "base64"));
  body = await (await post(env, `/photos/${photo.id}/remove`)).json();
  assert.deepEqual(body.pets[0].photos, []);
});

test("no more than ten photos of one pet", D1, async () => {
  const { env } = await withPet();
  for (let i = 0; i < 10; i++) assert.equal((await post(env, `/pets/${PET.id}/photo`, { data: JPEG })).status, 200);
  assert.match((await (await post(env, `/pets/${PET.id}/photo`, { data: JPEG })).json()).error, /No more than 10/);
});

test("a portrait per pet: its photo, its age, and what's next for it", async () => {
  const pets = [
    { id: "pet-biscuit", name: "Biscuit", species: "Dog", birthday: "2023-01-10", photos: [{ id: "photo-a", width: 1600, height: 1200 }, { id: "photo-b", width: 1200, height: 1600 }] },
    { id: "pet-pepper1", name: "Pepper", species: "Dog", birthday: null, photos: [] },
  ];
  const household = [
    { id: "t1", area: "pets", kind: "vaccination", title: "Rabies shot", petId: "pet-biscuit", dueDate: "2027-07-30" },
    { id: "t2", area: "pets", kind: "medication", title: "Heartworm pill", petId: "pet-biscuit", dueDate: "2027-06-22" },
    { id: "t3", area: "pets", kind: "grooming", title: "Bath", petId: "pet-biscuit", dueDate: "2027-06-10" },
    { id: "t4", area: "pets", kind: "dental", title: "Teeth cleaning", petId: "pet-biscuit", dueDate: "2027-08-30" },
    { id: "t5", area: "house", kind: "maintenance", title: "Filter", dueDate: "2027-06-21" },
  ];
  const cards = await byId["pet-portraits"].cards(ctxWith({ pets, household }));
  assert.deepEqual(cards.map(c => [c.id, c.title, c.glance.headline, c.glance.detail]), [
    ["pet-portraits:pet-biscuit", "Dogs", "Biscuit", "Bath overdue"],
    ["pet-portraits:pet-pepper1", "Dogs", "Pepper", "Dog"],
  ]);
  const [biscuit, pepper] = cards;
  assert.equal(biscuit.data.pet.age, "4 years old");
  assert.deepEqual(biscuit.data.next.map(n => [n.title, n.when]), [["Bath", "overdue since Jun 10"], ["Heartworm pill", "Tomorrow"], ["Rabies shot", "Fri, Jul 30"]]);
  assert.match(biscuit.glance.image, /^https:\/\/hub\.example\.com\/api\/stream\/image\/pet-portraits%3Apet-biscuit\?v=photo-[ab]$/);
  assert.equal(pepper.glance.image, undefined, "no photo, no image");
  assert.equal(pepper.data.photo, null);
  // Each turn shows the next photo.
  const later = await byId["pet-portraits"].cards(ctxWith({ pets, household, now: new Date("2027-06-21T19:10:00Z") }));
  assert.notEqual(later[0].data.photo.url, biscuit.data.photo.url);
  assert.deepEqual(await byId["pet-portraits"].cards(ctxWith({ pets: [] })), []);
});

test("a portrait's image comes through the stream's image route", D1, async () => {
  const { db, env } = await withPet();
  const body = await (await post(env, `/pets/${PET.id}/photo`, { data: JPEG })).json();
  const { handleStream } = await import("../app/worker/stream.js");
  const photoId = body.pets[0].photos[0].id;
  const res = await handleStream(new Request(`https://hub.example.com/api/stream/image/pet-portraits%3A${PET.id}?v=${photoId}`), { HUB_DB: db }, HUB, async () => [], `/image/pet-portraits%3A${PET.id}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Content-Type"), "image/jpeg");
  const none = await handleStream(new Request("https://hub.example.com/api/stream/image/pet-portraits%3Apet-nobody"), { HUB_DB: db }, HUB, async () => [], "/image/pet-portraits%3Apet-nobody");
  assert.equal(none.status, 404);
});

test("a portrait's title names the kind of pet", async () => {
  const { titleFor } = await import("../app/worker/components/pet-portraits.js");
  assert.equal(titleFor([{ species: "Dog" }, { species: "dog" }]), "Dogs");
  assert.equal(titleFor([{ species: "Cat" }]), "Cats");
  assert.equal(titleFor([{ species: "Dog" }, { species: "Cat" }]), "Pets");
  assert.equal(titleFor([{ species: null }]), "Pets");
});

test("a portrait's tasks say what the task's own card would", async () => {
  const pets = [{ id: "pet-biscuit", name: "Biscuit", species: "Dog", photos: [] }];
  const household = [
    { id: "t1", area: "pets", kind: "vet-visit", title: "Checkup", petId: "pet-biscuit", dueDate: "2027-06-25", booked: false },
    { id: "t2", area: "pets", kind: "vet-visit", title: "Dental", petId: "pet-biscuit", dueDate: "2027-06-23", booked: true, apptDate: "2027-06-23", apptTime: "15:30", provider: "Dr. Lee" },
    { id: "t3", area: "pets", kind: "boarding", title: "Boarding", petId: "pet-biscuit", dueDate: "2027-06-19", booked: true, apptDate: "2027-06-19", endDate: "2027-06-24", provider: "Happy Tails" },
  ];
  const [card] = await byId["pet-portraits"].cards(ctxWith({ pets, household }));
  assert.deepEqual(card.data.next.map(n => [n.title, n.note]), [
    ["Boarding", "home Thu, Jun 24 · Happy Tails"], ["Dental", "3:30 PM · Dr. Lee"], ["Checkup", "not booked yet"],
  ]);
});

// ─── Place photos and house portraits (v2.11) ─────────────────────────────────

test("an adult adds and removes a place's photo; it's served back exactly", D1, async () => {
  const db = memoryD1();
  const env = as("alex", db);
  await post(env, "/places", { id: "place-home1", name: "Home", address: "1 Main St" });
  assert.equal((await post(as("sam", db), "/places/place-home1/photo", { data: JPEG })).status, 403, "a child can't");
  assert.equal((await post(env, "/places/place-nobody/photo", { data: JPEG })).status, 404);
  let body = await (await post(env, "/places/place-home1/photo", { data: JPEG, width: 1600, height: 1200 })).json();
  const [photo] = body.places[0].photos;
  assert.deepEqual([photo.width, photo.height], [1600, 1200]);
  const res = await handleHousehold(new Request(`${BASE}/photo/${photo.id}`), env, HUB, `/photo/${photo.id}`, NOW);
  assert.equal(res.headers.get("Content-Type"), "image/jpeg");
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), Buffer.from(JPEG.split(",")[1], "base64"));
  const { handleStream } = await import("../app/worker/stream.js");
  const img = await handleStream(new Request(`https://hub.example.com/api/stream/image/house-portraits%3Aplace-home1?v=${photo.id}`), { HUB_DB: db }, HUB, async () => [], "/image/house-portraits%3Aplace-home1");
  assert.equal(img.status, 200);
  body = await (await post(env, `/photos/${photo.id}/remove`)).json();
  assert.deepEqual(body.places[0].photos, []);
});

test("a portrait per house: its photo and what's next there", async () => {
  const places = [
    { id: "place-home1", name: "Home", address: "1 Main St", photos: [{ id: "photo-h", width: 1600, height: 1200 }] },
    { id: "place-farm1", name: "The farm", address: null, photos: [] },
  ];
  const household = [
    { id: "t1", area: "house", kind: "service", title: "Lawn service", placeId: "place-home1", dueDate: "2027-06-22" },
    { id: "t2", area: "house", kind: "maintenance", title: "HVAC filter", placeId: "place-home1", dueDate: "2027-06-18" },
    { id: "t3", area: "house", kind: "maintenance", title: "Smoke alarms", placeId: null, dueDate: "2027-06-20" },
    { id: "t4", area: "pets", kind: "grooming", title: "Bath", petId: "pet-x", dueDate: "2027-06-20" },
  ];
  const cards = await byId["house-portraits"].cards(ctxWith({ places, household }));
  assert.deepEqual(cards.map(c => [c.id, c.title, c.glance.headline, c.glance.detail]), [
    ["house-portraits:place-home1", "Houses", "Home", "HVAC filter overdue"],
    ["house-portraits:place-farm1", "Houses", "The farm", "Nothing due soon"],
    ["house-portraits:home", "Houses", "Home", "Smoke alarms overdue"],
  ], "a task with no place, with several places, is on a Home card");
  assert.deepEqual(cards[0].data.next.map(n => n.title), ["HVAC filter", "Lawn service"]);
  assert.equal(cards[0].data.place.address, "1 Main St");
  assert.match(cards[0].glance.image, /house-portraits%3Aplace-home1\?v=photo-h$/);
  assert.equal(cards[1].data.photo, null);
  assert.equal((await byId["house-portraits"].cards(ctxWith({ places: [places[0]], household })))[0].title, "House");
});
