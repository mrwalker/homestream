# Roadmap

What's next for the hub, roughly in order. The other docs describe what's built.

## Next

### A walkthrough for the assistant

v2.33 installs a host's whole assistant setup from `family.yaml`. Still to write: an
assistant in Slack with OpenClaw, start to finish, in [assistant.md](assistant.md), and the
Rivera family's channels in the example workspace.

### v3: the calendar is the plan

The weekly plan was a report: a summary, notes on each event, flags. It ran, landed on a
card, and nothing came of it. What a family wants is for **every event on everyone's
calendar to be complete and right, and for the right things to be on it at all.** In v3 the
assistant works in the calendars themselves, and asks the family only what it can't find out.

- **Complete events.** Each event has its title, time, location, and who's going, and its
  description carries the contacts, who's driving and what to bring. The assistant keeps a
  section of the description and a short tail on the title ("Soccer · Jordan drives") as its
  own, and rewrites them freely. It changes a location or an invitee itself, and every such
  change can be undone in a tap. It asks before moving an event's time.
- **Invited isn't going.** Families invite people to an event for reference. The hub reads
  required guests as going and optional ones as for reference, and helps a family get used to
  that: at first it asks, then it learns the family's habits ("adults are on the kids' events
  for reference").
- **Open questions replace the plan.** What the assistant can't fill becomes a question:
  "Who's driving Riley on Thursday? Alex is away." The `questions` card replaces `plan`, and an
  answer from the card, the chat or a voice assistant goes straight into the event.
- **Time scales.** A family lists what each horizon should hold, and the assistant checks
  each on its own rhythm: the year (school breaks, holidays, a summer trip, birthdays), the
  quarter and month (recitals, checkups, a weekend away), and the week (every event complete,
  every ride with a name on it).
- **Balance.** Every event gets a category, the past year's included. Each member's profile
  says what they need regularly (a play date every three weeks, a date night every two), and
  the assistant notices when one is overdue and suggests times that fit.

Each person signs in to the hub with Google once, which lets it write to their calendar,
invite people and read their contacts. That's the change to setup that makes this a major
version. The design is in [architecture.md](architecture.md#the-calendar-assistant).

| Release | What it adds |
|---------|--------------|
| v3.0 | Google sign-in for each member; the assistant completes events (its own description section and title tail, location and invitees with undo, times on asking); the weekly check; `questions` replaces `plan` |
| v3.1 | **Voice assistants:** the open questions, the grocery list, chores and "what's tomorrow" by voice, then the stream's cards on smart displays, each kid's in their own view |
| v3.2 | The year, quarter and month checks, from the family's lists |
| v3.3 | Categories for every event, past ones included, and nudges from each member's rhythms |
| v3.4 | Contacts in events; diet restrictions in profiles, used wherever food comes up; a cook's night as a complete event whose ingredients reach the grocery list before the shop |

Open questions for the design:

- Kids' Google accounts under Family Link may not be allowed to sign in to a third-party app.
  A parent may need to grant access for a kid's calendar.
- Where the sign-in tokens live: encrypted in D1 so the Worker makes every calendar change
  (one data path, with the log and undo it already has), or on the pipeline's machine.
- Whether the voice assistant's display can hold a card for long, or only answers and returns
  to its home screen. A short spike decides how much of v3.1 is voice and how much is cards.
  The spike is built: the [`echo-show`](outputs.md#echo-show) output draws the stream on an
  Echo Show, and [its README](../app/alexa/README.md#the-spike-how-long-does-the-screen-stay-up)
  says what to measure on each model. Findings so far: an Echo Show holds the skill's screen
  for the 30-minute idle timeout and longer (35 to 68 minutes on an Echo Show 8), ending only
  when someone leaves; real Shows never send the skill a request while it turns, so its cards
  stay as they were when it opened; the Echo Spot reports no screen and reads the rundown
  like the speakers; Alexa+ opens the skill only when the phrase ends in "skill". A Show
  never ends a session itself: each lasts until the skill is opened again, overnight if
  need be, whatever the screen shows. A touch, the screen sleeping, or the Show itself
  cancels a turning command (`AutoPage`) for good, so the cards move on by a tick that sets
  which card is showing.

Activities, planned before v3 (filling a practice's missing address, phone number or
link, and asking when the hub can't), is part of v3.0: the assistant writes what it finds
into the event itself, so it shows in every calendar app and not only on the hub.

### A grandparent's screen

A screen in someone else's home, kept by the family from afar: a grandparent's TV or frame.
It shows their own view of the stream: the family's photos as they're added, what the
grandkids are up to (a trip's countdown, a game, a recital), and their own day (a visit,
an appointment, a reminder to take a pill). Nobody at that end sets anything up: the
screen shows a code, and someone in the family enters it on their phone. The family adds
the visits and reminders on `/household/`.

To work out: a member who isn't in the household (their own calendar, their own view,
nothing private from the family's), reminders that help without claiming to be medical, and
a store app for the TV so it needs no developer mode (Fire TV first).

### The house app, next steps

The [house app](houses.md) keeps each house's record and plans its upkeep from built-in
guides. Next, on the same engine:

- **Vehicles and equipment**: cars by make, model and mileage ("every 10,000 miles or 12
  months"), registration and inspection dates, small engines (a UTV, the mower, the blower).
- **Housekeeper and maintenance mode**: one tap turns a house's screens into the helper's
  list for the visit, with a printable checklist. Each screen needs to know which house it's in.
- **Offers to the grocery list**: a filter shows in grey on the list a few days before it's due.
- **Weather**: a hard freeze forecast adds "drip the faucets".
- **Yard and land, pool and spa**, each its own app.

### Second homes and rentals

A house the family uses some weekends, or lets out. Houses already have their services,
upkeep and portraits. This adds:

- **For the family:** opening and closing checklists, and the weekend there on the calendar.
- **For guests:** a guest view on the house's TV: welcome, wifi, house rules, checkout steps
  and local picks, changing with each stay.
- **For the host:** stays from the booking calendar (an ICS link), each with its turnover
  as a house task.

### Samsung TVs

The app is in `app/tizen/`. It runs on four Samsung TVs at two sites, and survives
restarts. Still to learn: whether SmartThings routines can open it on a schedule.

## Later

Ideas, not commitments:

- More inputs: weather, school and sports calendars by ICS link, Todoist, school email
  turned into events and tasks.
- Tasks for people as well as pets and houses: checkups, refills, and renewals (passports,
  registrations, insurance).
- Store apps for the TVs, each paired by a code, so no screen needs developer mode.
- "One year ago" photos and past trips on the day.
- More outputs: a morning summary by email or text, an Apple TV screensaver, an e-ink frame.
- A family's own components, loaded from its hub repo the way its own inputs are.
- Photos from Google Photos or a folder, for families that aren't on iCloud.
- Trip check-ins in D1 or a Durable Object, so phones on a trip never contend over KV.

## Built

What's built, release by release, is in the [changelog](../CHANGELOG.md): household records
and pets (v2.0), the house (v2.2), chores (v2.6), escape rooms and movies (v2.7, v2.8), trips
kept by the hub (v2.9), the phone app (v2.10), portraits (v2.11), the assistant (v2.12 to
v2.15), the grocery app (v2.17), games that publish cards (v2.18 to v2.21), the rename to Homestream
(v2.23), games played on the hub (v2.26, v2.27) and the house app (v2.34). The designs are in
[architecture.md](architecture.md).
