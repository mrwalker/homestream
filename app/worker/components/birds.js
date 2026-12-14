/**
 * birds: one card per species at the family's Bird Buddy feeder this week, newest visit
 * first (one per feeder it visited), over its newest photo (a different one each turn when there are several).
 * Visitors Bird Buddy couldn't name get one card per feeder ("A visitor"), after the named birds.
 * Fed by the bird-buddy input (birds.js). No account set up, or no visits this week:
 * no cards.
 *
 *   data: { bird: { id, name, unnamed, visits, lastVisit, seen, newSpecies, feeder: { id, name } | null,
 *                   place: { id, name } | null, where },
 *           photo: { url } | null, next: [] }
 *
 * A species at two feeders has a card for each. `place` is the feeder's house, from
 * family.yaml's inputs.bird-buddy.feeders. `where` is what the card says: the house's name,
 * else the feeder's; null when the account has only one feeder.
 * `seen` is when it last visited, for people: "Today, 2:14 PM", "Yesterday", "Mon, Dec 7".
 * `visits` counts its postcards this week, or null.
 */

import { ymd, addDays, dateLabel, timeLabel } from "../util.js";
import { placeFor } from "../birds.js";

export const id = "birds";

/** A week's visitors can be a dozen species; show up to six a pass, taking turns. */
export const max = 6;

/** "Today, 2:14 PM", "Yesterday, 7:02 AM", "Mon, Dec 7". */
export function seenLabel(iso, ctx) {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const day = ymd(at, ctx.tz);
  const time = timeLabel(at, ctx.tz, ctx.locale);
  if (day === ctx.today) return `Today, ${time}`;
  if (day === addDays(ctx.today, -1)) return `Yesterday, ${time}`;
  return dateLabel(day, ctx.locale, { weekday: "short", month: "short", day: "numeric" });
}

/**
 * Where a bird was, for people: its feeder's house (family.yaml inputs.bird-buddy.feeders),
 * else the feeder's own name. Null when there's only one feeder, where it goes without saying.
 */
function whereOf(b, list, ctx, places) {
  if (!b.feeder) return { where: null, place: null };
  const place = placeFor(b.feeder, ctx.hub.birdFeeders, places);
  const several = new Set([...(list.feeders ?? []).map(f => f.id), ...list.birds.map(x => x.feeder?.id).filter(Boolean)]).size > 1;
  return { where: several ? (place?.name ?? b.feeder.name) : null, place: place ? { id: place.id, name: place.name } : null };
}

export async function cards(ctx) {
  const list = await ctx.birds();
  const birds = (list?.birds ?? []).filter(b => b?.id && (b.name || b.unnamed));
  if (!birds.length) return [];
  const places = ctx.hub.birdFeeders ? await ctx.places() : null;
  return birds.map(b => {
    const cardId = `birds:${b.id}`;
    const photo = b.photos?.length ? b.photos[ctx.turn % b.photos.length] : null;
    const url = photo ? `${ctx.image(cardId)}?v=${encodeURIComponent(photo.id)}` : null;
    const seen = b.lastVisit ? seenLabel(b.lastVisit, ctx) : "";
    const visits = Number.isFinite(b.visits) ? b.visits : null;
    const { where, place } = whereOf(b, list, ctx, places);
    const name = b.unnamed ? "A visitor" : b.name;
    const detail = [b.newSpecies ? "New to the feeder" : null, where, seen, !b.newSpecies && visits > 1 ? `${visits} visits this week` : null]
      .filter(Boolean).join(" · ");
    return {
      id: cardId,
      title: "At the feeder",
      url: `${ctx.hubUrl}#birds`,
      glance: {
        headline: name,
        detail,
        emoji: "🐦",
        ...(url ? { image: url } : {}),
      },
      data: {
        bird: { id: b.id, name, unnamed: b.unnamed === true, visits, lastVisit: b.lastVisit ?? null, seen, newSpecies: b.newSpecies === true,
                feeder: b.feeder ?? null, place, where },
        photo: url ? { url } : null,
        next: [],
      },
    };
  });
}
