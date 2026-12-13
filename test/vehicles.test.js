import { test } from "node:test";
import assert from "node:assert/strict";
import { VEHICLE_GUIDES, VEHICLE_GUIDE_BY_ID } from "../app/worker/house/vehicle-guides.js";
import { GUIDES } from "../app/worker/house/guides.js";
import { review, planTasks } from "../app/worker/house/engine.js";
import { cleanVehicle, mileageFrom } from "../app/worker/house/house.js";
import { handleHousehold } from "../app/worker/household.js";
import { byId } from "../app/worker/components/index.js";
import { memoryD1, ctxWith, HUB, NO_SQLITE } from "./helpers.js";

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
const task = (snap, id) => snap.tasks.find(t => t.id === id);

// ─── The guides ───────────────────────────────────────────────────────────────

test("every vehicle guide is well formed, and its ids don't clash with a house guide's", () => {
  const houseIds = new Set(GUIDES.map(g => g.id));
  for (const g of VEHICLE_GUIDES) {
    assert.ok(!houseIds.has(g.id), `${g.id}: a house guide has this id`);
    assert.ok(g.name && g.group && g.icon, `${g.id}: needs a name, group and icon`);
    const keys = new Set(g.questions.map(q => q.key));
    assert.equal(keys.size, g.questions.length, `${g.id}: a question asked twice`);
    for (const q of g.questions) {
      assert.ok(["choice", "yesno", "text", "number", "year", "date", "day", "miles"].includes(q.type), `${g.id}.${q.key}: type ${q.type}`);
      if (q.default != null) {
        const { error } = cleanVehicle({ id: "veh-check1", guide: g.id, label: "it", facts: { [q.key]: q.default } });
        assert.equal(error, undefined, `${g.id}.${q.key}: default ${q.default}: ${error}`);
      }
    }
    const rules = new Set();
    for (const r of g.routines) {
      assert.ok(r.id.length <= 14 && /^[a-z0-9-]+$/.test(r.id), `${g.id}.${r.id}: id`);
      assert.ok(!rules.has(r.id), `${g.id}.${r.id}: twice`);
      rules.add(r.id);
      assert.equal([r.every, r.on, r.due].filter(Boolean).length, 1, `${g.id}.${r.id}: exactly one of every, on or due`);
      if (r.miles) assert.ok(r.every && (r.needs ?? []).includes("miles"), `${g.id}.${r.id}: a mileage routine needs miles and months too`);
      for (const k of r.needs ?? []) assert.ok(keys.has(k), `${g.id}.${r.id}: needs ${k}, which isn't a question`);
      if (r.howto) assert.ok(r.howto.length <= 500, `${g.id}.${r.id}: howto too long`);
    }
  }
  assert.ok(VEHICLE_GUIDE_BY_ID.car.routines.some(r => r.kind === "paperwork"));
});

test("a car without its mileage keeps what it can, and says the mileage unlocks the rest", () => {
  const r = review(VEHICLE_GUIDE_BY_ID.car, {}, "Outback");
  assert.equal(r.unlocks[0].key, "miles");
  assert.equal(r.unlocks[0].count, 5, "oil, rotation, two filters and the transmission wait on the miles");
  assert.ok(r.routines.find(x => x.id === "brake-fluid").state === "kept");
  const known = review(VEHICLE_GUIDE_BY_ID.car, { miles: "42000", atfMiles: "60000" }, "Outback");
  assert.equal(known.routines.find(x => x.id === "oil").schedule, "every 7,500 miles or a year");
  assert.ok(known.assumed.includes("oilMiles"), "the oil interval is assumed until it's answered");
  assert.equal(review(VEHICLE_GUIDE_BY_ID.car, { miles: "1000", fuel: "electric" }).routines.find(x => x.id === "oil").state, "off");
});

test("mileage routines come due by the miles or the months, whichever is first", () => {
  const car = { id: "veh-outback", label: "Outback", facts: { miles: "50000", oilMiles: "5000" } };
  const guide = VEHICLE_GUIDE_BY_ID.car;
  const oil = ctx => planTasks(car, guide, TODAY, ctx).find(t => t.ruleId === "oil");
  // Never done: it starts within a couple of weeks, like any new routine.
  assert.ok(oil({}).due > TODAY && oil({}).due <= "2027-07-12");
  // Done today at 50,000, driven 12,000 a year: 5,000 miles is 153 days away, sooner than a year.
  const done = { "h-veh-outback-oil": { date: TODAY, miles: 50000 } };
  assert.equal(oil({ miles: 50000, perDay: 12000 / 365, done }).due, "2027-11-21");
  // Driven hardly at all: the year comes first.
  assert.equal(oil({ miles: 50000, perDay: 1, done }).due, "2028-06-21");
  // Already past the miles: due now.
  assert.equal(oil({ miles: 56000, perDay: 30, done }).due, TODAY);
  assert.equal(oil({}).kind, "maintenance");
  const reg = planTasks({ ...car, facts: { ...car.facts, registrationDue: "09-30" } }, guide, TODAY).find(t => t.ruleId === "registration");
  assert.deepEqual([reg.kind, reg.lead, reg.due], ["paperwork", 30, "2027-09-30"]);
});

test("a family's own note on a job leads that job's task notes", () => {
  const car = { id: "veh-outback", label: "Outback", facts: { miles: "50000", atfMiles: "60000" }, jobs: { atf: "Only the maker's fluid; the fill port is behind the battery." } };
  const atf = planTasks(car, VEHICLE_GUIDE_BY_ID.car, TODAY).find(t => t.ruleId === "atf");
  assert.match(atf.notes, /^Your note: Only the maker's fluid/);
});

test("how far a vehicle goes a day: from readings a month or more apart, else its miles a year", () => {
  assert.deepEqual(mileageFrom([], {}, TODAY), { miles: null, on: null, now: null, perDay: 12000 / 365 });
  const two = [{ read_on: "2027-06-01", miles: 41000 }, { read_on: "2027-03-03", miles: 38000 }];
  const m = mileageFrom(two, {}, TODAY);
  assert.equal(m.perDay, 3000 / 90);
  assert.equal(m.now, Math.round(41000 + (3000 / 90) * 20));
  // Readings too close together say little: the yearly answer stands.
  assert.equal(mileageFrom([{ read_on: "2027-06-01", miles: 41000 }, { read_on: "2027-05-25", miles: 40900 }], { milesPerYear: "8000" }, TODAY).perDay, 8000 / 365);
});

test("a vehicle needs a name; its mileage becomes a reading, not a fact", () => {
  assert.match(cleanVehicle({ id: "veh-outback", guide: "car" }).error, /^label: required/);
  assert.match(cleanVehicle({ id: "veh-outback", guide: "boat", label: "x" }).error, /^guide: expected one of car/);
  assert.match(cleanVehicle({ id: "veh-outback", guide: "car", label: "x", facts: { miles: "lots" } }).error, /^facts\.miles: expected the miles/);
  assert.match(cleanVehicle({ id: "veh-outback", guide: "car", label: "x", jobs: { nope: "hi" } }).error, /^jobs\.nope:/);
  const { vehicle, miles } = cleanVehicle({ id: "veh-outback", guide: "car", label: "Outback", facts: { miles: "84,210", year: "2019" } });
  assert.equal(miles, 84210);
  assert.deepEqual(vehicle.facts, { year: "2019" });
});

// ─── The API ──────────────────────────────────────────────────────────────────

const OUTBACK = { id: "veh-outback", guide: "car", label: "Outback", facts: { miles: "50000", oilMiles: "5000", registrationDue: "09-30", vin: "4S4BSANC0K3200000" } };

test("saving a vehicle plans its routines as vehicle tasks, with no place", D1, async () => {
  const env = as("alex", memoryD1());
  const snap = await ok(await post(env, "/house/vehicles", OUTBACK));
  const v = snap.vehicles[0];
  assert.equal(v.odometer.miles, 50000);
  assert.equal(v.facts.miles, undefined, "the mileage is a reading");
  assert.ok(v.review.kept >= 8);
  const oil = task(snap, "h-veh-outback-oil");
  assert.deepEqual([oil.area, oil.kind, oil.placeId, oil.systemId], ["vehicles", "maintenance", null, "veh-outback"]);
  assert.equal(task(snap, "h-veh-outback-registration-0930").kind, "paperwork");
  assert.ok(snap.guides.some(g => g.id === "car" && g.area === "vehicles"));
  // Saving again with the same mileage adds no reading.
  await ok(await post(env, "/house/vehicles", { ...OUTBACK, label: "the Outback" }));
  const again = await get(env);
  assert.equal(again.vehicles[0].odometer.on, TODAY);
  assert.equal(task(again, "h-veh-outback-oil").title, "Change the Outback's oil", "a name that says \"the\" isn't doubled");
});

test("a job done at so many miles times the next one from there", D1, async () => {
  const env = as("alex", memoryD1());
  await ok(await post(env, "/house/vehicles", OUTBACK));
  const snap = await ok(await post(env, "/house/tasks/h-veh-outback-oil/done", { miles: "50000" }));
  // 5,000 miles at the assumed 12,000 a year is 153 days.
  assert.equal(task(snap, "h-veh-outback-oil").dueDate, "2027-11-21");
  // A reading from three months back shows it's driven more: about 43 miles a day, so 115 days.
  const later = await ok(await post(env, "/house/vehicles/veh-outback/miles", { miles: "46000", on: "2027-03-21" }));
  assert.equal(Math.floor(later.vehicles[0].odometer.perDay), 43);
  assert.equal(task(later, "h-veh-outback-oil").dueDate, "2027-10-14");
  // Noting the mileage moves the month's reminder to a month after the reading.
  assert.equal(task(later, "h-veh-outback-mileage").dueDate, "2027-07-21");
  // Undo takes back the done and its reading.
  const undone = await ok(await post(env, "/house/tasks/h-veh-outback-oil/undo"));
  assert.equal(undone.log.filter(l => l.taskId === "h-veh-outback-oil").length, 0);
});

test("mileage is checked; kids can't change vehicles; private facts stay with adults", D1, async () => {
  const db = memoryD1();
  const env = as("alex", db);
  await ok(await post(env, "/house/vehicles", OUTBACK));
  const bad = await post(env, "/house/vehicles/veh-outback/miles", { miles: "-4" });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /^miles:/);
  assert.equal((await post(env, "/house/vehicles/veh-outback/miles", { miles: "51000", on: "2027-07-01" })).status, 400, "not in the future");
  assert.equal((await post(env, "/house/tasks/h-veh-outback-oil/done", { miles: "x" })).status, 400);
  const kid = as("sam", db);
  assert.equal((await post(kid, "/house/vehicles", OUTBACK)).status, 403);
  const seen = await get(kid);
  assert.equal(seen.vehicles[0].facts.vin, null);
  assert.equal((await get(env)).vehicles[0].facts.vin, OUTBACK.facts.vin);
});

test("a vehicle's project or fix belongs to it", D1, async () => {
  const env = as("alex", memoryD1());
  await ok(await post(env, "/house/vehicles", OUTBACK));
  const snap = await ok(await post(env, "/house/projects", { id: "proj-tires01", vehicleId: "veh-outback", title: "New tires", kind: "project" }));
  const p = task(snap, "proj-tires01");
  assert.deepEqual([p.area, p.systemId, p.placeId], ["vehicles", "veh-outback", null]);
  assert.equal((await post(env, "/house/projects", { id: "proj-tires02", vehicleId: "veh-nope00", title: "x" })).status, 400);
});

// ─── The card ─────────────────────────────────────────────────────────────────

test("a vehicle has a card only when something is close; the mileage reminder stays off screens", async () => {
  const t = (id, ruleId, dueDate) => ({ id, area: "vehicles", kind: "maintenance", title: id, systemId: "veh-outback", ruleId, dueDate, assignee: null });
  const vehicles = [{ id: "veh-outback", label: "Outback", guide: "car", icon: "🚗" }];
  const far = await byId.vehicles.cards(ctxWith({ vehicles, household: [t("oil", "oil", "2027-10-01"), t("miles", "mileage", "2027-06-22")] }));
  assert.deepEqual(far, []);
  const [card] = await byId.vehicles.cards(ctxWith({ vehicles, household: [t("Change the Outback's oil", "oil", "2027-06-25")] }));
  assert.equal(card.glance.headline, "Outback");
  assert.match(card.glance.detail, /^Change the Outback's oil/);
  assert.equal(card.url, "https://hub.example.com/vehicles/#vehicle/veh-outback");
  assert.deepEqual(await byId.vehicles.cards(ctxWith({ vehicles: [] })), []);
});
