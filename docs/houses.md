# The House App

A phone app for each house's record and its upkeep, served at `/house/` on every hub with a
household database. There's nothing to set up and no folder to add to your hub repo. The
hub page's **House** button opens it, and so does tapping a house's card.

The app starts as **the house's record**: its systems with their makes, models and filter
sizes, the parts to buy again, measurements, rooms, people, notes, and what went wrong and
how it was fixed. From that record, **built-in guides keep the routine maintenance**. Tell
it the heating and cooling has a 1-inch filter and it plans a filter change every month;
tell it the water heater is tankless and it plans descaling and the inlet screen. The
tasks it plans are ordinary household tasks, so every screen shows them on the house's
card with nothing more to do.

`/household/` stays as it is, for changing any task by hand.

## A house's page

- **The line at the top** says how much it keeps and what more it could:
  "7 routines kept · 2 more if you answer 2 questions", then the common systems the house
  hasn't added yet, each with how many routines it would keep. Tap one to add it.
- **Coming up**: the upkeep due in the next two months. **Done** marks it done today;
  tap the task for its how-to, to mark it done on another day, or to send it back to its guide.
- **Systems**: each system, what it keeps, and which answer would unlock more.
- **Projects**: one-off jobs such as staining the fence or replacing rotten boards. A project can
  wait on another ("Repaint the porch" waits on "Replace the rotten boards"). Screens don't show a
  waiting project until the job it waits on is done. When a project is done, the app asks
  **Again in…?**: one tap and restaining the deck comes round again in two years.
- **The record**: parts to buy again (with a link to where), measurements, rooms, people
  (the neighbors, the installer who services the softener), and notes.
- **What went wrong**: what happened, when, what fixed it, and whether it's solved, so the
  next person who sees the AC running all day finds it.

## A system's page

Pick what the system is and the guide asks only what matters for it. Every answer is
optional, and the page saves as you go.

- **Assumed answers.** With no answer, a guide assumes the common modern case and says so:
  "Filter thickness: 4 inch (assumed) · every 6 months". If it's wrong, tap the right
  answer and the upkeep re-plans: a 1-inch filter comes due within the month.
- **Unlocking.** A routine that needs an answer with no safe guess waits for it: "Answer
  type to unlock up to 6". The locked routines are listed with what they need.
- **Upkeep** lists what it keeps, with each task's next date, and notes what doesn't apply
  ("Doesn't apply here: flush sediment from the water heater").
- **Where to find it** and **When something's wrong**: the guide's notes, such as where a
  4-inch filter usually hides.
- **More about it**: any other fact, such as a serial number or where the shutoff is. Mark
  one **private** (a gate code) and only adults see it. Private facts never reach a task,
  a card or a screen. Passwords belong in a password manager; note where they are.
- **A list**, for a guide that keeps one: a sprinkler system's zones.

Name a system to tell two apart ("downstairs AC", "garage fridge"); its tasks use the name.

Tap one of its tasks to add **your note for next time** ("the filter slot is behind the
furnace door"); it leads that task's notes from then on.

## The guides

| Guide | What it keeps (with the answers it needs) |
|---|---|
| Heating and cooling | Filter by thickness (1": monthly, 2": 3 months, 4": 6 months, 5": 9 months; sooner with pets), condensate drain twice a year, thermostat and sensor check each spring and fall, spring tune-up, fall heating tune-up (gas or heat pump), replacement at 15 years (year installed) |
| Water heater | Tankless: descale every 6 months (12 with softened water), inlet screen. Tank: flush and relief valve yearly, anode every 3 years (2 with softened water). Replacement at 10 or 20 years |
| Water softener and filtration | Salt monthly, brine tank yearly; UV lamp yearly, reverse osmosis prefilters yearly and membrane every 2 years, sediment filter every 3 months, the installer's yearly service (each when you say it's there) |
| Well and pump | Water test and wellhead check yearly, pressure tank charge yearly, freeze prep in November, pump replacement at 12 years |
| Septic system | Pumping every 3 years (from when it was last pumped); for aerobic systems, chlorine monthly and service every 4 months |
| Smoke and CO alarms | Test monthly, batteries each November (unless sealed), smoke alarms replaced at 10 years, CO alarms at 7 |
| Fire extinguishers | Check every 3 months; disposable ones replaced at 12 years, rechargeable ones serviced every 6 |
| Refrigerator | Water filter every 6 months, coils yearly |
| Dishwasher | Filter monthly, leak check yearly |
| Range hood | Grease filters every 3 months, charcoal filter every 6 (recirculating) |
| Clothes dryer | Vent duct yearly (every 6 months on a long run), outside flap twice a year |
| Garage door | Auto-reverse test every 3 months, lubrication twice a year |
| Fireplace and chimney | The sweep or gas inspection each September |
| Gutters | Cleaning each April and November, or a guard check |
| Paperwork and dates | Insurance review a month before renewal, property tax, HOA dues, homestead exemption, the end of a home warranty |
| Sprinklers | Kept as a record with its zones; the backflow test when it's required |
| Something else | A record only: a grill, an outdoor fridge, the lights |

Each guide cites where its intervals come from on the system's page. The guides live in
[`app/worker/house/guides.js`](../app/worker/house/guides.js), with tests in
`test/house.test.js`; [contributing.md](contributing.md) covers adding one.

## Changing what a guide planned

A guide's task is an ordinary task. Edit its date or how often on `/household/`, or archive
it there, and it's **pinned**: the guide leaves it alone from then on, even when the
system's answers change. Tap the task in the app and choose **Go back to the guide** to
undo that.

Changing a system's answers re-plans its tasks. A task keeps its own date unless its
schedule changed. A new interval takes the sooner of the task's date and the new interval
from when it was last done. A routine that no longer applies archives its task. Removing a
system archives all of its tasks.

When a new release changes the guides, every system is re-planned the next time the app
is opened.

## Who can do what

Adults change everything. Everyone else in the family can look, except at private facts.
A screen never sees the record, only the tasks.

## API

All under `/api/household`, with the same sign-in as `/household/`
([app/worker/house/house.js](../app/worker/house/house.js) has the details):

| Request | Does |
|---|---|
| `GET /house` | Everything the app shows: the guides' questions, places with their lines, systems with what each keeps, the record, history, house tasks and recent completions |
| `POST /house/systems` | Adds or changes a system (`id`, `placeId`, `guide`, `label`, `facts`, `extra`, `notes`, `archived`) and re-plans it |
| `POST /house/items` | A part, measurement, room, person, note, or a row of a system's list |
| `POST /house/history` | Something that went wrong, and its fix |
| `POST /house/projects` | A project or a fix, with `blockedBy` |
| `POST /house/tasks/:id/done` `/undo` `/again` `/reset` | Done (on `doneOn`), take it back, make a finished project repeat, return a pinned task to its guide |

Every POST answers with the same body as `GET /house`.

## Coming later

Housekeeper and maintenance mode for a house's screens, offers to the grocery list,
weather-triggered tasks, the yard, the pool and spa, and rentals, on the same engine.
Vehicles and equipment have their own app: [vehicles.md](vehicles.md). See [roadmap.md](roadmap.md).
