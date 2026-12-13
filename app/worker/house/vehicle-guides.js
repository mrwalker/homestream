/**
 * The vehicle guides: cars and trucks, UTVs, mowers and small engines. The same shape as
 * the house guides (guides.js), with two more things a routine can say:
 *
 *   miles: n or f => n   it's also due every n miles, whichever comes first. It needs the
 *                        vehicle's mileage (the "miles" question, kept as odometer readings
 *                        in vehicle_miles, not as a fact): without one it's locked, and the
 *                        app asks for it ("Add its mileage to unlock 7").
 *
 * A question of type "miles" is the odometer. A question of type "money" doesn't exist:
 * no costs, by the family's choice.
 *
 * Intervals are the common advice for a family vehicle. A maker's own schedule (in the
 * manual, or the maintenance light) wins: edit the task on /household/, or answer the
 * oil change question.
 */

const YES_NO = [["yes", "Yes"], ["no", "No"]];
// "the Outback", and a name that already says "the" as it is.
const the = label => (/^the /i.test(label) ? label : `the ${label}`);
const plusYears = (year, n) => (/^\d{4}$/.test(String(year ?? "")) ? `${Number(year) + n}-06-01` : null);
const burnsFuel = f => f.fuel !== "electric";

/** The dates every road vehicle has. */
const PAPERWORK = [
  { key: "registrationDue", label: "Registration renews", type: "day" },
  { key: "inspectionDue", label: "Inspection due", type: "day", hint: "Where your state requires one" },
  { key: "insuranceRenews", label: "Insurance renews", type: "day" },
];
const paperworkRoutines = [
  {
    id: "registration",
    title: (f, label) => `Renew ${the(label)}'s registration`,
    needs: ["registrationDue"],
    on: f => [f.registrationDue],
    kind: "paperwork",
    howto: "Many states need the inspection done first. Put the new sticker on as soon as it comes.",
  },
  {
    id: "inspection",
    title: (f, label) => `Get ${the(label)} inspected`,
    needs: ["inspectionDue"],
    on: f => [f.inspectionDue],
    kind: "paperwork",
  },
  {
    id: "insurance",
    title: (f, label) => `Review ${the(label)}'s insurance before it renews`,
    needs: ["insuranceRenews"],
    on: f => [f.insuranceRenews],
    kind: "paperwork",
    howto: "Check the drivers and the coverage still fit, and compare a quote or two.",
  },
];

export const VEHICLE_GUIDES = [
  {
    id: "car",
    name: "Car, truck or SUV",
    group: "Vehicles",
    icon: "🚗",
    noun: "car",
    hint: "Name it so everyone knows which: the Outback, the blue truck.",
    questions: [
      { key: "miles", label: "Mileage", type: "miles", hint: "What the odometer says now" },
      { key: "year", label: "Year", type: "year" },
      { key: "make", label: "Make", type: "text" },
      { key: "model", label: "Model", type: "text" },
      { key: "fuel", label: "Runs on", type: "choice", default: "gas",
        options: [["gas", "Gas"], ["hybrid", "Hybrid"], ["diesel", "Diesel"], ["electric", "Electric"]] },
      { key: "oilMiles", label: "Oil change every", type: "choice", default: "7500",
        options: [["5000", "5,000 miles"], ["7500", "7,500 miles"], ["10000", "10,000 miles"]],
        hint: "The manual or the maintenance light says; most newer cars on synthetic go 7,500 to 10,000" },
      { key: "oil", label: "Oil", type: "text", hint: "Like 0W-20 full synthetic, 4.8 quarts" },
      { key: "atf", label: "Transmission fluid", type: "text", hint: "The type the manual names, and how much" },
      { key: "atfMiles", label: "Transmission fluid schedule", type: "choice",
        options: [["30000", "30,000 miles"], ["60000", "60,000 miles"], ["100000", "100,000 miles"], ["never", "Never (sealed for life)"]],
        hint: "In the manual's maintenance schedule" },
      { key: "tires", label: "Tire size", type: "text", hint: "On the tire's sidewall, like 235/60R18" },
      { key: "milesPerYear", label: "Miles a year, roughly", type: "number", default: "12000",
        hint: "Until a few readings show how much it's driven" },
      { key: "batteryYear", label: "Battery's year", type: "year", hint: "When its 12-volt battery went in; often on a sticker on the battery" },
      ...PAPERWORK,
      { key: "vin", label: "VIN", type: "text", private: true },
      { key: "plate", label: "License plate", type: "text" },
      { key: "manual", label: "Owner's manual (a link)", type: "text" },
    ],
    routines: [
      {
        id: "mileage",
        title: (f, label) => `Note ${the(label)}'s mileage`,
        every: [1, "month"],
        howto: "Read the odometer and enter it: the oil changes and tire rotations are timed by it.",
      },
      {
        id: "oil",
        title: (f, label) => `Change ${the(label)}'s oil${f.oil ? ` (${f.oil})` : ""}`,
        needs: ["miles", "fuel", "oilMiles"],
        when: burnsFuel,
        miles: f => Number(f.oilMiles),
        every: [12, "month"],
        howto: "And the oil filter. Most shops reset the maintenance light; if you do it yourself, the manual says how.",
      },
      {
        id: "rotate",
        title: (f, label) => `Rotate ${the(label)}'s tires`,
        needs: ["miles"],
        miles: 5000,
        every: [6, "month"],
        howto: "Ask them to check the tread and the pressure too. Tread under 4/32 of an inch (the top of Washington's head on a quarter) is time for new tires.",
      },
      {
        id: "cabin-filter",
        title: (f, label) => `Change ${the(label)}'s cabin air filter`,
        needs: ["miles"],
        miles: 15000,
        every: [12, "month"],
        howto: "Usually behind the glove box. A five-minute job with no tools on most cars.",
      },
      {
        id: "air-filter",
        title: (f, label) => `Change ${the(label)}'s engine air filter`,
        needs: ["miles", "fuel"],
        when: burnsFuel,
        miles: 30000,
        every: [3, "year"],
      },
      {
        id: "atf",
        title: (f, label) => `Change ${the(label)}'s transmission fluid${f.atf ? ` (${f.atf})` : ""}`,
        needs: ["miles", "atfMiles"],
        when: f => f.atfMiles !== "never" && f.fuel !== "electric",
        miles: f => Number(f.atfMiles),
        every: [6, "year"],
        howto: "Use only the type the maker names; the wrong fluid can ruin a transmission.",
      },
      {
        id: "brake-fluid",
        title: (f, label) => `Replace ${the(label)}'s brake fluid`,
        every: [3, "year"],
        howto: "Brake fluid takes on water over time. Most makers say every 2 to 3 years.",
      },
      {
        id: "wipers",
        title: (f, label) => `Replace ${the(label)}'s wiper blades`,
        every: [12, "month"],
      },
      {
        id: "battery",
        title: (f, label) => `Replace ${the(label)}'s 12-volt battery`,
        needs: ["batteryYear"],
        due: f => plusYears(f.batteryYear, 5),
        howto: "Most last 3 to 5 years, less in hot climates. Many parts stores test it free.",
      },
      {
        id: "recalls",
        title: (f, label) => `Check ${the(label)} for open recalls`,
        every: [12, "month"],
        howto: "Enter the VIN at nhtsa.gov/recalls. Recall repairs are free at a dealer.",
      },
      ...paperworkRoutines,
    ],
    where: "The maintenance schedule is in the owner's manual (or the maker's app). The tire pressure is on a sticker inside the driver's door.",
    trouble: "A warning light that flashes, or the temperature gauge climbing: pull over and stop. A steady check-engine light: get it read soon (many parts stores do it free).",
    sources: "Common maintenance schedules for passenger vehicles; NHTSA for recalls and tire tread.",
  },
  {
    id: "utv",
    name: "UTV or ATV",
    group: "Vehicles",
    icon: "🛻",
    noun: "UTV",
    questions: [
      { key: "year", label: "Year", type: "year" },
      { key: "make", label: "Make", type: "text" },
      { key: "model", label: "Model", type: "text" },
      { key: "oil", label: "Oil", type: "text", hint: "The type the manual names" },
      { key: "coolant", label: "Coolant", type: "text", hint: "Like 50/50 green" },
      { key: "dusty", label: "Driven in dust", type: "yesno", options: YES_NO, default: "yes" },
      { key: "registrationDue", label: "Registration renews", type: "day" },
      { key: "vin", label: "VIN", type: "text", private: true },
      { key: "manual", label: "Owner's manual (a link)", type: "text" },
    ],
    routines: [
      {
        id: "oil",
        title: (f, label) => `Change ${the(label)}'s oil and filter${f.oil ? ` (${f.oil})` : ""}`,
        on: ["03-01"],
        howto: "Before the season. Most makers say every 100 hours or yearly, whichever comes first.",
      },
      {
        id: "air-filter",
        title: (f, label) => `Clean ${the(label)}'s air filter`,
        needs: ["dusty"],
        every: f => [f.dusty === "yes" ? 3 : 6, "month"],
        howto: "Dust kills these engines. Check the pre-filter too, and that the intake boot is sealed.",
      },
      {
        id: "belt",
        title: (f, label) => `Check ${the(label)}'s drive belt`,
        every: [12, "month"],
        howto: "Glazing, cracks or missing cogs mean it's time. Carry a spare belt.",
      },
      {
        id: "grease",
        title: (f, label) => `Grease ${the(label)}`,
        every: [6, "month"],
        howto: "The grease fittings on the suspension and driveline, per the manual.",
      },
      {
        id: "coolant",
        title: (f, label) => `Check ${the(label)}'s coolant${f.coolant ? ` (${f.coolant})` : ""}`,
        on: ["10-15"],
        howto: "Before it freezes: the level, and its strength with a cheap tester.",
      },
      {
        id: "registration",
        title: (f, label) => `Renew ${the(label)}'s registration`,
        needs: ["registrationDue"],
        on: f => [f.registrationDue],
        kind: "paperwork",
      },
    ],
    trouble: "Belt slipping or a burning smell: stop and let it cool; check the belt.",
    sources: "UTV makers' maintenance schedules (oil yearly or every 100 hours).",
  },
  {
    id: "mower",
    name: "Lawn mower",
    group: "Equipment",
    icon: "🌿",
    noun: "mower",
    questions: [
      { key: "kind", label: "Kind", type: "choice", default: "push", options: [["push", "Push or self-propelled"], ["riding", "Riding or zero-turn"]] },
      { key: "power", label: "Power", type: "choice", default: "gas", options: [["gas", "Gas"], ["battery", "Battery"]] },
      { key: "make", label: "Make", type: "text" },
      { key: "model", label: "Model", type: "text" },
      { key: "serial", label: "Serial number", type: "text" },
      { key: "blade", label: "Blade part number", type: "text" },
      { key: "manual", label: "Owner's manual (a link)", type: "text" },
    ],
    routines: [
      {
        id: "tune-up",
        title: (f, label) => `Spring tune-up for ${the(label)}`,
        needs: ["power"],
        when: f => f.power === "gas",
        on: ["03-01"],
        howto: "Change the oil, the air filter and the spark plug, and clean under the deck.",
      },
      {
        id: "blade",
        title: (f, label) => `Sharpen ${the(label)}'s blade${f.blade ? ` (${f.blade})` : ""}`,
        on: ["03-01", "06-15"],
        howto: "Disconnect the spark plug wire (or take the battery out) first. A dull blade tears the grass and browns the tips.",
      },
      {
        id: "store",
        title: (f, label) => (f.power === "gas" ? `Put ${the(label)} away for winter` : `Store ${the(label)}'s battery for winter`),
        needs: ["power"],
        on: ["11-15"],
        howto: "Gas: add fuel stabilizer and run it for a few minutes, or run the tank dry. Battery: store the battery indoors, about half charged.",
      },
      {
        id: "riding",
        title: (f, label) => `Check ${the(label)}'s tires and battery`,
        needs: ["kind"],
        when: f => f.kind === "riding",
        on: ["03-01"],
        howto: "Tire pressure is on the sidewall. A trickle charger over winter saves the battery.",
      },
    ],
    sources: "Small-engine makers' guidance (oil and plugs each season, fuel stabilizer for storage).",
  },
  {
    id: "small-engine",
    name: "Small engine or tool",
    group: "Equipment",
    icon: "🪚",
    noun: "tool",
    hint: "A leaf blower, trimmer, chainsaw, pressure washer or generator.",
    questions: [
      { key: "kind", label: "What it is", type: "choice",
        options: [["blower", "Leaf blower"], ["trimmer", "String trimmer"], ["chainsaw", "Chainsaw"], ["washer", "Pressure washer"], ["generator", "Generator"], ["other", "Something else"]] },
      { key: "power", label: "Power", type: "choice", default: "gas", options: [["gas", "Gas"], ["battery", "Battery"]] },
      { key: "mix", label: "Fuel", type: "text", hint: "Like 50:1 mix, or straight gas" },
      { key: "make", label: "Make", type: "text" },
      { key: "model", label: "Model", type: "text" },
      { key: "manual", label: "Owner's manual (a link)", type: "text" },
    ],
    routines: [
      {
        id: "tune-up",
        title: (f, label) => `Tune up ${the(label)}`,
        needs: ["power"],
        when: f => f.power === "gas",
        on: ["03-01"],
        howto: "A new spark plug, a clean air filter, and fresh fuel. For a chainsaw, sharpen the chain too.",
      },
      {
        id: "exercise",
        title: (f, label) => `Run ${the(label)} for 20 minutes`,
        needs: ["kind", "power"],
        when: f => f.kind === "generator" && f.power === "gas",
        every: [1, "month"],
        howto: "Under some load, so it's ready when the power goes out. Change the oil yearly.",
      },
      {
        id: "store",
        title: (f, label) => (f.power === "gas" ? `Put ${the(label)} away for winter` : `Store ${the(label)}'s batteries for winter`),
        needs: ["power"],
        on: ["11-15"],
        howto: "Gas: stabilize the fuel or run it dry; old fuel gums up the carburetor. Battery: store indoors, about half charged.",
      },
    ],
    sources: "Small-engine makers' guidance.",
  },
];

export const VEHICLE_GUIDE_BY_ID = Object.fromEntries(VEHICLE_GUIDES.map(g => [g.id, g]));
