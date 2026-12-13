/**
 * vehicles: one card per vehicle (the cars, a UTV, the mower) with what's next for it:
 * oil changes, tire rotations, the registration. The vehicles and their routines are
 * kept by the vehicles app (app/public/vehicles/, worker/house/house.js); their tasks
 * are household tasks in the "vehicles" area, each with its vehicle in systemId.
 *
 * A vehicle only gets a card when something is close (within its lead days, or
 * overdue): a car that's fine for months isn't news. The monthly "Note the mileage"
 * stays in the app, off the screens.
 *
 * No household database, no vehicles, or nothing close: no cards.
 *
 *   data: { vehicle: { id, label, guide }, next: [{ title, kind, emoji, when, date, overdue, soon, note }] }   (up to 3)
 */

import { upcoming, firstDetail } from "./tasks.js";

export const id = "vehicles";

/** Every vehicle with something close, each pass. */
export const max = 8;

export async function cards(ctx) {
  const vehicles = (await ctx.vehicles()) ?? [];
  if (!vehicles.length) return [];
  const tasks = ((await ctx.household()) ?? []).filter(t => t.ruleId !== "mileage");
  const out = [];
  for (const v of vehicles) {
    const next = upcoming(ctx, tasks, "vehicles", t => t.systemId === v.id);
    const detail = firstDetail(next);
    if (!detail) continue;
    out.push({
      id: `vehicles:${v.id}`,
      title: "Vehicles",
      url: `${ctx.hubUrl}vehicles/#vehicle/${encodeURIComponent(v.id)}`,
      glance: { headline: v.label.charAt(0).toUpperCase() + v.label.slice(1), detail, emoji: v.icon || "🚗" },
      data: { vehicle: { id: v.id, label: v.label, guide: v.guide }, next },
    });
  }
  return out;
}
