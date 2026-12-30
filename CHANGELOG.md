# Changelog

What each release added, newest first. A hub repo pins a tag; to upgrade, change the tag in
`package.json`, run `npm install`, and deploy. An entry says when a release needs more than
that (a new binding in `wrangler.jsonc`, or a bump to each trip's `sw.js` so phones fetch
the new trip-app engine). [docs/roadmap.md](docs/roadmap.md) has what's next.

## v2.38.2: a failed household save keeps what you typed

**A save on the household page could fail on a phone and wipe the form**: the page said
"That didn't reach the hub (your browser said “Load failed”). Reload the page and try again."
Safari on an iPhone can send a save on a connection that went quiet while someone typed, and
find it closed. It retries reads on a new connection by itself, but never a save. The page now
sends a save once more when that's safe (escape rooms and their pictures, pets, places,
chores and their setup), since each writes a record by an id the page chose. Trips, tasks,
ticks and undo aren't sent twice. When a save still doesn't arrive, the open form keeps what
was typed (it used to redraw from the saved record, or blank), and the message says to try
again instead of reloading. The hub's `save-failed` log line now says whether the save was
already sent twice (`resent`).

## v2.38.1: the plan's flags are about the family

**The week's plan could flag its own input instead of the family's week**: "This week's plan"
on every screen read "The supplied calendar context contains event titles, people, and…". The
planner was asked to key its notes on each event by the event's id, but the prompt never gave
the ids. Each event in the prompt now carries its id, and the planner is told that flags and
action items are for the family: never about the prompt, the context or the format, and
nothing about an empty shopping list. A hub repo's `/daily-plan` command no longer asks for a
flag when "the context is thin". Google TV is now listed after Roku.

## v2.38.0: Google TV

**The hub now runs on Google TV and Android TV, as an app and as the TV's screensaver**
(`app/androidtv/`). It's the Samsung TV app's page in a WebView, so it draws every card the
way the Samsung app does, with three photos between cards by default. It's a new screen,
`android-tv`, so `outputs.android-tv.stream` in `family.yaml` can shape its stream. It's
installed over `adb` with USB debugging on: `app/androidtv/build.sh --screensaver <IP>`. See
[its README](app/androidtv/README.md).

## v2.37.2: the Roku keeps its pictures

**A Roku screensaver that ran for a day or more could stop showing pictures**: pets, houses,
trips and album photos came up as text alone, or not at all. It left a downloaded file behind
each time the picture on a card changed, until its temporary storage was full. It now deletes
every file it isn't using each time it refreshes.

The fix is in the Roku app, so reinstall it: `app/roku/build.sh --screensaver --install`.

## v2.37.1: bird collages are a grid

**A bird feeder's collage is now a 2×2 grid of square pictures** instead of a row of four, so
each bird is bigger. Each picture loses its top quarter, which is mostly the feeder's roof. A
feeder with fewer than four pictures this week still shows them in a row.

## v2.37.0: bird collages

**Each bird feeder can now have one card, a collage of four pictures from across the week**,
with the next four every 10 minutes. Every screen draws it, with no app to update. The
Worker composes it with Cloudflare Images, so it needs a new binding in `wrangler.jsonc`:

```jsonc
"images": { "binding": "IMAGES" }
```

Without the binding, each picture keeps its own card.

A video's still is now left out when its visit has five or more photos, since it's often the
same frame as one of them.

[docs/inputs.md](docs/inputs.md#bird-buddy) has the details.

## v2.36.5: up to five pictures a visit

**The hub keeps up to 5 pictures from each visit to the bird feeder**, spread evenly from its
first shot to its last. A visit can be a dozen near-identical shots, and in v2.36.4 a few busy
minutes could fill all 40 places and push out the rest of the week. The limit for each
species, and for unnamed birds, at each feeder is now 100 pictures, up from 40.

## v2.36.4: every picture from the feeder

**The `birds` component now has a card for each picture from the feeder this week**, newest
first, instead of one per species. Visits Bird Buddy didn't name used to share a single card
per feeder, "A visitor", which showed one picture at a time from the newest three. On an
account where Bird Buddy names no birds, that was the only card. Now each picture takes its
turn, with the bird's name when there is one and "At the feeder" when there isn't. Opening the
hub page's **Birds** tab goes through all of them, one every 8 seconds. The older pictures
appear once the hub next reads the feeder, within about half an hour of deploying. If you read
the stream yourself, `data.bird.name` is now `null` without a name.

## v2.36.3: tabs fill in

**The hub page's active tab now fills in as its turn runs out**, like the pills on the
Homestream site: it takes a light accent tint, and a solid accent fill grows across it from
left to right. The thin line along its bottom is gone. When rotation is paused, the fill
stops where it is.

## v2.36.2: Bird Buddy photos labelled as text

**Bird photos that Bird Buddy serves as `text/plain` now show.** Some of its photos (a
postcard's still, a video's thumbnail) come back as JPEGs labelled `text/plain`, and the hub
refused them, so their cards had no picture. The hub now goes by the photo's first bytes
when the label isn't an image type, and still refuses anything that isn't a JPEG, PNG, GIF
or WebP.

## v2.36.1: visitors Bird Buddy couldn't name

**A postcard Bird Buddy couldn't name now shows on the stream** as "A visitor" at its
feeder, over the postcard's photo, after the cards for the birds it did name. Before, the
hub left those visits out, so a feeder whose birds Bird Buddy couldn't identify showed
nothing all week. A video's still (its thumbnail) now counts as a photo. `family-hub doctor`
still counts only named species. See [docs/inputs.md](docs/inputs.md#bird-buddy).

## v2.36.0: bars on game cards

**A published game card can carry up to three progress bars** (`cards[].bars`): a label, how
far along it is, an optional solid part for where it is today, an optional tick for a target,
and a tone (`good`, `meh`, `bad`, `info`) that colours it. The stream draws them above the
card's lines, clear of a sprite's artwork. Pokémon Sleep uses them to show how close a
featured Pokémon gets to the game's best. Cards without bars look as before. See
[docs/games.md](docs/games.md).

## v2.35.0: the vehicles app

**A vehicles app at `/vehicles/`** keeps the family's cars and trucks, a UTV, the lawn
mower and small engines, and plans their upkeep on the house app's engine. Car service goes
by **the mile or the month, whichever comes first**: enter the mileage now and then (or the
miles when a job is done) and the oil changes, tire rotations, filters and transmission
fluid are timed from how far it's actually driven. Registration, inspection and insurance
renewals come due a month ahead. Open it from the bottom of the house app.

**A `vehicles` card** shows a vehicle on the screens only when something is close or
overdue. Hubs that list `stream.components` in `family.yaml` add `vehicles` to show it.

**Your note on a job**, in both apps: tap a task and add a note for next time ("full
synthetic only"); it leads that task's notes from then on.

The household database gains its vehicles tables on the first request after the deploy.
See [docs/vehicles.md](docs/vehicles.md).

## v2.34.1: the house app spreads out new tasks

**A house's new systems no longer bring all their first tasks due on one day.** Each starts
on its own day of the next fortnight. Yearly routines say "every year", not "every 12
months". The app no longer logs an error when the hub refuses a change (the demo); it
shows why.

## v2.34.0: the house app

**A house app at `/house/`** keeps each house's record and plans its upkeep. Record each
system (heating and cooling, the water heater, the softener, the well, the septic, the
smoke alarms and more), the parts to buy again, measurements, rooms, people, notes, and
what went wrong and how it was fixed. **Built-in guides turn the record into routine
tasks**: a 1-inch filter monthly and a 4-inch one every six months, descaling a tankless
heater, testing the alarms, cleaning the gutters each spring and fall. An unanswered
question with a safe guess is assumed and marked, so a wrong guess shows and one tap fixes
it. One without a guess says what it would unlock: "Answer type to unlock up to 6". The
tasks are ordinary house tasks, so every screen shows them on the house's card. A task
edited on `/household/` is left alone by its guide.

**Projects**: one-off jobs that can wait on another ("Repaint the porch" waits on "Replace the
rotten boards"), and that come round again with one tap when done ("Again in 2 years?").
Screens skip a project that's waiting. Private facts, such as a gate code, are shown only
to adults and never on a screen.

The hub page has a **House** button, and a house's card opens its page in the app. The
database migrates itself. See [docs/houses.md](docs/houses.md).
## v2.33.3: every photo whole, on every screen

**No screen crops a card's photo any more.** Escape-room pictures, movie posters, trip
photos and album photos show whole, over a blurred copy of themselves that fills the rest
of the card, as the hub page and the Echo Show already drew them. On the Roku and the
Samsung TV, an escape room's picture or a movie's poster was zoomed to fill the screen and
lost its edges; now it shows whole, with the card's text along the bottom. The Roku's album
photos get the soft fill instead of black bars. The Mac panel and the iPhone widget draw
photos whole too, and draw a game's artwork whole beside the text. On the hub page, trip
tiles, escape-room tiles and movie posters show the whole picture.

The hub page updates when you deploy. For the rest, reinstall the Roku and Samsung TV apps,
rebuild the Mac app, and paste the new widget script into Scriptable.
[stream.md](docs/stream.md#how-screens-draw-an-image) has the rule.

## v2.33.2: the Echo Show keeps turning

**The Echo Show keeps turning through the cards** instead of stalling on one after a while
or after someone touched it. It moves to the next card on a timer that a touch or the
screen sleeping can't stop, and a tap moves on. It no longer asks for a fresh stream after
each pass, which real Shows never sent and some left the skill over; open the skill again
for fresh cards.

## v2.33.1: jobs that survive a Node upgrade

**The assistant's jobs and `./hub` wrappers run Node by its stable path** (such as
`/opt/homebrew/bin/node`), not the versioned one Homebrew or nvm installs it at, so
upgrading Node doesn't break them. Run `npx family-hub assistant install` again to rewrite
them. **The pipeline no longer reports `bird-buddy`, `tizen-tv` or `echo-show` as unknown**
on every sync; the Worker and the screens handle them.

## v2.33.0: install the assistant on the host

**`family-hub assistant install` sets up the host's side of the assistant from
`family.yaml`.** With OpenClaw it writes each agent's `./hub` wrapper (pinned to its channel
when it has one), the hub's part of its `TOOLS.md` with the family's channels, names, houses
and pets, and for an agent in a trip's channel its `USER.md` and limited tools. It also
routes channels to their agents and schedules the jobs (`Homestream: …`), each reporting to
the ops channel. It's safe to run again, and `--dry-run` says what it would change. With
the `command` runner it prints each agent's instructions and a crontab.
[docs/assistant.md](docs/assistant.md#installing-it-on-the-host) has it.

**New in `hub.agent`:** `jobs` (when each job runs, or `false`), and on a channel
`briefing` (when to check for a trip's briefing) and `name` (what the channel is called).
`family-hub assistant instructions` prints what an agent is told, and any job takes
`--pull` to update the hub repo first; the daily job is scheduled with it.
`family-hub task list` takes `--json`.

**Fixed:** the jobs read the family's timezone from `family.timezone`. Before, they used
UTC to name the day's conversation.

## v2.32.0: the assistant's jobs, for any agent and any chat

**The assistant's scheduled jobs are now `family-hub assistant` commands**: `daily` (the
week's plan and a summary), `briefing` (a trip's briefing when one is due), `inbox`
(answering the hub's Ask panels), `movies` (the month's picks) and `doctor`. Each does its
steps in code and wakes the agent only to write, so the agent never edits files or runs the
pipeline. A plan or picks that don't validate go back to the agent with the exact problems,
at most twice. A job prints nothing when all went well, so a scheduler posts only problems.
[docs/assistant.md](docs/assistant.md#its-jobs) has them, and how to schedule them with the
pull in the same command.

**They work with any agent, in any chat app.** `hub.agent.runner` says how they reach the
agent: `openclaw` (the default), or `command`, two programs you name. `hub.agent.chat` says
which chat app it's in (`slack` by default; `discord`, `whatsapp`, `telegram` and others),
which decides how posts are formatted and how ids are checked. A channel can name its own
agent with `agent:`.

**`chat:` replaces `slack:`** for a member's or guest's chat id. `slack:` is still read.
Channel and member ids from chat apps other than Slack are accepted by the hub and the
build.

Nothing changes for a hub until it uses the new commands. To move a host over, point its
scheduled jobs at them; with a runner set, `hub.agent.channels` needs an `ops` channel.

## v2.31.1: long conversations scroll on the wall tablet

**A long conversation with the assistant now scrolls on the wall tablet.** Before, the Ask
pop-up grew taller than the screen there, and its top and bottom were cut off. The tablet's
old WebView ignored the pop-up's height limit because it was written only in `dvh` units,
which that WebView doesn't know; it now has a plain `vh` limit too. The same fix covers the
day and event pop-ups. Checking for new answers no longer jumps back to the top, and in the
dark theme the pop-up's title bar is solid, so what scrolls under it stays hidden.

## v2.31.0: the hub on an Echo Show

**A new screen, `echo-show`, turns through the stream on an Echo Show**, early days. The
family makes its own private Alexa skill whose endpoint is the hub's `/api/alexa`; say
"Alexa, open family hub skill". Shows draw every card from its glance, photos whole over a
soft copy of themselves. Echo speakers, and the Echo Spot, read a short rundown of today
instead. It needs a Worker secret (`ALEXA_SKILL_ID`) and a Cloudflare Access bypass for
`/api/alexa`; [app/alexa/README.md](app/alexa/README.md) walks through the setup, including
Shows on another Amazon account. Cards don't refresh while the skill stays open yet.

## v2.30.2: birds on the TVs

**The Roku and Samsung TV apps show each bird over its whole photo**, like the pet
portraits, with where and when it came. Before, a bird card was drawn as a plain card with
its photo cropped. Reinstall the TV apps to get it (`app/roku/build.sh`, `app/tizen/build.sh`).

## v2.30.1: no false alarm after upgrading

**`family-hub doctor` no longer fails right after upgrading to v2.30** because the feeder
list the hub kept doesn't name its feeders yet. The hub now reads Bird Buddy again at once
when its list is from before v2.30, and the doctor waits for that read.

## v2.30.0: which house's feeder

**Each bird card says which house it visited** when the account has more than one feeder.
A species seen at two feeders gets a card for each. Name each feeder's house in
`family.yaml`, under `inputs.bird-buddy.feeders` (the feeder's name in the Bird Buddy app,
then a house's name on `/household/`). A feeder without one shows its own name.
`family-hub doctor` lists each feeder's house, and fails on a name that matches no feeder or
no house. [docs/inputs.md](docs/inputs.md#bird-buddy) has an example.

## v2.29.0: birds at the feeder

**A new input, `bird-buddy`, and a new component, `birds`.** If you have a Bird Buddy smart
feeder, the stream shows each bird that visited this week over its newest photo, with when
it last came, how often it came this week, and whether it's new to the feeder. The hub page
has a **Birds** tab, drawn full screen like the pet portraits, and every other screen draws
the card from its glance.

The Worker reads the feeder itself every half hour, so a bird shows up within about half an
hour of its postcard, not after the next morning's plan. It reads the account's feed of
postcards, and the birds Bird Buddy recognized on each, before anyone opens them. It never
opens, collects or shares a postcard. `family-hub doctor` reports when the feeder was last
read and why a read failed.

To turn it on, set the `BIRD_BUDDY_EMAIL` and `BIRD_BUDDY_PASSWORD` Worker secrets, add
`bird-buddy: {}` under `inputs:`, and add `birds` to `stream.components` if you list them.
An account that signs in with Google or Apple can't be read: make one with an email and
password and add it to the feeder as a member. [docs/inputs.md](docs/inputs.md#bird-buddy)
has the details.

## v2.28.1: notifications clear when you open the game

**Opening a game clears its "your move" notification**, whether or not you move. **The
Games icon's badge** still counts the games waiting on you: it now updates with every
notification, when you open a game and after you move, not only on the games list.
**After a deploy, the Games app loads the new version** as soon as it has it, instead of
showing the old page until the next time it's opened. A new game then works without closing
the app first.

## v2.28.0: chess, checkers, Go and Reversi

**Four more games to play on the hub: chess, checkers, Go and Reversi.** Start one from
Games (`/play/`) as before. They play by the full rules: in chess, castling, en passant,
promotion, and every way a game is drawn; in checkers, jumps you have to take and double
jumps; in Go, captures, ko and scoring once both players pass. The hub checks every move.
[docs/games.md](docs/games.md#playing-on-the-hub) has each game's rules.

**A move can take two taps.** In chess and checkers, tap a piece and the board shows where
it can go; tap the square to put it there, then **Move**. Go has **Pass** and **Resign**
buttons, and chess has **Resign**. The board is square for these games, so it's bigger on a
phone, and each player's chip says which side they play (White, Black, Red).

## v2.27.2: the publish step works again

**A hub that installs Homestream from GitHub could fail to publish.** The package left out
the output integrations (`integrations/outputs/`), so `family-hub publish` failed with "No output module
at integrations/outputs/hub-api/" and the plan and trips stopped reaching the hub. A rule in
`.gitignore` meant for an old generated folder matched them, and npm packs a GitHub install by
`.gitignore`. Upgrade, run `npm install`, and publish again. A test now checks that the package
holds every integration.

## v2.27.1: photos fill the screen

**A photo on the hub page fills the screen below the tabs, the way a pet's card does.** It
shows whole, over a blurred copy of itself, instead of on black. Before, on a short screen
such as a wall tablet in landscape, the bottom of each photo was cut off.

## v2.27.0: Games on your phone

**Games is an app for each person's phone, and it tells you when it's your move.** Open
`/play/` signed in as yourself and add it to the home screen. It opens to the games waiting
on you, then the ones waiting on the others; starting a game puts you first. **Tell me when
it's my move** turns on notifications for that phone: your turn, a new game with you in it,
and a game you're in ending. The icon's badge counts the games waiting on you. There's
nothing to set up: the hub makes its own key for notifications and keeps it in the household
database, which gets a table for the phones that asked. See
[docs/games.md](docs/games.md#on-your-phone).

## v2.26.0: games you play on the hub

**Play four in a row and dots and boxes, a move at a time, from any screen.** The hub page
has a **Games** button (`/play/`): pick a game and who's playing, and take turns from the
wall tablet, a phone or a laptop. Anyone in the family can move for whoever's turn it is;
the hub checks each move against the rules and keeps the game, so it can go on for days.
Every screen shows each game as a card, "Sam's move" over a picture of the board, and who
won when it's over. Dots and boxes is for two to four. See
[docs/games.md](docs/games.md#playing-on-the-hub).

The hub adds a table to the household database on its own the first time it's used.

## v2.25.0: every card on its tab

**A tab goes through all of its cards.** The hub page's tabs showed only the cards in the
current pass of the rotation, so with two games the Games tab cycled through one of them.
A tab now goes through every card of its component (every game's cards, every movie), and
the rotation still shows a few each pass.

**Games take turns one card at a time.** Each pass shows the next card of all the games,
the games alternating and each game's groups alternating within it, instead of one game's
cards together. `max` for games is 1 by default; a family that set `max.games` gets that
many in a row.

## v2.24.0: one card per pet, one per house

**Pets' and houses' tasks are on their portraits.** The `pets` and `house` components gave
each task its own card beside each pet's and house's portrait card, which listed the same
tasks. Now there's one card per pet and per house, over its photo when it has one, with its
next three tasks. A task leads the card's glance (what the widgets, the Mac menu bar and
the TVs show) once it's within its lead days, which the task's form now calls "Put first on
screens this many days before". A member's view lists their own tasks. A house task with no
place is on the house's card when there's one house, and on a "Home" card otherwise. A
stay that's on reads "Boarding now", not overdue.

Nothing to change: `pets` and `house` in `stream.components`, `dwell`, `max` or a widget's
`components=` mean `pet-portraits` and `house-portraits` now, so a hub that listed them gets
the portraits there instead. Screens draw the portraits already.

## v2.23.1

**Fixed**: a trip with no map and no things to do no longer shows an empty panel under its
highlights on the hub page's Trips view, and one or two highlights fill the row instead of
leaving empty columns.

**The catalog**: `catalog.yaml` lists every input, component and output. The README's "how
it works" picture is drawn from it (`npm run diagram`), and the tests check it against the
code and the docs, so neither can go stale. The docs list games as an input, and
`/household/` and game apps as outputs.

## v2.23.0: Homestream

**The project is now Homestream**: one stream, every screen. The repo moved to
`github.com/mrwalker/homestream`, and the package is named `homestream`. Nothing breaks:
GitHub redirects the old address, so a hub that pins `github:mrwalker/cc-family-hub#v…`
keeps installing, and `npx family-hub` works as before (`npx homestream` does too). To move
a hub over, change its dependency to `"homestream": "github:mrwalker/homestream#v2.23.0"`,
run `npm install`, and change `cc-family-hub` to `homestream` in `worker.js`'s import. The
Mac menu bar app and the Samsung TV app keep their ids, so installed copies keep their settings.

**Trip photos**: a trip can have up to ten photos, added under it on `/household/` › Trips. Until the trip has a shared album, its card shows one of them, a different one each turn, ahead of the trip app's hero. The household database gets a `trip_photos` table, which the Worker adds itself.

A portrait tab whose card is titled nearly like another tab ("Houses" beside "House") says "House photos". Work trips don't offer photos, since they get no card.

The example trip's hero is a JPG, so the TVs can draw it (a CC0 photo from the WordPress Photo Directory).

**Demo mode** (`hub.demo: true`, [docs/workspace.md](docs/workspace.md#demo-mode)): a hub anyone can look at and nobody can change. The Worker refuses writes with a message the pages show, reads the calendar from a published `events` fixture (`workspace/demo-events.yaml`, placed relative to today), and shows every visitor one member's view. The hub page wears a Demo badge. The grocery and trip apps show the demo's message instead of "sign in" (bump each trip's `sw.js` to pick that up; a family hub behaves as before).

Hub page fixes: the three-day calendar lays out days by the family's timezone, so a tablet in another zone no longer shows events a column off; its sticky day headers are opaque; a portrait tab whose card is titled like another tab ("Pets") says "Pet photos" instead.

Launch prep: MIT license, CI, this changelog, SECURITY.md and issue templates; `family-hub init` no longer copies the legacy trips, escape-rooms and movies YAML and puts `secrets.example.yaml` in the new repo; Node 20.12 is the floor; the example family is the Riveras throughout.

## v2.22.0

A **trip plan can say whom an item is for**: `groups` in `window.TRIP` and `who` on a schedule item (member or group ids), shown on the item and dimmed for everyone else; `links` on an item render as buttons (`https`, `tel:`, `mailto:`). The build checks `who`, and the trip summary carries it so the assistant's briefing can say who still needs to book. Bump each trip's `sw.js`.

## v2.21.2

The Samsung TV app draws `glance.art` artwork whole beside the text too.

## v2.21.1

A card's `glance.art` says its picture is artwork, and the Roku draws it whole beside the text instead of cropping it to fill the screen.

## v2.21.0

A game's app can **send screenshots** for its publisher to read (`family-hub games uploads`, [games.md](games.md#sending-screenshots)); its page API also says who's signed in, so an app can show that person's own account.

## v2.20.0

Games take turns by game, and each pass shows one card of each kind (`group`) instead of a run of one kind.

## v2.19.0

A game's app can **ask the assistant**: game channels in `hub.agent.channels` (`{ game: "chess-club" }`) and the inbox API filtered to one game ([games.md](games.md#asking-about-a-game)).

## v2.18.0

**games**: a family's games publish cards to the hub (`family-hub games publish`, [games.md](games.md)), which rotate like any component and have a Games tab on the hub page. A game's own app can live in the hub repo's `public/`.

## v2.17.0

The **grocery app** at `/grocery/`: the shared list on a phone, for shopping. It doesn't rotate, keeps the screen on, groups items by store section, and works offline.

## v2.16.0

Trip apps have a **Photos** tab once their trip has a shared album.

## v2.15.4

The hub page's tabs keep their order while a trip is on.

## v2.15.3

The hub page's pop-ups (a day's details, Ask) are solid in dark mode.

## v2.15.2

The trip apps' Ask panel is nearly solid, so it reads over the trip photo. Bump each trip's `sw.js`.

## v2.15.1

A trip's channel sees only the calendar events about the trip, not family members' own appointments.

## v2.15.0

The assistant reads the family's **calendar** (`family-hub calendar`): any range from a household channel, only a trip's days from its channel. `trip brief` includes the trip app's departure note and quick facts.

## v2.14.0

**ask the assistant from the hub**: an Ask button on the hub page and an Ask panel in every trip app (offline-first), whose questions reach the assistant in the family's chat and whose answers come back; notes from the assistant on those panels. Bump each trip's `sw.js`.

## v2.13.0

**the assistant, confirmed changes**: removing from a trip or the grocery list, re-dating a trip and archiving a task wait for an adult's yes on `/household/` › Assistant (or from an ops channel), which also shows what the assistant did, with undo. Tasks, chores and movie marks from chat, by the household's own rules; channels for the pets, one house, or movies. Saving a trip on `/household/` no longer quietly undoes what the assistant added since the form was opened.

## v2.12.1

The assistant can say who asked by name when it doesn't have their chat id.

## v2.12.0

**the assistant** ([assistant.md](assistant.md)): an agent in the family's chat adds to a trip's lists and the grocery list with `family-hub trip …` and `grocery …`. Each chat channel is mapped to what it may touch (`hub.agent.channels`), every change is logged and can be undone, `trip brief` gives the facts for a briefing, and `family-hub doctor` checks the live hub.

## v2.11.1

A slow iCloud album never holds up the stream: album lists are kept in KV and loaded by a cron trigger (add `triggers` to `wrangler.jsonc`, as in the template).

## v2.11.0

**house portraits**: each house full screen over its photos (added on `/household/` like a pet's), with what's next there. A portrait's tasks carry what the task's own card says (booking, time, provider, a stay's end), so a family can show the portraits instead of the `pets` and `house` lists. Pet portraits are titled "Dogs".

## v2.10.1

The home-screen icon is the house the TV apps use, and an album photo that iCloud keeps only as a small original (no medium or full JPEG) now shows.

## v2.10.0

The hub works as a **phone app**: added to the home screen it opens full screen with its own icon and name (`hub.shortTitle`), and its clock fits a phone.

## v2.9.2

An escape room can name the **trip** it was played on; its tile links to that trip's card, and the hub page opens any trip from a `/#trip:<id>` link.

## v2.9.0

**trips** kept by the hub: added and changed on `/household/`, each with its map found from the destination, so a new trip no longer needs an edit to `trips.yaml`.

## v2.8.0

**movies** picked monthly by the family's assistant, in theaters and streaming, with posters; everyone marks what they want to see and what they've seen.

## v2.7.0

**escape rooms** kept by the hub: added on `/household/` after a game, each with its room's picture, found on its link.

## v2.6.1

The **chore board** on the hub page: a column per kid, each chore a tile to tap, for the wall tablet.

## v2.6.0

**chores:** jobs that rotate weekly among the kids, each with its chores on a clear schedule, ticked off on `/household/` by anyone in the family and shown on every screen.

## v2.5.2

Pet portraits full screen on the TV apps (Samsung and Roku) too.

## v2.5.0

A **photo** for each pet, added on `/household/`, and **pet portraits**: each pet full screen over its photo on the hub page, with what's next for it.

## v2.4.0

Booked appointments on a family **Google Calendar**, both ways.

## v2.3.0

A family's **places** (more than one house), the same task for **several pets** at once, **booking** an appointment, and **stays** such as boarding.

## v2.2.0

**the house:** services, maintenance and fixes.

## v2.1.0

The planner reads household records.

## v2.0.0

The base (D1, the write API, sign-in checks, the `/household/` page) and **pets**.

## Before v2.0

The v1 series built the pipeline (sync, plan, publish), the hub Worker and page, the trip-app
engine, the stream and its card contract, and the first screens: iPhone widgets, the Mac menu
bar, and the Roku channel.
