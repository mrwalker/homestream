# The Vehicles App

A phone app for the family's vehicles and equipment, served at `/vehicles/` on every hub
with a household database: the cars and trucks, a UTV, the lawn mower, the leaf blower and
other small engines. There's nothing to set up. Open it from the bottom of the
[house app](houses.md), or by tapping a vehicle's card.

It runs on the same engine as the house app. Record what you know about each vehicle and
**built-in guides keep its upkeep**: oil changes, tire rotations, filters, the transmission
fluid, the battery, the registration, the inspection and the insurance renewal. Car service
goes by **the mile or the month, whichever comes first**. The tasks are ordinary household
tasks in the **Vehicles** area, so every screen can show them, and `/household/` › Vehicles
changes any of them by hand.

## Mileage

- **Enter the mileage** whenever you see the odometer. A vehicle's page shows the last
  reading and an estimate for today ("84,210 miles on Jun 1 · about 85,400 now").
- **How far it goes a day** comes from two readings a month or more apart in the last
  400 days. Until there are two, it comes from the "Miles a year" answer (12,000 assumed).
- **A job done at so many miles.** Marking a task done asks, optionally, at how many miles.
  That's a reading too, and the next one is timed from it: oil changed at 84,500 on a 7,500-mile
  interval, at 12,000 miles a year, comes due 228 days later, or in a year if that's sooner.
- **Note the mileage** comes due a month after the last reading, however it was entered. It
  stays in the app; screens don't show it.

Without a mileage, the routines that go by the mile are locked: "Answer mileage to unlock
up to 5".

## Your notes on a job

Tap a task to add **your note for next time**: "Full synthetic only; the drain plug takes a
new crush washer". It leads that task's notes from then on, ahead of the guide's how-to.
House systems take notes the same way.

## Private facts

The VIN, and any fact under **More about it** marked private (a dash cam's Wi-Fi password),
only reach adults, and never a task, a card or a screen. Passwords belong in a password
manager; note where they are.

## The guides

| Guide | What it keeps (with the answers it needs) |
|---|---|
| Car, truck or SUV | Oil and filter every 5,000, 7,500 (assumed) or 10,000 miles or a year (not electric); tires rotated every 5,000 miles or 6 months; cabin air filter every 15,000 miles or a year; engine air filter every 30,000 miles or 3 years; transmission fluid at the manual's interval or 6 years; brake fluid every 3 years; wipers and a recall check yearly; the 12-volt battery at 5 years (its year); registration, inspection and insurance renewal (their days) |
| UTV or ATV | Oil and filter each March, air filter every 3 months in dust (6 otherwise), drive belt yearly, grease every 6 months, coolant each October, registration |
| Lawn mower | Spring tune-up (gas), blade sharpened in March and June, put away in November, tires and battery for a riding mower |
| Small engine or tool | Spring tune-up (gas), a generator run monthly, put away in November |

Each guide cites where its intervals come from. A maker's own schedule wins: answer the
questions to match it, or change the task on `/household/`. The guides live in
[`app/worker/house/vehicle-guides.js`](../app/worker/house/vehicle-guides.js), with tests in
`test/vehicles.test.js`; [contributing.md](contributing.md) covers adding one.

## On the screens

The `vehicles` component makes a card for a vehicle only when something is close (within its
lead days: 14 for maintenance, 30 for paperwork) or overdue: "Outback · Change the Outback's
oil Friday". A vehicle that's fine for months isn't news. See [stream.md](stream.md).

## Who can do what

Adults add and change vehicles, enter the mileage and mark jobs done. Everyone else in the
family can look, except at private facts.

## API

All under `/api/household`, with the same sign-in as `/household/`
([app/worker/house/house.js](../app/worker/house/house.js) has the details). `GET /house`
includes `vehicles`, each with its `odometer` (`miles`, `on`, `now`, `perDay`) and what it keeps.

| Request | Does |
|---|---|
| `POST /house/vehicles` | Adds or changes a vehicle (`id`, `guide`, `label`, `facts`, `extra`, `jobs`, `notes`, `archived`) and re-plans it. `facts.miles` becomes a reading when it changed |
| `POST /house/vehicles/:id/miles` | A reading: `miles`, and `on` (a past day; today if left out) |
| `POST /house/projects` | With `vehicleId`, a project or fix for that vehicle |
| `POST /house/tasks/:id/done` | With `miles`, the job was done at that reading |

Every POST answers with the same body as `GET /house`.
