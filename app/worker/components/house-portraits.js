/**
 * house-portraits: one card per place (each house), over its photo, with what's next
 * there: service visits, maintenance, fixes. Like pet-portraits: the photos are uploaded
 * on /household/, a place with several shows a different one each turn, a place without
 * one still gets its card, and a task leads the glance once it's within its lead days.
 * (Before v2.24 the house component gave each task its own card; `house` in a family's
 * config now means this.)
 *
 * A house task needn't name a place. With one place, it's on that place's card. With
 * none, or several, those tasks get a card of their own, "Home", when any are dated.
 *
 * No household database, or nothing to show: no cards.
 *
 *   data: { place: { id, name, address }, photo: { url, width, height } | null,
 *           next: [{ title, kind, emoji, when, date, overdue, soon, note }] }   (up to 3)
 *
 * The "Home" card's place has a null id and address, and it never has a photo.
 */

import { upcoming, firstDetail } from "./tasks.js";

export const id = "house-portraits";

/** Every place each pass. */
export const max = 12;

export async function cards(ctx) {
  const places = (await ctx.places()) ?? [];
  const tasks = (await ctx.household()) ?? [];
  const title = places.length > 1 ? "Houses" : "House";
  const known = new Set(places.map(p => p.id));
  const placeless = t => !t.placeId || !known.has(t.placeId);
  const card = (place, belongs) => {
    const next = upcoming(ctx, tasks, "house", belongs);
    const photo = place.photos?.length ? place.photos[ctx.turn % place.photos.length] : null;
    const cardId = `house-portraits:${place.id ?? "home"}`;
    const url = photo ? `${ctx.image(cardId)}?v=${encodeURIComponent(photo.id)}` : null;
    return {
      id: cardId,
      title,
      // A house opens in the house app (app/public/house/); tasks with no house, on /household/.
      url: place.id ? `${ctx.hubUrl}house/#place/${encodeURIComponent(place.id)}` : `${ctx.hubUrl}household/#house`,
      glance: {
        headline: place.name,
        detail: firstDetail(next) ?? "Nothing due soon",
        emoji: "🏠",
        ...(url ? { image: url } : {}),
      },
      data: {
        place: { id: place.id, name: place.name, address: place.address ?? null },
        photo: photo ? { url, width: photo.width ?? null, height: photo.height ?? null } : null,
        next,
      },
    };
  };
  if (places.length === 1) return [card(places[0], t => t.placeId === places[0].id || placeless(t))];
  const out = places.map(place => card(place, t => t.placeId === place.id));
  const home = card({ id: null, name: "Home", address: null }, placeless);
  if (home.data.next.length) out.push(home);
  return out;
}
