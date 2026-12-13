/** Every stream component, in the default rotation order (docs/stream.md). */

import * as today from "./today.js";
import * as week from "./week.js";
import * as plan from "./plan.js";
import * as chores from "./chores.js";
import * as petPortraits from "./pet-portraits.js";
import * as housePortraits from "./house-portraits.js";
import * as vehicles from "./vehicles.js";
import * as photos from "./photos.js";
import * as trips from "./trips.js";
import * as pastTrips from "./past-trips.js";
import * as grocery from "./grocery.js";
import * as escapeRooms from "./escape-rooms.js";
import * as movies from "./movies.js";
import * as games from "./games.js";
import * as workouts from "./workouts.js";
import * as birds from "./birds.js";

export const COMPONENTS = [today, week, plan, chores, petPortraits, housePortraits, vehicles, photos, trips, pastTrips, grocery, escapeRooms, movies, games, workouts, birds];
export const COMPONENT_IDS = COMPONENTS.map(c => c.id);
export const byId = Object.fromEntries(COMPONENTS.map(c => [c.id, c]));

/**
 * Component ids from before v2.24, still accepted wherever a family names components:
 * `pets` and `house` were one card per task, and their tasks are now on each pet's and
 * each house's portrait card.
 */
export const ALIASES = { pets: "pet-portraits", house: "house-portraits" };

/** A component's id today, for an id that may be an older one. */
export const canonical = id => ALIASES[id] ?? id;

/** A list of component ids with older ones replaced, each once, in order. */
export function canonicalList(ids) {
  const out = [];
  for (const id of ids) if (!out.includes(canonical(id))) out.push(canonical(id));
  return out;
}

/** A map keyed by component (dwell, max) with older ids replaced; today's id wins. */
export function canonicalKeys(map) {
  const out = {};
  for (const [k, v] of Object.entries(map)) if (!(canonical(k) in out) || k === canonical(k)) out[canonical(k)] = v;
  return out;
}
