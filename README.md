# Homestream

**One stream, every screen.** [homestream.dev](https://homestream.dev) has the tour.

A toolkit for building your family's hub. It gathers what your family already keeps in
different places (calendars, a shared photo album, trip plans, the grocery list), has Claude
make sense of the week, and shows the result as one rotating stream on every screen you own:
a wall tablet, phones, the Mac menu bar, and the TV (Roku or Samsung).

[![The stream in 44 seconds: the TV shows three family photos, then today's card with the day's events; the hub page on a wall tablet steps through today, chores, the pets, the next trip, groceries, the weekly plan, escape rooms and a game of chess; then the same cards appear in a trip app, the Mac menu bar and the grocery app](https://homestream.dev/img/stream.gif?v=5)](https://homestream.dev/img/stream.mp4?v=5)

| Chores on the wall | Each pet, full screen | A trip app's quests | The grocery app |
|---|---|---|---|
| ![The chore board](docs/images/chores.jpg) | ![A dog full screen over his photo, with his next appointments](docs/images/pet-portrait.jpg) | ![Trip quests on a phone](docs/images/trip-quests.jpg) | ![The grocery list on a phone](docs/images/grocery.jpg) |

These are the made-up Rivera family, the example every new hub starts from.

![How it works: thirteen inputs (Google Calendar, an iCloud album, trips and trip apps, the grocery list, household records, escape rooms, movies, games, notes, Apple Reminders, Strava, Bird Buddy) flow into your hub Worker, which syncs them, has Claude plan the week, and composes one stream of sixteen kinds of card for six screens, six apps and two pushes](docs/images/how-it-works.svg)

Everything in the picture is listed in [catalog.yaml](catalog.yaml), which the picture is drawn from.


## The stream

Every output shows the same thing: a rotating stream of **cards**. Each card comes from a
**component**, and each component is fed by one or more inputs.

| Component | A card shows | Fed by |
|-----------|--------------|--------|
| `today` | The rest of today and tomorrow, in each person's color | Google Calendar |
| `week` | The days ahead | Google Calendar |
| `plan` | Claude's read on the week: summary, clashes, things to do. v3 replaces it with questions the family answers ([roadmap](docs/roadmap.md)) | The planner |
| `chores` | Each kid's chores for today, from jobs that rotate weekly, and who's next | Household records, kept on the hub |
| `pet-portraits` | Each pet full screen over its photo, with what it needs next: a shot, a pill, grooming, a vet visit | Household records and their photos, kept on the hub |
| `house-portraits` | Each house full screen over its photo, with what it needs next: a service visit, a filter, a fix | Household records and their photos, kept on the hub |
| `vehicles` | A car, the UTV or the mower when something's close: an oil change by the mile, the registration | Household records, kept on the hub |
| `photos` | A photo from the family album | iCloud shared album |
| `trips` | An upcoming trip: countdown, hero photo, quest leaderboard, today's schedule | The hub's trips, trip apps |
| `past-trips` | A trip you took: highlights and final standings | The hub's trips, trip apps |
| `grocery` | The shopping list | The hub's shared list, the planner |
| `escape-rooms` | Your escape record and rooms you've played | Household records, added on the hub |
| `movies` | What you want to watch next | Picked monthly by your assistant, kept on the hub |
| `games` | Whose move it is in a game you're playing on the hub, and what your other games are up to | Games on the hub, `family-hub games publish` |
| `workouts` | Recent activities | Strava |
| `birds` | This week's pictures from each bird feeder, as a collage or one by one, with the birds' names when there are any | Bird Buddy |

You choose which components are in the stream, in what order, and how long each card stays
up. Any output can override that for itself. A component with nothing to show is skipped.

Every card carries a small summary that any screen can draw (a headline, a line of detail,
maybe a photo), so **every output can show every component**. Bigger screens draw the
components they know in full: the wall tablet shows the whole grocery list where a lock-screen
widget shows "8 items · milk, eggs, …". See [docs/stream.md](docs/stream.md).

## How it's put together

You don't work inside this repo. You keep a small private repo of your own, your **hub
repo**, and it installs Homestream as a dependency:

```
your hub repo (private)                      homestream (this repo, a dependency)
───────────────────────                      ───────────────────────────────────────
workspace/        your family's config  ──►  the pipeline    sync, plan, publish
  family.yaml       and content         ──►  the hub app     the Worker and its pages
  members/, notes, …                         the screens     widget, Mac app, Roku channel
<trip>/           each trip app's content
worker.js         three lines: createHub(config)
package.json      pins a Homestream version
```

Your repo holds no app code. To upgrade, bump the version. A hub runs in up to three places:

- **The Worker** (required) runs on Cloudflare. It stores what's published, reads live
  inputs (calendars, the photo album, trip check-ins), keeps the household records, composes
  the stream, and serves every screen. With only the Worker you have a working hub.
- **The host** (optional) is any machine that's on when the pipeline should run: a home
  server, a Mac mini, a laptop that's on in the morning. The pipeline syncs inputs, has
  Claude write the week's plan, and publishes it. The host can also run an
  [assistant](docs/assistant.md): an agent in your family chat.
- **Your dev machine** is where you edit your hub repo and push. It can be the host.

See [Where it runs](docs/architecture.md#where-it-runs) for what each one adds.

## Get started

For a hub on the wall you need Node 20.12 or later, a Cloudflare account with a domain, and a
Google account for calendars. There's no code to write: you edit YAML and follow steps in the
Cloudflare and Google consoles. The weekly plan also needs a host, and a planner: an
Anthropic API key, or [Claude Code](https://claude.com/claude-code). An assistant in your chat
also needs an agent on the host.

```bash
npx github:mrwalker/homestream init my-family-hub   # scaffold your hub repo
cd my-family-hub && npm install
npx family-hub check                                   # what's configured, what's missing
```

Then follow [docs/getting-started.md](docs/getting-started.md): describe your family, connect
calendars, deploy the hub, schedule the pipeline, and add screens.

## Docs

| Doc | What's in it |
|-----|--------------|
| [Getting started](docs/getting-started.md) | From nothing to a hub on the wall |
| [Architecture](docs/architecture.md) | Inputs, brain, outputs; what runs where; who can reach what |
| [The stream](docs/stream.md) | Components, cards, the stream API, rotation rules |
| [Inputs](docs/inputs.md) | Every input and how to turn it on |
| [Outputs](docs/outputs.md) | Every output and what it shows |
| [The assistant](docs/assistant.md) | An agent in your chat that keeps trips and the grocery list up to date |
| [Workspace](docs/workspace.md) | `family.yaml` and the rest of your workspace, field by field |
| [Trip apps](docs/trip-apps.md) | Offline trip companions with quests and a leaderboard |
| [Grocery app](docs/grocery-app.md) | The shared grocery list on a phone, for shopping offline |
| [House app](docs/houses.md) | Each house's record, and the upkeep built-in guides keep from it |
| [Vehicles app](docs/vehicles.md) | The cars and equipment, their mileage, and the upkeep by the mile or the month |
| [Wall tablet](docs/wall-tablet.md) | Kiosk setup and the Google sign-in fix |
| [Contributing](docs/contributing.md) | Add an input, a component, or an output |
| [Repository structure](docs/structure.md) | Where things live in this repo |
| [Roadmap](docs/roadmap.md) | What's next |

## Design principles

- **One stream, every screen.** A component is built once and appears on every output.
  No screen has its own private data path.
- **Your data lives in your repo.** This repo is public and holds no family data. Yours
  holds no app code.
- **Configure, don't fork.** Inputs, the stream, and outputs are all set in `family.yaml`.
- **Claude plans, the hub checks.** The planner writes the week's plan, and the hub validates
  it before any screen can show it.
- **Nothing breaks the wall.** A bad config fails the build and leaves the live hub as it
  was. A bad plan is rejected with the exact field that's wrong. A screen that's offline
  shows what it last had.

## Privacy

- Your family's config and content live in your private hub repo. Secrets stay outside
  every repo.
- Published data and trip check-ins are stored in your own Cloudflare account. The hub sits
  behind Cloudflare Access, so only the people you list can open it. Each screen gets its own
  revocable key that can read the stream and nothing else.
- The planner sends your family context (profiles, upcoming events, notes) to Claude, through
  your own Anthropic API key or your own Claude Code session.
- Calendars are read by a Google service account that you create and that each person
  shares their calendar with.
