# Contributing

The hub grows in three directions: a new **input**, a new **component** in the stream, or a
new **output**. Each is a small, separate piece. Read [architecture.md](architecture.md) first.

Two rules apply to everything:

- **This repo is public and holds no family data.** No names, emails, calendar ids, tokens,
  or URLs, in code, tests, or examples. Everything family-specific comes from a workspace.
  Use the made-up Rivera family from `workspace.example/`.
- **Nothing breaks the wall.** Validate at the edge and fail with a message that names the
  field. A screen must keep showing its last good data when anything upstream goes wrong.

## The catalog

[`catalog.yaml`](../catalog.yaml) lists every input, component and output, with a line
about each. The landing page's catalog and the "how it works" picture
(`docs/images/how-it-works.svg`) are made from it. When you add an input, a component or an
output, add its entry in the same change and run `npm run diagram`. `npm test` fails until
the catalog, the docs' tables and the picture agree.

## Setting up

```bash
git clone https://github.com/mrwalker/homestream && cd homestream
npm install
npm run typecheck
```

To try a change against a real hub, point that hub repo's dependency at your checkout
(`"homestream": "file:../homestream"`), run `npm install` there, and then `npm run dev`.

## Adding an input

Decide how its data arrives. See the modes in [architecture.md](architecture.md#inputs).

**A synced input** is a module the pipeline calls. Create `integrations/inputs/<id>/index.ts`:

```typescript
import { BaseIntegration } from "../../_base/BaseIntegration.js";
import type { InputIntegration, CalendarEvent } from "../../_base/types.js";

export default class MyServiceInput extends BaseIntegration implements InputIntegration {
  readonly id = "my-service";
  readonly displayName = "My Service";

  /** Throw with a message that says what to fix. `family-hub check` prints it. */
  async healthCheck(): Promise<void> {
    const secrets = this.loadSecrets();
    this.requireSecretKeys(secrets, ["apiKey"]);
  }

  async fetchEvents(startDate: string, endDate: string): Promise<CalendarEvent[]> {
    return [];
  }
}
```

It can implement `fetchEvents` (things with a time) or `fetchContextItems` (to-dos, notes,
links, shopping items). Add a `README.md` beside it with setup steps and the keys it needs in
`secrets.yaml`, and add those keys to `workspace.example/state/secrets.example.yaml`.

**A workspace input** is a YAML file. Read it in `hub/published-data.ts`, and validate its
shape in `app/worker/data-api.js`, so a typo is rejected at publish with the field named.

**A live input** is read by the Worker. Put it in `app/worker/`, cache it, and return an
error the component can turn into "skip this card". Never let it fail the whole stream.

Then list it in [inputs.md](inputs.md). If it feeds something new, add a component.

**A family's own input or push** can live in its hub repo instead, at
`integrations/inputs/<id>/index.ts` or `integrations/outputs/<id>/index.ts`. The pipeline
looks there first. Import the base class and types from the package:

```typescript
import { BaseIntegration } from "homestream/integrations/_base/BaseIntegration.js";
import type { InputIntegration, CalendarEvent } from "homestream/integrations/_base/types.js";
```

Turn it on under `inputs:` or `outputs:` in `family.yaml` like any other.

## Adding a component

A component turns data into cards. Create `app/worker/components/<id>.js`:

```js
/** Board games: what we've been playing. Fed by workspace/board-games.yaml. */
import { dayName } from "../util.js";

export const id = "board-games";

export async function cards(ctx) {
  const games = (await ctx.data("family"))?.boardGames ?? [];
  if (!games.length) return [];                    // nothing to show: no cards
  const g = games[0];
  return [{
    id: `board-games:${g.id}`,
    title: "Board games",
    url: `${ctx.hubUrl}#board-games`,
    glance: { headline: g.name, detail: `Last played ${dayName(g.lastPlayed, ctx.today, ctx.locale)}`, emoji: "🎲" },
    data: { game: g },
  }];
}
```

- **Fill in `glance` properly.** It's all that most screens will draw. The headline is the
  one thing to read from across the room, and the detail is one line.
- **Respect the view.** `ctx.view` is a member or `null` for the family. Filter what's
  theirs.
- **Return no cards** when there's nothing to show. Don't return a card that says "nothing here".
- **Format on the server.** Use the date helpers in `app/worker/util.js` with `ctx.today`,
  `ctx.tz` and `ctx.locale`, so every screen shows the family's timezone and locale.

Register it in `app/worker/components/index.js`, and add it to the tables in [stream.md](stream.md).
It now appears on every screen. Give it a full view on the hub page, and on other screens
when the glance isn't enough.

## Adding an output

**A screen** is a client of `GET /api/stream`. It needs to:

1. Hold a hub URL and an Access service token, somewhere safe on the device.
2. Fetch the stream with `?view=` and `?output=<its id>`.
3. Draw any card from `title` and `glance`. This is the minimum, and it's what makes a new
   component appear on the screen without a change to it.
4. Rotate by `dwell`, in the order given. Don't reorder or filter. That's the brain's job,
   and it's configured in `family.yaml`.
5. Keep the last stream, and show it when the hub can't be reached, marked as stale.
6. Draw the components it cares about in full from `data`.

Put it in `app/<name>/` with a README that follows the others: what it shows, its key,
install, troubleshooting, developing. List it in [outputs.md](outputs.md).

**A push** is a module the pipeline calls after planning. Create
`integrations/outputs/<id>/index.ts` implementing `OutputIntegration` (`publishPlan`,
`publishEvents`, `publishShoppingList`, or `sendNotification`). Throw on failure. The
pipeline reports each output on its own line and carries on with the others.

## Adding a game to play on the hub

A game is one file in `app/public/play/games/` and a line in its `index.js`
([games.md](games.md#adding-a-game)), with a test of its rules in `test/play.test.js` or `test/board-games.test.js`.

Add only games nobody owns or games of your own design. Rules can't be copyrighted, but a
game's name, artwork, board and rulebook can be, and many names are trademarks. A classic
like dots and boxes or Go is fine. A published game under its own name (or renamed, with
its look and board) isn't, and neither is a game built on someone else's characters. Give a
classic with a trademarked name its generic one: Reversi, not the brand.

## Adding a house guide

A guide is an entry in [`app/worker/house/guides.js`](../app/worker/house/guides.js): its
questions (with a default only where a guess is safe and common), its routines, where to find
the system and what trouble looks like, and where the intervals come from. The comment at the
top of the file has the shape. `test/house.test.js` checks every guide is well formed; add a
test for any rule that depends on an answer. Changing what an existing guide plans? Bump
`GUIDES_VERSION` in `app/worker/house/house.js`, so every system is re-planned. See
[houses.md](houses.md).

A vehicle guide is the same, in [`app/worker/house/vehicle-guides.js`](../app/worker/house/vehicle-guides.js),
with one more thing a routine can say: `miles`, to be due by the mile as well as the month.
Its tests are in `test/vehicles.test.js`. See [vehicles.md](vehicles.md).

## The hub page and trip apps

- Plain HTML, CSS, and JS, with no build step.
- They must run on an old Android WebView (Chrome 80 to 86). No CSS `inset`, no flexbox
  `gap`. Use grid with `gap`, or margins.
- A change to `app/public/trip-app/` reaches phones only after a family bumps its trips'
  `sw.js` versions. Say so in the changelog.
- Never change a `localStorage` key or a check-in id format without a migration. Phones
  hold check-ins that haven't synced yet.

## Changing shared types and config

`integrations/_base/types.ts`, the `family.yaml` schema, and the card envelope are what
families and screens depend on.

- Add fields as optional.
- Keep accepting an old config key when you rename one, and list it in
  [workspace.md](workspace.md#older-keys).
- Never remove or repurpose a field in the card envelope or `glance`. Installed widgets and
  TV channels update slowly.
- Update `workspace.example/` in the same change.

## Testing

- `npm run typecheck` for the pipeline.
- `npm test` for the stream composer, the validators, and household records. The database
  tests need Node 22.5 or newer (they use `node:sqlite`); on older Node they're skipped.
- For the app, run a real hub repo against your checkout, with `npm run dev`.
- For screens, each README has a way to check layout: the Mac app's `FAMILY_HUB_SNAPSHOT`
  (no device needed), the Samsung app's staged `index.html` in a browser, Scriptable's in-app
  preview on a phone, and the Roku's `--screenshot`, which asks a real Roku for its screen.
- `test/init.test.js` scaffolds a hub repo with `family-hub init` and builds it, so the
  first-run path stays working. CI runs the typecheck and the tests on every pull request.

## Releasing

Tag `vX.Y.Z` on `main` and add the entry to `CHANGELOG.md` in the same change (the GitHub
release for the tag carries the same text). Hub repos pin the tag. Say whether a hub needs to
do anything beyond bumping the tag: a new secret, a new Access application, a trip `sw.js`
bump. Update the pin in `app/template/package.json`.
