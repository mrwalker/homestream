/**
 * Household tasks (worker/household.js) as the portrait cards show them: each pet's and
 * each house's next few tasks, in pet-portraits and house-portraits.
 *
 * Before v2.24 each task close to its date had a card of its own (the pets and house
 * components). Its lead days ("show on screens this many days before") now decide when
 * the task leads its pet's or house's card, in the glance every screen shows.
 */

import { AREAS, leadDays, kindOf, whenOf } from "../household.js";
import { daysBetween, dateLabel, dayName } from "../util.js";

/** "3:30 PM" from "15:30", in the family's locale. */
function clock(time, locale) {
  const [h, m] = time.split(":").map(Number);
  return new Date(Date.UTC(2000, 0, 1, h, m)).toLocaleTimeString(locale || "en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit" });
}

/** A member's view keeps what's assigned to them; adults also see what's unassigned. */
function inView(ctx, task) {
  if (!ctx.view) return true;
  if (task.assignee) return task.assignee === ctx.view.id;
  return ctx.view.role !== "child";
}

/** A booked stay (boarding) that has started and not ended. */
function isStaying(ctx, task) {
  return !!(kindOf(task).stay && task.booked && task.endDate && whenOf(task) <= ctx.today && ctx.today <= task.endDate);
}

/**
 * What a portrait card says after a task's title and day: "not booked yet", the time,
 * who does it, or when a stay ends. Null when there's nothing to add.
 */
export function taskNote(ctx, task) {
  const kind = kindOf(task);
  const parts = (...xs) => xs.filter(Boolean).join(" · ") || null;
  if (isStaying(ctx, task)) {
    return parts(task.endDate === ctx.today ? "home today" : `home ${dayName(task.endDate, ctx.today, ctx.locale)}`, task.provider);
  }
  if (kind.bookable && !task.booked) return "not booked yet";
  const time = (task.booked ? task.apptTime : null) || task.dueTime;
  return parts(time ? clock(time, ctx.locale) : null, task.provider);
}

/**
 * Up to three of one pet's or place's dated tasks in the member's view, soonest first
 * (overdue ones are soonest), for its portrait card:
 *   [{ title, kind, emoji, when, date, overdue, soon, note }]
 * `soon`: within the task's lead days, overdue, or a stay that's on. A stay that's on
 * is "Now", not overdue; its note says when they're home.
 */
export function upcoming(ctx, tasks, area, belongs) {
  const kinds = AREAS[area].kinds;
  return tasks
    // A task waiting on another (a project blocked by a fix) isn't next yet.
    .filter(t => t.area === area && belongs(t) && whenOf(t) && !t.blocked && inView(ctx, t))
    .map(t => ({ t, days: daysBetween(ctx.today, whenOf(t)) }))
    .sort((a, b) => a.days - b.days)
    .slice(0, 3)
    .map(({ t, days }) => {
      const staying = isStaying(ctx, t);
      return {
        title: t.title, kind: t.kind, emoji: kinds[t.kind]?.emoji ?? (area === "pets" ? "🐾" : "🏠"),
        date: whenOf(t), overdue: days < 0 && !staying, soon: staying || days <= leadDays(t),
        when: staying ? "Now"
          : days < 0 ? `overdue since ${dateLabel(whenOf(t), ctx.locale, { month: "short", day: "numeric" })}`
          : dayName(whenOf(t), ctx.today, ctx.locale),
        note: taskNote(ctx, t),
      };
    });
}

/**
 * A portrait's glance detail: its first task that's close enough to show ("Rabies shot
 * overdue", "Lawn service tomorrow"), or null.
 */
export function firstDetail(next) {
  const first = next.find(n => n.soon);
  if (!first) return null;
  return `${first.title} ${first.overdue ? "overdue" : ["Today", "Tomorrow", "Now"].includes(first.when) ? first.when.toLowerCase() : first.when}`;
}
