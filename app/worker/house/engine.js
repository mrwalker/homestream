/**
 * The house engine: from what's recorded about a system, and its guide (guides.js),
 * what to keep up and what more could be kept. Pure functions, no database.
 *
 *   answers(guide, facts)            → { key: { value, assumed } }   every question's value
 *   review(guide, facts, label)      → { routines, kept, locked, unlocks }
 *   planTasks(system, guide, today, ctx) → the tasks the system wants (house.js stores them)
 *
 * A vehicle's routines can also run on miles (vehicle-guides.js): due at whichever comes
 * first, the months since it was last done or the miles. `ctx` carries what that needs:
 *   { miles, perDay, done: { taskId: { date, miles } } }
 * miles: the odometer now (estimated from the last reading); perDay: how much it's driven.
 *
 * A routine is:
 *   kept    its needs are known (answered, or assumed from a default) and it applies
 *   off     its needs are known and it doesn't apply (no UV lamp, no lamp to change)
 *   locked  a need has no answer and no default: `missing` says which
 *
 * The "unlock" line counts, for each unanswered question, the locked routines waiting
 * on it: "Add its type to unlock 4".
 */

import { addInterval } from "../household.js";
import { addDays, daysBetween } from "../util.js";

/** Every question's value: what was answered, else the guide's default (assumed). */
export function answers(guide, facts = {}) {
  const out = {};
  for (const q of guide.questions) {
    const given = facts[q.key];
    if (given != null && given !== "") out[q.key] = { value: String(given), assumed: false };
    else if (q.default != null) out[q.key] = { value: String(q.default), assumed: true };
  }
  return out;
}

/** The plain facts a routine sees: answered or assumed values by key. */
const valuesOf = a => Object.fromEntries(Object.entries(a).map(([k, v]) => [k, v.value]));

const resolve = (x, f) => (typeof x === "function" ? x(f) : x);

/** "every 6 months", "each year on Apr 15 and Oct 15", "once, Jun 2034". */
export function scheduleLabel(r, f) {
  const plural = (n, unit) => (n === 1 ? unit : `${n} ${unit}s`);
  if (r.every) {
    const [n, unit] = years(resolve(r.every, f));
    if (r.miles) return `every ${Number(resolve(r.miles, f)).toLocaleString("en-US")} miles or ${n === 1 ? `a ${unit}` : `${n} ${unit}s`}`;
    return `every ${plural(n, unit)}`;
  }
  if (r.on) {
    const days = resolve(r.on, f).filter(Boolean).map(md => new Date(`2027-${md}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" }));
    return `each year on ${days.length > 1 ? `${days.slice(0, -1).join(", ")} and ${days[days.length - 1]}` : days[0]}`;
  }
  const due = resolve(r.due, f);
  return due ? `once, ${new Date(`${due}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", year: "numeric" })}` : "once";
}

/**
 * What a system keeps and what it could.
 *   routines: [{ id, title, state, schedule?, missing?, howto? }]
 *   kept, locked: counts
 *   unlocks: [{ key, label, count }]   most first: answering `key` unlocks up to `count`
 *   assumed: [key…]                    the questions answered by a default
 */
export function review(guide, facts = {}, label = "") {
  label = nameOf(guide, label);
  const a = answers(guide, facts);
  const f = valuesOf(a);
  const routines = guide.routines.map(r => {
    const missing = (r.needs ?? []).filter(k => !(k in a));
    if (missing.length) return { id: r.id, title: r.title({}, label), state: "locked", missing };
    if (r.when && !r.when(f)) return { id: r.id, title: r.title(f, label), state: "off" };
    if (r.due && !resolve(r.due, f)) return { id: r.id, title: r.title(f, label), state: "off" };
    return { id: r.id, title: r.title(f, label), state: "kept", schedule: scheduleLabel(r, f), howto: r.howto ?? null };
  });
  const waiting = {};
  for (const r of routines) for (const k of r.missing ?? []) waiting[k] = (waiting[k] ?? 0) + 1;
  const labelOf = k => guide.questions.find(q => q.key === k)?.label ?? k;
  return {
    routines,
    kept: routines.filter(r => r.state === "kept").length,
    locked: routines.filter(r => r.state === "locked").length,
    unlocks: Object.entries(waiting).map(([key, count]) => ({ key, label: labelOf(key), count })).sort((x, y) => y.count - x.count),
    assumed: Object.entries(a).filter(([, v]) => v.assumed).map(([k]) => k),
  };
}

/** What a routine calls a system: its label, or the guide's word for it ("the AC"). */
const nameOf = (guide, label) => label || guide.noun || guide.name.toLowerCase();

/** The next "MM-DD" on or after `today` (Feb 29 falls back to Feb 28 in other years). */
export function nextOn(md, today) {
  const year = Number(today.slice(0, 4));
  for (const y of [year, year + 1]) {
    const [m, d] = md.split("-").map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const day = `${y}-${String(m).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
    if (day >= today) return day;
  }
  return null;
}

const UNIT_DAYS = { day: 1, week: 7, month: 30, year: 365 };

/** 12 months is a year, 24 months two. */
const years = ([n, unit]) => (unit === "month" && n % 12 === 0 ? [n / 12, "year"] : [n, unit]);

/** 0 to 13 days, the same for a system every time. */
function spread(id) {
  let h = 0;
  for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % 14;
}

/**
 * The tasks a system wants, one per kept routine (one per day for a routine on
 * several days a year):
 *   [{ id, ruleId, title, every, unit, from, due, lead, notes, planKey }]
 * `due` is where a new task starts; house.js keeps an existing task's own date unless
 * its schedule (`planKey`) changed. Repeating routines with nothing to go on start a
 * few days apart, so a new system doesn't land everything on one week.
 */
export function planTasks(system, guide, today, ctx = {}) {
  const a = answers(guide, system.facts);
  const f = valuesOf(a);
  const out = [];
  let i = 0;
  for (const r of guide.routines) {
    if ((r.needs ?? []).some(k => !(k in a))) continue;
    if (r.when && !r.when(f)) continue;
    const mine = system.jobs && system.jobs[r.id] ? `Your note: ${system.jobs[r.id]}` : null;
    const notes = [mine, r.howto].filter(Boolean).join("\n\n").slice(0, 500) || null;
    const kind = r.kind ?? "maintenance";
    const base = { ruleId: r.id, kind, title: r.title(f, nameOf(guide, system.label)).slice(0, 80), notes };
    if (r.every && r.miles) {
      // Whichever comes first: the months since it was last done, or the miles.
      const [n, unit] = years(resolve(r.every, f));
      const m = Number(resolve(r.miles, f));
      const id = taskId(system.id, r.id);
      const last = ctx.done?.[id] ?? null;
      const span = n * UNIT_DAYS[unit];
      let due = last ? addInterval(last.date, n, unit) : addDays(today, Math.min(7 + spread(system.id) + 4 * i, span));
      const perDay = ctx.perDay > 0 ? ctx.perDay : null;
      if (last && perDay && ctx.miles != null) {
        const at = last.miles ?? Math.round(ctx.miles - perDay * daysBetween(last.date, today));
        const byMiles = addDays(today, Math.max(0, Math.ceil((at + m - ctx.miles) / perDay)));
        if (byMiles < due) due = byMiles;
      }
      if (due < today) due = today;
      out.push({ ...base, id, every: n, unit, from: "done", due, lead: 14, exact: true, planKey: `miles:${m}:${n}:${unit}:${due}` });
      i += 1;
    } else if (r.every) {
      const [n, unit] = years(resolve(r.every, f));
      const last = r.from && /^\d{4}-\d{2}-\d{2}$/.test(f[r.from] ?? "") ? f[r.from] : null;
      const span = n * UNIT_DAYS[unit];
      // Each system starts on its own day of the next fortnight, so a house's new systems don't all land on one.
      const due = last ? addInterval(last, n, unit) : addDays(today, Math.min(7 + spread(system.id) + 4 * i, span));
      out.push({ ...base, id: taskId(system.id, r.id), every: n, unit, from: "done", due: due < today ? today : due,
                 lead: Math.min(7, Math.max(1, Math.round(span / 6))), planKey: `every:${n}:${unit}${last ? `:${last}` : ""}` });
      i += 1;
    } else if (r.on) {
      for (const md of resolve(r.on, f).filter(Boolean)) {
        out.push({ ...base, id: taskId(system.id, r.id, md), every: 1, unit: "year", from: "due", due: nextOn(md, today),
                   lead: kind === "paperwork" ? 30 : 14, planKey: `on:${md}` });
      }
    } else if (r.due) {
      const due = resolve(r.due, f);
      if (!due) continue;
      out.push({ ...base, id: taskId(system.id, r.id), every: null, unit: null, from: "done", due: due < today ? today : due,
                 lead: 30, planKey: `once:${due}` });
    }
  }
  return out;
}

/** A routine's task id: "h-<system>-<routine>", and "-MMDD" for one of several days. */
export const taskId = (systemId, ruleId, md = null) => `h-${systemId}-${ruleId}${md ? `-${md.replace("-", "")}` : ""}`;
