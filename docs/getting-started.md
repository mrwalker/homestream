# Getting Started

This takes you from nothing to a hub on the wall. Do the steps in order. The hub is on the
wall after step 4. Step 5 adds the weekly plan, and everything after that adds to it.

**What you need depends on how far you go.** A hub runs in up to three places: the
**Worker** on Cloudflare (required), a **host** that runs the pipeline on a schedule
(optional), and your **dev machine**, where you edit your hub repo. The host and the dev
machine can be the same computer. [Where it runs](architecture.md#where-it-runs) explains
each one.

| For | You need |
|-----|----------|
| **A hub on the wall** (steps 1–4): live calendars, photos, chores, pets, trips, groceries, games, every screen | Node.js 20.12+ and Git on your dev machine. A Cloudflare account with a domain on it (the free plan is enough). A Google account, to create the service account that reads calendars. |
| **The weekly plan** (step 5) | A host: any machine that's on when the plan should run, with Node and a scheduler. A planner: an Anthropic API key (a few cents a day), or an agent on the host such as Claude Code. |
| **An assistant in your chat** ([assistant.md](assistant.md)) | An agent on the host that can run shell commands, in a chat with channels. It's built and tested with OpenClaw in Slack, but nothing depends on either. |

**How much coding?** None. A hub is configured, not programmed: YAML in `workspace/`, a few
ids in `wrangler.jsonc`, and steps in the Cloudflare and Google consoles. `worker.js` is three
lines you don't touch. A trip app's content is a data file that `/add-trip` writes for you.
You'll be at a terminal, and [Claude Code](https://claude.com/claude-code) makes the YAML and
the console steps quicker, but you don't need it. Writing code is only for adding a new
input, component or screen, and that goes in Homestream itself
([contributing.md](contributing.md)).

## 1. Create your hub repo

```bash
npx github:mrwalker/homestream init my-family-hub
cd my-family-hub
npm install
git init && git add -A && git commit -m "Our family hub"
```

Push it to a **private** repo. You now have:

| Path | What |
|------|------|
| `workspace/` | Your family's config and content, starting as a copy of the example family |
| `worker.js`, `wrangler.jsonc` | Your hub Worker: three lines of code, and its Cloudflare settings |
| `package.json` | Pins the Homestream version |
| `CLAUDE.md`, `.claude/commands/` | So Claude Code knows its way around your hub: `/daily-plan`, `/add-member`, `/add-trip`, `/context`, `/weekly-summary` |
| `example-trip/` | A trip app to copy when you plan your first trip. Not served until you register a copy. |
| `.env.example` | Copy to `.env` and set `HUB_SECRETS_DIR`: a folder outside every repo where your secrets live |
| `secrets.example.yaml` | What goes in `secrets.yaml` in that folder. Copy it there and fill it in as you go. |

## 2. Describe your family

Edit `workspace/family.yaml`: the family name, the timezone, and one entry per member with
a color. Then give each member a profile. In Claude Code:

```
/add-member
```

or copy and edit a file in `workspace/members/`. See [workspace.md](workspace.md) for every field.

```bash
npx family-hub check
```

`check` tells you what's valid, what's on, and what's missing. Run it after any step here.

## 3. Connect calendars

```bash
npx family-hub setup calendars
```

This walks you through creating a Google service account and prints its email address.
Each person shares their calendar with that address, and you list their calendar ids in
their member profile. Then:

```bash
npx family-hub sync     # should report events for each member
```

## 4. Deploy the hub

1. **Set your domain** in `wrangler.jsonc` (`name`, and the `routes` pattern).
2. **Create the storage** and put the ids in `wrangler.jsonc`:
   ```bash
   npx wrangler kv namespace create HUB_DATA
   npx wrangler kv namespace create TRIP_KV
   ```
3. **Set the Worker's secrets:**
   ```bash
   npx wrangler secret put SA_CLIENT_EMAIL     # the service account's email
   npx wrangler secret put SA_PRIVATE_KEY      # its private key (PEM)
   openssl rand -hex 32 | npx wrangler secret put API_TOKEN
   openssl rand -hex 32 | npx wrangler secret put PUBLISH_TOKEN
   ```
   Put the same `PUBLISH_TOKEN` value in `secrets.yaml` (in `HUB_SECRETS_DIR`; start it from
   `secrets.example.yaml`) under `hub-api`, with your hub's URL.
4. **Put it behind Cloudflare Access** (Zero Trust → Access → Applications → Self-hosted,
   your hub's domain):
   - An **Allow** policy listing your family's emails. Use a 30-day session, so a wall
     tablet stays signed in.
   - A **Service Auth** policy with a service token for the pipeline. Put the token's id and
     secret in `secrets.yaml` under `hub-api`.
5. **Deploy:**
   ```bash
   npm run deploy
   ```
   Or connect the repo to Cloudflare Workers Builds, so every push to `main` deploys.

### Household records

Optional. To keep the pets' care and the house's upkeep on the hub (see [inputs.md](inputs.md#household)):

1. **Create the database** and add it to `wrangler.jsonc`:
   ```bash
   npx wrangler d1 create my-family-hub
   ```
   ```jsonc
   "d1_databases": [
     { "binding": "HUB_DB", "database_name": "my-family-hub", "database_id": "<id>" }
   ]
   ```
   The hub sets up its own tables, and updates them when you upgrade.
2. **Tell the hub how to check a sign-in.** In `family.yaml`:
   ```yaml
   hub:
     access:
       teamDomain: "<team>.cloudflareaccess.com"   # Zero Trust → Settings: your team domain
       aud: "<tag>"                                # your hub's Access application: its Application Audience (AUD) tag
   ```
   Until this is set, everyone can look at household records and nobody can change them.
3. **Mark the kids.** Members with `role: "child"` in `family.yaml` can't change records.
   Everyone else in the family can.
4. Deploy, then open `/household/` on your hub.

5. **Optional: put appointments on a Google Calendar.** Create a calendar for it in Google
   Calendar, share it with your service account's email ("Make changes to events"), and
   set its ID (Calendar settings → Integrate calendar) in `family.yaml`:
   ```yaml
   hub:
     householdCalendar: "abc123@group.calendar.google.com"
   ```
   Booked appointments, stays and service visits then appear there. Move or delete one in
   Google Calendar and the hub follows within a few minutes.

To try it with `npm run dev`, where there's no Access, add `DEV_MEMBER=<a member's id>` to
`.dev.vars`. A deployed hub ignores it.

Open your hub's address and sign in. You'll see today's calendar, live. `npm run dev` runs
the hub locally.

## 5. Run the brain on a host

Optional. This step adds the weekly plan, synced inputs (Strava, Apple Reminders) and
pushes. Skip it and the rest of the hub keeps working.

Choose the host: a machine that's on when the plan should run. It can be your dev machine
if that's on in the morning. If it's another machine:

1. Clone your hub repo there and run `npm install`.
2. Copy `.env.example` to `.env`, and put your secrets in its `HUB_SECRETS_DIR`. The secrets
   live on the host only; your dev machine doesn't need them.
3. From then on, change things on your dev machine and push. Don't edit files on the host.

Then, on the host:

```bash
npx family-hub run
```

This syncs, has Claude plan the week, and publishes to your hub. It ends with `PUBLISH OK`.
Reload the hub and the plan is in the stream.

To use Claude Code as the planner instead of an API key, open your hub repo in Claude Code
and run `/daily-plan`.

Then schedule it, with the pull in the same command, so each run picks up what you pushed:

```
0 6 * * *  cd ~/my-family-hub && git pull --ff-only -q && npx family-hub run >> ~/family-hub.log 2>&1
```

If an agent on the host runs the schedule instead of cron, keep the pull and the run in a
script it calls, not in its instructions.

## 6. Add more inputs

Each of these adds a component to the stream. Details are in [inputs.md](inputs.md).

| To get | Do |
|--------|-----|
| Photos | Turn on Public Website for an iCloud shared album, and set `inputs.icloud-album.album` |
| Trips | Add them on `/household/` › Trips |
| A trip app | Copy `example-trip/` and register it. See [trip-apps.md](trip-apps.md). |
| Escape rooms | Add them on `/household/` › Escape rooms |
| Movies | Picked monthly by your assistant. See [inputs.md](inputs.md). |
| Grocery list | Nothing. It's on the hub page, and the [grocery app](grocery-app.md) is at `/grocery/`. |

Changing `family.yaml` needs a deploy, and changing content files needs a pipeline run. With
deploy-on-push and a daily schedule, committing is all you do.

## 7. Add more screens

| Screen | Guide |
|--------|-------|
| Wall tablet | [wall-tablet.md](wall-tablet.md) |
| iPhone widgets | [app/widgets/README.md](../app/widgets/README.md) |
| Mac menu bar | [app/macos/README.md](../app/macos/README.md) |
| Roku | [app/roku/README.md](../app/roku/README.md) |
| Samsung TV | [app/tizen/README.md](../app/tizen/README.md) |
| Google TV | [app/androidtv/README.md](../app/androidtv/README.md) |

Phones, Macs, and Rokus each need their own key first. See
[Giving a screen its key](outputs.md#giving-a-screen-its-key).

## 8. Shape the stream

By default the stream is every component that has something to show. To choose and order
them, or give one screen a different mix, add a `stream:` section. See
[stream.md](stream.md#configuring-the-stream).

## Upgrading

Change the Homestream tag in `package.json`, run `npm install`, and deploy. The
[changelog](../CHANGELOG.md) says when a version needs anything more. If a release changes the trip-app engine, also bump
the `version` in each trip's `sw.js`, so phones fetch the new one.

## When something's wrong

| Symptom | Look at |
|---------|---------|
| The deploy fails with `<file>: <path>: <problem>` | The workspace is inconsistent. The message names the field. The live hub is unchanged. |
| `PUBLISH FAILED` | The lines above it. [hub-api's README](../integrations/outputs/hub-api/README.md#errors) explains each error. |
| The calendar is empty | `/api/events` in the browser's Network tab. A 401 is a token mismatch, and a 502 is a service-account or sharing problem. |
| A screen says the hub didn't accept its token | [Giving a screen its key](outputs.md#giving-a-screen-its-key) |
| The hub shows old data | `GET /api/data/plan` shows `publishedAt`. Check the pipeline's log. |
