/**
 * birds: one card per Bird Buddy feeder, a collage of four of its pictures this week. Each
 * turn shows the next four, taken from across the week, so every picture gets its go. The
 * Worker draws the collage with its Images binding (IMAGES in wrangler.jsonc).
 *
 * Without that binding: one card per picture, newest first,
 * with the bird's name when Bird Buddy gave one. (Its free plan names none.) A picture of two
 * species is one card, with both names. A named species without a picture has a card too.
 * Fed by the bird-buddy input (birds.js). No account set up, or no visits this week:
 * no cards.
 *
 *   data: { bird: { id, name, unnamed, visits, lastVisit, seen, newSpecies, feeder: { id, name } | null,
 *                   place: { id, name } | null, where },
 *           photo: { url } | null, next: [] }
 *
 * `name` is null when Bird Buddy gave none: screens then draw the headline, "At the feeder".
 * `place` is the feeder's house, from family.yaml's inputs.bird-buddy.feeders. `where` is
 * what the card says: the house's name, else the feeder's; null when the account has only
 * one feeder. `seen` is when the picture was taken, for people: "Today, 2:14 PM",
 * "Yesterday, 7:02 AM", "Mon, Dec 7". `lastVisit` is when the species last came. `visits`
 * counts a named species' postcards this week; null without a name. On a collage, `name` is
 * every name in its pictures, `seen` is the feeder's last visit ("Last visit today, 2:14 PM")
 * and `visits` counts all its postcards this week.
 */

import { ymd, addDays, dateLabel, timeLabel } from "../util.js";
import { placeFor, canCollage, COLLAGE_PHOTOS, COLLAGE_LAYOUT } from "../birds.js";

export const id = "birds";

/** A week can have dozens of pictures; show up to six a pass, taking turns. */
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

/**
 * The list's birds → one shot per picture, newest first: { id, at, photo, birds }. A picture
 * kept for several birds is one shot. A named bird without a picture is a shot without one.
 */
function shotsOf(birds) {
  const by = new Map();
  for (const b of birds) {
    for (const photo of b.photos ?? []) {
      const shot = by.get(photo.id);
      if (shot) shot.birds.push(b);
      else by.set(photo.id, { id: photo.id, at: photo.at ?? b.lastVisit, photo, birds: [b] });
    }
    if (b.name && !b.photos?.length) by.set(b.id, { id: b.id, at: b.lastVisit, photo: null, birds: [b] });
  }
  return [...by.values()].sort((x, y) => (Date.parse(y.at) || 0) - (Date.parse(x.at) || 0));
}

/**
 * Page `turn` of the shots: every nth, so a collage spans the week rather than one visit. A
 * short page is filled from the newest, so a collage is a full grid whenever there are enough.
 */
export function pageOf(shots, turn, size = COLLAGE_PHOTOS) {
  const pages = Math.ceil(shots.length / size) || 1;
  const page = shots.filter((_, i) => i % pages === turn % pages);
  return [...page, ...shots.filter(s => !page.includes(s)).slice(0, size - page.length)];
}

/** One card per feeder: a collage of this turn's pictures. */
function collages(shots, list, ctx, places) {
  const by = new Map();
  for (const shot of shots.filter(s => s.photo)) {
    const feeder = shot.birds.find(b => b.feeder)?.feeder ?? (list.feeders?.length === 1 ? list.feeders[0] : null);
    const key = feeder?.id ?? "other";
    by.set(key, { feeder, shots: [...(by.get(key)?.shots ?? []), shot] });
  }
  return [...by].map(([key, { feeder, shots: all }]) => {
    const shown = pageOf(all, ctx.turn);
    const cardId = `birds:${key.slice(0, 8)}`;
    const url = `${ctx.image(cardId)}?v=${encodeURIComponent(shown.map(s => s.photo.id).join("."))}&layout=${COLLAGE_LAYOUT}`;
    const entries = [...new Set(shown.flatMap(s => s.birds))].filter(b => b.name);
    const name = [...new Set(entries.map(b => b.name))].join(", ") || null;
    const newSpecies = entries.some(b => b.newSpecies === true);
    const mine = all.flatMap(s => s.birds).map(b => b.lastVisit).filter(Boolean);
    const lastVisit = mine.sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
    const seen = lastVisit ? `Last visit ${seenLabel(lastVisit, ctx).replace(/^(Today|Yesterday)/, d => d.toLowerCase())}` : "";
    const visits = list.feeders?.find(f => f.id === feeder?.id)?.visits ?? null;
    const { where, place } = whereOf({ feeder }, list, ctx, places);
    return {
      id: cardId,
      title: name ? "At the feeder" : "Birds",
      url: `${ctx.hubUrl}#birds`,
      glance: {
        headline: name ?? "At the feeder",
        detail: [newSpecies ? "New to the feeder" : null, where, seen, !newSpecies && visits > 1 ? `${visits} visits this week` : null].filter(Boolean).join(" · "),
        emoji: "🐦",
        image: url,
      },
      data: {
        bird: { id: key, name, unnamed: !name, visits, lastVisit, seen, newSpecies, feeder, place, where },
        photo: { url },
        next: [],
      },
    };
  });
}

export async function cards(ctx) {
  const list = await ctx.birds();
  const birds = (list?.birds ?? []).filter(b => b?.id && (b.name || b.unnamed));
  if (!birds.length) return [];
  const places = ctx.hub.birdFeeders ? await ctx.places() : null;
  if (canCollage(ctx.env)) return collages(shotsOf(birds), list, ctx, places);
  return shotsOf(birds).map(shot => {
    const cardId = `birds:${shot.id}`;
    const url = shot.photo ? `${ctx.image(cardId)}?v=${encodeURIComponent(shot.photo.id)}` : null;
    const names = [...new Set(shot.birds.map(b => b.name).filter(Boolean))];
    const name = names.join(" & ") || null;
    // The entry the card speaks for: a named one first, then one that knows its feeder.
    const b = shot.birds.find(x => x.name && x.feeder) ?? shot.birds.find(x => x.name) ?? shot.birds[0];
    const seen = shot.at ? seenLabel(shot.at, ctx) : "";
    const visits = names.length === 1 && Number.isFinite(b.visits) ? b.visits : null;
    const newSpecies = shot.birds.some(x => x.newSpecies === true);
    const { where, place } = whereOf(b, list, ctx, places);
    const detail = [newSpecies ? "New to the feeder" : null, where, seen, !newSpecies && visits > 1 ? `${visits} visits this week` : null]
      .filter(Boolean).join(" · ");
    return {
      id: cardId,
      title: name ? "At the feeder" : "Birds",
      url: `${ctx.hubUrl}#birds`,
      glance: {
        headline: name ?? "At the feeder",
        detail,
        emoji: "🐦",
        ...(url ? { image: url } : {}),
      },
      data: {
        bird: { id: b.id, name, unnamed: !name, visits, lastVisit: b.lastVisit ?? null, seen, newSpecies,
                feeder: b.feeder ?? null, place, where },
        photo: url ? { url } : null,
        next: [],
      },
    };
  });
}
