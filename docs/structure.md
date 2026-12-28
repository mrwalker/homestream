# Repository Structure

This repo is the toolkit. A family's own repo looks different: see
[getting-started.md](getting-started.md#1-create-your-hub-repo).

```
homestream/
├── hub/                    the pipeline
├── integrations/           inputs, and the outputs the pipeline pushes to
├── app/                    the hub Worker, its pages, and the screens
├── workspace.example/      a complete workspace for a made-up family
├── catalog.yaml            every input, component and output; the diagram is drawn from it
├── scripts/, tools/        setup helpers, and scripts/diagram.mjs (`npm run diagram`)
├── bin/family-hub.mjs      the family-hub command
├── test/                   the Worker's tests (node --test)
├── docs/                   the docs, and docs/images/ the screenshots the README shows
└── .claude/commands/       slash commands for working on this repo
```

## The pipeline (`hub/`)

| File | What |
|------|------|
| [`hub/index.ts`](../hub/index.ts) | The commands: `sync`, `render`, `plan`, `publish`, `summary` |
| [`hub/paths.ts`](../hub/paths.ts) | Where the workspace and secrets are. All code resolves paths through this. |
| [`hub/context/loader.ts`](../hub/context/loader.ts) | Reads the workspace: config, members, events, notes, the last plan |
| [`hub/agent.ts`](../hub/agent.ts) | The assistant's commands: `trip`, `grocery`, `task`, `chore`, `movie`, `proposal`, `inbox`, `note`, `calendar`, `log`, and `doctor` |
| [`hub/assistant/`](../hub/assistant/) | The assistant's scheduled jobs (`family-hub assistant daily`, `movies`, `briefing`, `inbox`, `doctor`), the runner that reaches the agent and the chat (`runner.ts`), and setting up the host (`install`, `instructions.ts`) |
| [`hub/hub-client.ts`](../hub/hub-client.ts) | Calls the hub's token-protected APIs with the `hub-api` secrets |
| [`hub/context/builder.ts`](../hub/context/builder.ts) | Assembles the planner's context and renders it as Markdown |
| [`hub/planner/engine.ts`](../hub/planner/engine.ts) | Calls Claude, with prompt caching on the context |
| [`hub/planner/prompts/`](../hub/planner/prompts/) | The planning and summary prompts |
| [`hub/games.ts`](../hub/games.ts) | `family-hub games publish` and `games uploads` ([games.md](games.md)) |
| [`hub/movies.ts`](../hub/movies.ts) | `family-hub movies history` and `movies publish`: the month's picks |
| [`hub/published-data.ts`](../hub/published-data.ts) | Gathers what's still in workspace YAML (legacy trips, escape rooms, movies lists) for publishing |
| [`hub/integrations/registry.ts`](../hub/integrations/registry.ts) | Loads the family's active inputs and outputs |

## Inputs and pushes (`integrations/`)

| Path | What |
|------|------|
| [`_base/types.ts`](../integrations/_base/types.ts) | The types everything shares: `FamilyConfig`, `MemberProfile`, `CalendarEvent`, `WeeklyPlan`, and the `InputIntegration` and `OutputIntegration` interfaces |
| [`_base/schemas.ts`](../integrations/_base/schemas.ts) | Validators for workspace files and the plan |
| [`_base/BaseIntegration.ts`](../integrations/_base/BaseIntegration.ts) | Base class with `loadSecrets()` |
| [`_base/google-auth.ts`](../integrations/_base/google-auth.ts) | Service-account tokens |
| `inputs/google-calendar/`, `inputs/apple-reminders/`, `inputs/strava/` | Synced inputs |
| `outputs/hub-api/` | Publishes to the hub Worker |
| `outputs/google-calendar/` | Writes the planner's notes into events |

## The hub app (`app/`)

| Path | What |
|------|------|
| [`app/worker/index.js`](../app/worker/index.js) | `createHub(config)`: routing, live calendar reads, trip check-ins |
| `app/worker/stream.js` | Composes the stream and serves `/api/stream` |
| `app/worker/components/` | One file per stream component |
| [`app/worker/data-api.js`](../app/worker/data-api.js) | Validates and stores what the pipeline publishes |
| [`app/worker/photos.js`](../app/worker/photos.js) | Reads the iCloud shared album |
| [`app/worker/birds.js`](../app/worker/birds.js) | Reads the Bird Buddy feeder's birds and passes their photos through |
| [`app/worker/household.js`](../app/worker/household.js) | Household records: the API, validation, and who may change what |
| [`app/worker/house/`](../app/worker/house/house.js) | The [house app](houses.md)'s records: `guides.js` and `vehicle-guides.js` (the built-in knowledge), `engine.js` (facts into routines, pure), `house.js` (the API, mileage and re-planning) |
| [`app/worker/agent.js`](../app/worker/agent.js) | The assistant's API: scope by channel, reads, the log and undo |
| [`app/worker/agent-ops.js`](../app/worker/agent-ops.js) | Each change the assistant can make, and what undoes it |
| [`app/worker/household-calendar.js`](../app/worker/household-calendar.js) | Keeps the household calendar in step with the records, both ways |
| [`app/worker/google.js`](../app/worker/google.js) | Google access through the service account |
| [`app/worker/alexa.js`](../app/worker/alexa.js) | The Echo Show's Alexa skill: checks Amazon's signature, draws the stream as APL, signs photo links |
| [`app/worker/access.js`](../app/worker/access.js) | Checks a Cloudflare Access sign-in and finds the member behind it |
| [`app/worker/play.js`](../app/worker/play.js) | Games played on the hub: matches, moves checked against the rules, the board's picture, who hears about a move |
| [`app/worker/webpush.js`](../app/worker/webpush.js) | Web Push from the Worker: the hub's own VAPID key, each message encrypted for its phone |
| [`app/worker/demo.js`](../app/worker/demo.js) | Demo mode: refuses writes, serves a fixture calendar ([workspace.md](workspace.md#demo-mode)) |
| [`app/worker/db/migrations.js`](../app/worker/db/migrations.js) | The household database's schema, which the Worker applies itself |
| [`app/public/index.html`](../app/public/index.html) | The hub page |
| [`app/public/household/`](../app/public/household/index.html) | The page where the family edits household records |
| `app/public/trip-app/` | The trip-app engine that every trip shares |
| `app/public/grocery/` | The [grocery app](grocery-app.md), at `/grocery/` |
| `app/public/house/` | The [house app](houses.md), at `/house/`; its `app.js` also runs the vehicles app |
| `app/public/vehicles/` | The [vehicles app](vehicles.md), at `/vehicles/` (the build copies in the house app's script and styles) |
| `app/public/play/` | [Games played on the hub](games.md#playing-on-the-hub), at `/play/`, and the phone app it installs as (`sw.js` shows its notifications); `games/` has each game's rules and drawing |
| `app/public/icons/` | The hub's home-screen icons (`hub.svg` is the source) |
| [`app/build.mjs`](../app/build.mjs) | Validates a workspace and assembles a family's site. Runs as the `wrangler` build command. |
| `app/template/` | What `family-hub init` copies into a new hub repo: its `CLAUDE.md`, slash commands, and `example-trip/` |
| `app/widgets/` | iPhone widgets (Scriptable) |
| `app/macos/` | Mac menu bar app (SwiftUI) |
| `app/roku/` | Roku channel and screensaver (BrightScript) |
| `app/tizen/` | Samsung TV app (Tizen web app) |
| `app/androidtv/` | Google TV / Android TV app and screensaver (the Tizen page in a WebView) |
| `app/alexa/` | Echo Show: the Alexa skill's interaction model and setup (the Worker is its endpoint) |
| `app/extras/` | Grocery email (Google Apps Script) |

## Commands

In a hub repo, `npx family-hub <command>`:

| Command | What |
|---------|------|
| `init <dir>` | Scaffold a new hub repo |
| `check` | Validate the workspace and secrets, and list inputs, outputs, and the stream |
| `sync` | Pull every synced input |
| `plan` | Plan through the Claude API, and publish |
| `render` | Write the planner prompt to `workspace/state/pending-prompt.md`, for an assistant |
| `publish` | Validate `workspace/state/last-plan.yaml` and publish it |
| `run` | `sync`, `plan`, `publish` |
| `summary` | Print a readable summary of the week |
| `build` | Validate the workspace and assemble the Worker's site |
| `setup calendars`, `setup strava` | Guided setup for those inputs |
| `doctor` | Checks the live hub: reachable, tokens accepted, what's published and when |
| `movies history`, `movies publish <file>` | The month's movie picks ([inputs.md](inputs.md#escape-rooms-and-movies)) |
| `games publish <file>`, `games uploads` | A game's cards, and the screenshots its app sent ([games.md](games.md)) |
| `trip`, `grocery`, `task`, `chore`, `movie`, `proposal`, `inbox`, `note`, `calendar`, `log` | The assistant's verbs ([assistant.md](assistant.md)) |

In this repo, the same commands are npm scripts (`npm run sync`, `npm run plan`, …), and
`npm run typecheck` checks the TypeScript.

## Slash commands

A hub repo gets these from `app/template/.claude/commands/`:

| Command | What |
|---------|------|
| `/daily-plan` | Sync, plan with the assistant as the planner, and publish |
| `/add-member` | Add or update a member profile |
| `/add-trip` | Help add a trip: on `/household/` › Trips, and a trip app if wanted |
| `/context` | Review and retire notes |
| `/weekly-summary` | A readable summary of the week |

This repo's own `.claude/commands/` has `/add-integration`, to scaffold a new input or output.
