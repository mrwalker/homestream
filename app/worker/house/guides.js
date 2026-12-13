/**
 * The house guides: built-in knowledge, one guide per kind of system, that turns what
 * a family records about its house into routine maintenance (engine.js plans it).
 *
 * A guide:
 *   id, name, group      the picker shows guides by group
 *   noun                 what a routine calls the system when it has no label ("the AC")
 *   questions            the facts that matter, each optional:
 *     { key, label, type, options?, default?, hint?, private? }
 *       type: "choice" (options: [[value, label]…]), "yesno", "text", "number",
 *             "year" (2019), "date" (YYYY-MM-DD) or "day" (MM-DD, a day each year)
 *       default: the common modern case. With no answer the engine uses it and marks
 *             it assumed, so a wrong guess shows and one tap fixes it.
 *       private: never shown on a screen, a card or a printed list (gate codes, Wi-Fi).
 *   routines             what the facts turn into, each a repeating or one-off task:
 *     { id, title(f, label), needs?, when?(f), every?, on?, due?, from?, howto? }
 *       needs: question keys the routine can't be planned without. A need with no
 *             answer and no default leaves the routine "locked": the app says which
 *             answer would unlock it.
 *       when(f): with its needs known, whether the routine applies at all ("off" if not).
 *       every: [n, unit] or f => [n, unit]. Repeats n units after it's done.
 *       on: ["MM-DD", …] or f => […]. Due on those days each year, whenever it was done.
 *       due: f => "YYYY-MM-DD". Once, on that day (a replacement after so many years).
 *       from: a "date" question: when it was last done, so the first due date follows it.
 *       howto: shown with the task. Never anything private.
 *     A routine id is at most 14 characters: a task's id is made from it.
 *   where, trouble       plain notes the app shows on the system's page
 *   list                 a system can keep a list (sprinkler zones): its label
 *   sources              where the intervals come from
 *
 * A guide with no routines only keeps the record (sprinklers until the yard app).
 *
 * Guides are data in the toolkit, reviewed and tested (test/house.test.js). The
 * intervals are the usual advice for a family home; a family that wants another can
 * edit the task on /household/, and re-planning leaves an edited task alone.
 */

const YES_NO = [["yes", "Yes"], ["no", "No"]];
const yes = v => v === "yes";
const plusYears = (year, n) => (/^\d{4}$/.test(String(year ?? "")) ? `${Number(year) + n}-06-01` : null);
// "the Outback", and a name that already says "the" as it is.
const the = label => (/^the /i.test(label) ? label : `the ${label}`);

export const GUIDES = [
  {
    id: "hvac",
    noun: "AC",
    name: "Heating and cooling",
    group: "Systems",
    icon: "❄️",
    hint: "One for each air handler or furnace: downstairs, upstairs.",
    questions: [
      { key: "filterSize", label: "Filter size", type: "text", hint: "Printed on the filter's edge, like 20x25x4" },
      { key: "filterDepth", label: "Filter thickness", type: "choice", default: "4",
        options: [["1", "1 inch"], ["2", "2 inch"], ["4", "4 inch"], ["5", "5 inch"]],
        hint: "1-inch filters sit in a wall or ceiling grille; 4- and 5-inch ones in a cabinet beside the air handler" },
      { key: "filterRating", label: "Filter rating", type: "text", hint: "MERV 8, MERV 11…" },
      { key: "pets", label: "Pets in the house", type: "yesno", options: YES_NO, default: "no" },
      { key: "heat", label: "Heat", type: "choice",
        options: [["gas", "Gas or propane furnace"], ["heat-pump", "Heat pump"], ["electric", "Electric (strips or baseboard)"], ["none", "No heat"]] },
      { key: "thermostat", label: "Thermostat", type: "text", hint: "Make and model" },
      { key: "make", label: "Make", type: "text" },
      { key: "model", label: "Model", type: "text" },
      { key: "installed", label: "Year installed", type: "year" },
      { key: "serviceBy", label: "Who services it", type: "text" },
    ],
    routines: [
      {
        id: "filter",
        title: (f, label) => `Change ${the(label)} filter${f.filterSize ? ` (${f.filterSize}${f.filterRating ? ` ${f.filterRating}` : ""})` : ""}`,
        needs: ["filterDepth"],
        every: f => {
          const months = { 1: 1, 2: 3, 4: 6, 5: 9 }[f.filterDepth] ?? 3;
          // Pet hair fills a filter about twice as fast.
          return [yes(f.pets) ? Math.max(1, Math.round(months / 2)) : months, "month"];
        },
        howto: "Note the arrow on the filter's edge: it points toward the air handler, away from the return. A thick (4 or 5 inch) filter is usually in a slot or cabinet right beside the air handler, not in a wall grille.",
      },
      {
        id: "drain",
        title: (f, label) => `Flush ${the(label)} condensate drain`,
        every: [6, "month"],
        howto: "Pour a cup of white vinegar into the drain line's access port by the air handler. Check the drip pan is dry and the overflow (float) switch moves freely. Water in the pan means the line is clogging.",
      },
      {
        id: "thermostat",
        title: (f, label) => `Check ${the(label)} thermostat and sensors`,
        on: ["04-15", "10-15"],
        howto: "Look for rooms or sensors you don't recognize, a schedule that's changed, and a system running nonstop in mild weather. A sensor that reads the outdoor temperature can keep it running all day.",
      },
      {
        id: "cool-tuneup",
        title: (f, label) => `Book a spring tune-up for ${the(label)}`,
        on: ["03-15"],
        howto: "Before the first hot week. Ask them to clean the coils, check the refrigerant and clear the condensate line. Clear leaves and plants back two feet from the outdoor unit.",
      },
      {
        id: "heat-tuneup",
        title: (f, label) => `Book a fall heating tune-up for ${the(label)}`,
        needs: ["heat"],
        when: f => f.heat === "gas" || f.heat === "heat-pump",
        on: ["09-15"],
        howto: "Before the first cold night. For a gas furnace, ask them to check the burners, the flue and for carbon monoxide.",
      },
      {
        id: "replace",
        title: (f, label) => `Plan for replacing ${the(label)}`,
        needs: ["installed"],
        due: f => plusYears(f.installed, 15),
        howto: "Central air and furnaces usually last 15 to 20 years. Start getting quotes before it fails in a heat wave.",
      },
    ],
    where: "The air handler or furnace is in the attic, a closet or the garage. Its filter is in the return: a grille on a wall or ceiling (thin filters), or a slot or cabinet beside the air handler (thick ones). The condensate drain is a PVC pipe leaving the air handler, often with a capped access port.",
    trouble: "Running all day in mild weather, or water around the air handler: check the filter, the condensate drain and the thermostat's sensors. Ice on the copper lines: turn cooling off and call for service.",
    sources: "Filter makers' change intervals by thickness; ENERGY STAR's maintenance checklist (yearly tune-ups, clear condensate drain).",
  },
  {
    id: "water-heater",
    noun: "water heater",
    name: "Water heater",
    group: "Systems",
    icon: "🔥",
    questions: [
      { key: "type", label: "Type", type: "choice", options: [["tank", "Tank"], ["tankless", "Tankless"]] },
      { key: "fuel", label: "Fuel", type: "choice", options: [["gas", "Natural gas"], ["propane", "Propane"], ["electric", "Electric"], ["heat-pump", "Heat pump (hybrid)"]] },
      { key: "count", label: "How many", type: "number", default: "1" },
      { key: "softened", label: "Water is softened", type: "yesno", options: YES_NO, default: "no", hint: "Hard water scales a heater faster" },
      { key: "make", label: "Make", type: "text" },
      { key: "model", label: "Model", type: "text" },
      { key: "location", label: "Where it is", type: "text" },
      { key: "installed", label: "Year installed", type: "year" },
    ],
    routines: [
      {
        id: "descale",
        title: (f, label) => `Descale ${the(label)}`,
        needs: ["type"],
        when: f => f.type === "tankless",
        every: f => [yes(f.softened) ? 12 : 6, "month"],
        howto: "Close the service valves, connect a small pump and hoses to them, and circulate white vinegar or descaler through the heat exchanger for about an hour, then flush with water. Many makers' manuals have the steps.",
      },
      {
        id: "inlet-screen",
        title: (f, label) => `Clean ${the(label)} inlet filter screen`,
        needs: ["type"],
        when: f => f.type === "tankless",
        every: [6, "month"],
        howto: "Turn off the cold water to the heater, open a hot tap, then unscrew the small filter on the cold-water inlet and rinse it.",
      },
      {
        id: "flush",
        title: (f, label) => `Flush sediment from ${the(label)}`,
        needs: ["type"],
        when: f => f.type === "tank",
        every: [12, "month"],
        howto: "Turn the heater off (or to vacation/pilot), attach a hose to the drain valve, and drain a few gallons until the water runs clear.",
      },
      {
        id: "relief-valve",
        title: (f, label) => `Test ${the(label)} pressure relief valve`,
        needs: ["type"],
        when: f => f.type === "tank",
        every: [12, "month"],
        howto: "Lift the lever on the temperature and pressure relief valve briefly; water should rush out and stop when you let go. If it drips afterwards, it needs replacing.",
      },
      {
        id: "anode",
        title: (f, label) => `Check ${the(label)} anode rod`,
        needs: ["type"],
        when: f => f.type === "tank",
        every: f => [yes(f.softened) ? 2 : 3, "year"],
        howto: "Softened water wears the anode faster. Replace it when it's down to the core wire; a new rod adds years to the tank.",
      },
      {
        id: "replace",
        title: (f, label) => `Plan for replacing ${the(label)}`,
        needs: ["type", "installed"],
        due: f => plusYears(f.installed, f.type === "tankless" ? 20 : 10),
        howto: "Tank heaters usually last 8 to 12 years, tankless ones about 20. Replace before a tank starts leaking.",
      },
    ],
    where: "A tank heater stands in the garage, a closet or the attic, with a drain valve near the bottom and a relief valve near the top. A tankless heater hangs on a wall, with service valves under it on the hot and cold lines.",
    trouble: "An error code on a tankless heater's display: look it up in the manual before resetting. Rusty or smelly hot water, or rumbling from a tank: flush it and check the anode.",
    sources: "Water heater makers' manuals (yearly flushing, descaling every 6 to 12 months for tankless).",
  },
  {
    id: "water-treatment",
    name: "Water softener and filtration",
    group: "Systems",
    icon: "💧",
    questions: [
      { key: "softener", label: "Softener", type: "yesno", options: YES_NO, default: "yes" },
      { key: "uv", label: "UV sterilizer", type: "yesno", options: YES_NO },
      { key: "ro", label: "Reverse osmosis at a sink", type: "yesno", options: YES_NO },
      { key: "sediment", label: "Whole-house sediment filter", type: "yesno", options: YES_NO },
      { key: "salt", label: "Salt", type: "text", hint: "Pellets, crystals, potassium…" },
      { key: "serviced", label: "Serviced yearly by an installer", type: "yesno", options: YES_NO },
      { key: "serviceBy", label: "Who services it", type: "text" },
      { key: "make", label: "Make", type: "text" },
      { key: "model", label: "Model", type: "text" },
    ],
    routines: [
      {
        id: "salt",
        title: (f, label) => `Check the softener's salt`,
        needs: ["softener"],
        when: f => yes(f.softener),
        every: [1, "month"],
        howto: "Keep the brine tank at least a quarter full. Let the salt get low before topping up, rather than keeping it full, so it doesn't form a hard bridge.",
      },
      {
        id: "brine-tank",
        title: (f, label) => `Clean the softener's brine tank`,
        needs: ["softener"],
        when: f => yes(f.softener),
        every: [12, "month"],
        howto: "Let the salt run low, scoop out what's left and any sludge at the bottom, rinse the tank, and refill.",
      },
      {
        id: "uv-lamp",
        title: (f, label) => `Replace the UV lamp and clean its sleeve`,
        needs: ["uv"],
        when: f => yes(f.uv),
        every: [12, "month"],
        howto: "UV lamps stop killing germs after about a year even though they still glow. Turn the power off first, and clean the quartz sleeve while it's out.",
      },
      {
        id: "ro-filters",
        title: (f, label) => `Change the reverse osmosis prefilters`,
        needs: ["ro"],
        when: f => yes(f.ro),
        every: [12, "month"],
        howto: "The sediment and carbon prefilters under the sink. Note the cartridge numbers here for next time.",
      },
      {
        id: "ro-membrane",
        title: (f, label) => `Change the reverse osmosis membrane`,
        needs: ["ro"],
        when: f => yes(f.ro),
        every: [2, "year"],
        howto: "Sooner if the water tastes off or the tank fills slowly.",
      },
      {
        id: "sediment",
        title: (f, label) => `Change the whole-house sediment filter`,
        needs: ["sediment"],
        when: f => yes(f.sediment),
        every: [3, "month"],
        howto: "Turn the water off at the bypass, release the pressure, unscrew the housing and swap the cartridge. A housing that's brown inside means it's overdue.",
      },
      {
        id: "service",
        title: (f, label) => `Book the water treatment's yearly service${f.serviceBy ? ` (${f.serviceBy})` : ""}`,
        needs: ["serviced"],
        when: f => yes(f.serviced),
        every: [12, "month"],
      },
    ],
    where: "The softener is two tanks (the resin tank and the brine tank where salt goes), usually in the garage, near where the water comes in. A UV sterilizer is a steel tube with a power cord; reverse osmosis filters sit under the kitchen sink.",
    trouble: "Hard-water spots coming back: check the salt for a bridge (push a broom handle down through it). Air bubbles in reverse osmosis water are normal.",
    sources: "Softener and UV makers' manuals; the Water Quality Association.",
  },
  {
    id: "well",
    name: "Well and pump",
    group: "Systems",
    icon: "🪣",
    questions: [
      { key: "pressureTank", label: "Pressure tank", type: "yesno", options: YES_NO, default: "yes" },
      { key: "freezes", label: "Pipes can freeze in winter", type: "yesno", options: YES_NO, hint: "A heater, lamp or heat tape in the well house" },
      { key: "pumpInstalled", label: "Year the pump went in", type: "year" },
      { key: "depth", label: "Well depth", type: "text" },
      { key: "serviceBy", label: "Well company", type: "text" },
    ],
    routines: [
      {
        id: "water-test",
        title: () => "Test the well water",
        every: [12, "month"],
        howto: "At least bacteria (coliform), nitrates and pH, from a state-certified lab; your county extension office or health department can point you to one. Test again after a flood or if the taste, smell or color changes.",
      },
      {
        id: "wellhead",
        title: () => "Check the wellhead and cap",
        every: [12, "month"],
        howto: "The cap should be tight with its screen whole, the ground sloping away, and nothing stored near it (fuel, fertilizer, chemicals).",
      },
      {
        id: "pressure-tank",
        title: () => "Check the pressure tank's air charge",
        needs: ["pressureTank"],
        when: f => yes(f.pressureTank),
        every: [12, "month"],
        howto: "With the pump off and the water drained from the tank, a tire gauge on the tank's air valve should read about 2 psi below the pump's cut-in pressure. Rapid clicking on and off means it's waterlogged.",
      },
      {
        id: "freeze",
        title: () => "Get the well house ready for freezing weather",
        needs: ["freezes"],
        when: f => yes(f.freezes),
        on: ["11-01"],
        howto: "Check the heater or heat lamp works and its thermostat is set, the heat tape is plugged in, and the doors and insulation are whole.",
      },
      {
        id: "pump",
        title: () => "Plan for replacing the well pump",
        needs: ["pumpInstalled"],
        due: f => plusYears(f.pumpInstalled, 12),
        howto: "Submersible pumps usually last 8 to 15 years. Low pressure, sputtering taps or a pump that runs constantly are early signs.",
      },
    ],
    where: "The wellhead is the capped pipe in the yard; the pressure tank and switch are in a well house, the garage or a utility room.",
    trouble: "No water: check the breaker for the pump first. Cloudy or odd-tasting water after heavy rain: test it before drinking.",
    sources: "The EPA's private well guidance (test yearly); the National Ground Water Association.",
  },
  {
    id: "septic",
    name: "Septic system",
    group: "Systems",
    icon: "🚽",
    questions: [
      { key: "type", label: "Type", type: "choice", options: [["conventional", "Conventional (tank and drain field)"], ["aerobic", "Aerobic (spray or drip)"]] },
      { key: "lastPumped", label: "Last pumped", type: "date" },
      { key: "tankSize", label: "Tank size", type: "text" },
      { key: "serviceBy", label: "Septic company", type: "text" },
    ],
    routines: [
      {
        id: "pump",
        title: () => "Have the septic tank pumped and inspected",
        every: [3, "year"],
        from: "lastPumped",
        howto: "Most household tanks need pumping every 3 to 5 years. Ask them to check the baffles and the effluent filter while it's open.",
      },
      {
        id: "chlorine",
        title: () => "Check the septic chlorine tablets",
        needs: ["type"],
        when: f => f.type === "aerobic",
        every: [1, "month"],
        howto: "Spray systems need chlorine to disinfect the water they spray. Use septic chlorine tablets only, never pool tablets.",
      },
      {
        id: "service",
        title: (f) => `Septic service visit${f.serviceBy ? ` (${f.serviceBy})` : ""}`,
        needs: ["type"],
        when: f => f.type === "aerobic",
        every: [4, "month"],
        howto: "Aerobic systems need regular service: the air pump, the alarm and the sprinklers. Many counties require a maintenance contract.",
      },
    ],
    where: "The tank lids are in the yard, usually 10 to 20 feet from the house where the main drain leaves it. An aerobic system has an air pump and an alarm panel near the tanks.",
    trouble: "Slow drains through the whole house, sewage smell, or wet soggy ground over the drain field: call the septic company. An alarm on an aerobic system: check the air pump's breaker.",
    sources: "The EPA's SepticSmart guidance (inspect every 1 to 3 years, pump every 3 to 5).",
  },
  {
    id: "smoke-co",
    name: "Smoke and CO alarms",
    group: "Safety",
    icon: "🚨",
    questions: [
      { key: "count", label: "How many", type: "number" },
      { key: "power", label: "Power", type: "choice", default: "hardwired",
        options: [["hardwired", "Hardwired, with backup batteries"], ["battery", "Batteries you change"], ["sealed", "Sealed 10-year battery"]] },
      { key: "co", label: "Carbon monoxide alarms too", type: "yesno", options: YES_NO, hint: "Needed with gas, propane, a fireplace or an attached garage" },
      { key: "installed", label: "Year installed", type: "year", hint: "On the back of each alarm" },
    ],
    routines: [
      {
        id: "test",
        title: () => "Test the smoke and CO alarms",
        every: [1, "month"],
        howto: "Press and hold each alarm's test button until it sounds. Interconnected alarms should all sound together.",
      },
      {
        id: "batteries",
        title: () => "Change the alarms' batteries",
        needs: ["power"],
        when: f => f.power !== "sealed",
        on: ["11-01"],
        howto: "Every alarm, at once, once a year. A chirp means a battery is low now.",
      },
      {
        id: "replace-smoke",
        title: () => "Replace the smoke alarms",
        needs: ["installed"],
        due: f => plusYears(f.installed, 10),
        howto: "Smoke alarms wear out after 10 years: replace every one, even if it still tests fine. The date is printed on the back.",
      },
      {
        id: "replace-co",
        title: () => "Replace the CO alarms",
        needs: ["co", "installed"],
        when: f => yes(f.co),
        due: f => plusYears(f.installed, 7),
        howto: "Carbon monoxide sensors wear out after 5 to 10 years, depending on the make; the alarm usually chirps or shows an end-of-life warning.",
      },
    ],
    where: "One in every bedroom, outside each sleeping area, and on every level. CO alarms near bedrooms and by an attached garage.",
    trouble: "One alarm chirping: change its battery. Going off with no smoke: it may be at the end of its life.",
    sources: "NFPA 72 and the NFPA's home guidance (test monthly, replace smoke alarms at 10 years).",
  },
  {
    id: "extinguisher",
    name: "Fire extinguishers",
    group: "Safety",
    icon: "🧯",
    questions: [
      { key: "count", label: "How many", type: "number" },
      { key: "type", label: "Type", type: "choice", default: "disposable",
        options: [["disposable", "Disposable (plastic valve)"], ["rechargeable", "Rechargeable (metal valve)"]] },
      { key: "made", label: "Year made", type: "year", hint: "Stamped on the bottom or the label" },
      { key: "where", label: "Where they are", type: "text" },
    ],
    routines: [
      {
        id: "check",
        title: () => "Check the fire extinguishers",
        every: [3, "month"],
        howto: "The gauge needle in the green, the pin and seal in place, no dents or rust, and nothing in front of it. (The NFPA's rule is monthly.)",
      },
      {
        id: "replace",
        title: () => "Replace the disposable fire extinguishers",
        needs: ["type", "made"],
        when: f => f.type === "disposable",
        due: f => plusYears(f.made, 12),
        howto: "Disposable extinguishers last about 12 years. Fire departments often take old ones.",
      },
      {
        id: "service",
        title: () => "Have the fire extinguishers serviced",
        needs: ["type"],
        when: f => f.type === "rechargeable",
        every: [6, "year"],
        howto: "Rechargeable extinguishers need servicing every 6 years and a pressure test every 12, by a fire equipment company.",
      },
    ],
    where: "One in the kitchen (not right beside the stove), one in the garage, and one on each floor.",
    trouble: "A gauge out of the green: replace or recharge it now.",
    sources: "NFPA 10.",
  },
  {
    id: "fridge",
    noun: "fridge",
    name: "Refrigerator",
    group: "Appliances",
    icon: "🧊",
    questions: [
      { key: "waterFilter", label: "Water filter", type: "yesno", options: YES_NO },
      { key: "filterPart", label: "Filter part number", type: "text" },
      { key: "make", label: "Make", type: "text" },
      { key: "model", label: "Model", type: "text" },
      { key: "location", label: "Where it is", type: "text", hint: "Kitchen, garage, outdoor kitchen" },
    ],
    routines: [
      {
        id: "water-filter",
        title: (f, label) => `Change ${the(label)} water filter${f.filterPart ? ` (${f.filterPart})` : ""}`,
        needs: ["waterFilter"],
        when: f => yes(f.waterFilter),
        every: [6, "month"],
        howto: "Run a few glasses of water through after changing it to clear the air and carbon dust.",
      },
      {
        id: "coils",
        title: (f, label) => `Clean ${the(label)} condenser coils`,
        every: [12, "month"],
        howto: "Unplug it, then vacuum the coils behind the kick plate at the bottom or on the back. Dusty coils make it run longer and warmer.",
      },
    ],
    where: "The water filter is inside the fridge (top right or in the base grille) on most models.",
    trouble: "Not cooling: clean the coils and check the door seals close on a dollar bill.",
    sources: "Appliance makers' manuals.",
  },
  {
    id: "dishwasher",
    noun: "dishwasher",
    name: "Dishwasher",
    group: "Appliances",
    icon: "🍽️",
    questions: [
      { key: "make", label: "Make", type: "text" },
      { key: "model", label: "Model", type: "text" },
    ],
    routines: [
      {
        id: "filter",
        title: (f, label) => `Clean ${the(label)} filter`,
        every: [1, "month"],
        howto: "Twist out the filter under the bottom rack, rinse it under the tap and scrub with a soft brush.",
      },
      {
        id: "hoses",
        title: (f, label) => `Check under ${the(label)} for leaks`,
        every: [12, "month"],
        howto: "Look at the supply line and drain hose behind the kick plate and under the sink. A leak detector puck there is cheap insurance.",
      },
    ],
    where: "The filter is under the bottom spray arm.",
    trouble: "Dishes gritty or water left in the bottom: clean the filter and check the drain hose isn't kinked.",
    sources: "Appliance makers' manuals.",
  },
  {
    id: "range-hood",
    noun: "range hood",
    name: "Range hood",
    group: "Appliances",
    icon: "🍳",
    questions: [
      { key: "vent", label: "Vents", type: "choice", default: "ducted", options: [["ducted", "Outside (ducted)"], ["recirculating", "Back into the room (recirculating)"]] },
      { key: "make", label: "Make", type: "text" },
    ],
    routines: [
      {
        id: "grease",
        title: (f, label) => `Clean ${the(label)} grease filters`,
        every: [3, "month"],
        howto: "Most metal mesh filters can go in the dishwasher, or soak them in hot water with degreasing dish soap.",
      },
      {
        id: "charcoal",
        title: (f, label) => `Replace ${the(label)} charcoal filter`,
        needs: ["vent"],
        when: f => f.vent === "recirculating",
        every: [6, "month"],
      },
    ],
    trouble: "Grease dripping or weak suction: the filters are overdue.",
    sources: "Appliance makers' manuals.",
  },
  {
    id: "dryer",
    name: "Clothes dryer",
    group: "Appliances",
    icon: "🌀",
    questions: [
      { key: "fuel", label: "Fuel", type: "choice", options: [["electric", "Electric"], ["gas", "Gas"]] },
      { key: "run", label: "Vent run", type: "choice", default: "short",
        options: [["short", "Short and straight"], ["long", "Long, or through the roof"]] },
      { key: "make", label: "Make", type: "text" },
      { key: "model", label: "Model", type: "text" },
    ],
    routines: [
      {
        id: "vent",
        title: (f, label) => `Clean the dryer vent duct`,
        needs: ["run"],
        every: f => [f.run === "long" ? 6 : 12, "month"],
        howto: "Unplug the dryer (and turn off its gas), pull it out, and brush out the duct from both ends with a vent brush kit. Lint in the duct is a leading cause of house fires.",
      },
      {
        id: "flap",
        title: () => "Check the dryer's outside vent flap",
        every: [6, "month"],
        howto: "With the dryer running, the flap outside should open. Clear lint, nests and screens that trap lint.",
      },
    ],
    where: "The duct runs from the back of the dryer to a flap on an outside wall or the roof.",
    trouble: "Clothes take two cycles to dry, or the dryer is hot to the touch: the vent is clogged.",
    sources: "The U.S. Fire Administration and NFPA (clean the duct at least yearly).",
  },
  {
    id: "garage-door",
    name: "Garage door",
    group: "Systems",
    icon: "🚗",
    questions: [
      { key: "count", label: "How many doors", type: "number" },
      { key: "opener", label: "Opener", type: "text", hint: "Make and model" },
    ],
    routines: [
      {
        id: "reverse",
        title: () => "Test the garage door's auto-reverse",
        every: [3, "month"],
        howto: "Lay a board flat under the door and close it: it should reverse when it touches. Then wave something through the sensor beam while it closes; it should reverse too. (Makers say monthly.)",
      },
      {
        id: "lube",
        title: () => "Lubricate the garage door",
        every: [6, "month"],
        howto: "A garage door lubricant (not grease) on the rollers, hinges and springs. Leave the springs and cables themselves to a technician.",
      },
    ],
    trouble: "Door jerky or one side lower: stop using it and call a technician. Springs are under dangerous tension.",
    sources: "The Door and Access Systems Manufacturers Association.",
  },
  {
    id: "fireplace",
    name: "Fireplace and chimney",
    group: "Systems",
    icon: "🪵",
    questions: [
      { key: "type", label: "Burns", type: "choice", options: [["wood", "Wood"], ["gas", "Gas logs or insert"], ["unused", "Not used"]] },
      { key: "serviceBy", label: "Chimney sweep", type: "text" },
    ],
    routines: [
      {
        id: "inspect",
        title: f => (f.type === "wood" ? "Book the chimney sweep and inspection" : "Book the gas fireplace inspection"),
        needs: ["type"],
        when: f => f.type !== "unused",
        on: ["09-01"],
        howto: "Before the first fire of the season. A sweep checks for creosote, cracks and blockages; a gas fireplace's vent and pilot get checked too.",
      },
    ],
    trouble: "Smoke coming into the room, or a strong smell when it's not in use: have it inspected before using it again.",
    sources: "NFPA 211 (inspect chimneys every year).",
  },
  {
    id: "gutters",
    name: "Gutters",
    group: "Outside",
    icon: "🍂",
    questions: [
      { key: "guards", label: "Gutter guards", type: "yesno", options: YES_NO, default: "no" },
      { key: "serviceBy", label: "Who cleans them", type: "text" },
    ],
    routines: [
      {
        id: "clean",
        title: () => "Clean the gutters",
        needs: ["guards"],
        when: f => !yes(f.guards),
        on: ["04-15", "11-30"],
        howto: "After the leaves are down in the fall, and again in spring. Flush each downspout with a hose to check it runs free.",
      },
      {
        id: "check-guards",
        title: () => "Check the gutter guards",
        needs: ["guards"],
        when: f => yes(f.guards),
        on: ["11-30"],
        howto: "Clear what's piled on top, and check a downspout runs free.",
      },
    ],
    trouble: "Water spilling over the edge in rain, or pooling by the foundation: a clog or a downspout that's come loose.",
    sources: "The usual twice-yearly advice; more often under pines.",
  },
  {
    id: "paperwork",
    name: "Paperwork and dates",
    group: "Paperwork",
    icon: "📄",
    hint: "One per house: the dates that come round each year.",
    questions: [
      { key: "insuranceRenews", label: "Home insurance renews", type: "day" },
      { key: "insurer", label: "Insurer", type: "text" },
      { key: "taxDue", label: "Property tax due", type: "day" },
      { key: "hoaDue", label: "HOA dues due", type: "day" },
      { key: "exemption", label: "Homestead or tax exemption to renew", type: "yesno", options: YES_NO },
      { key: "warrantyEnds", label: "Home warranty ends", type: "date" },
    ],
    routines: [
      {
        id: "insurance",
        title: f => `Review the home insurance before it renews${f.insurer ? ` (${f.insurer})` : ""}`,
        needs: ["insuranceRenews"],
        on: f => [monthDayBefore(f.insuranceRenews, 30)],
        howto: "Check the coverage still matches the house (additions, a new roof) and compare a quote or two.",
      },
      {
        id: "tax",
        title: () => "Pay the property tax",
        needs: ["taxDue"],
        on: f => [monthDayBefore(f.taxDue, 14)],
      },
      {
        id: "hoa",
        title: () => "Pay the HOA dues",
        needs: ["hoaDue"],
        on: f => [monthDayBefore(f.hoaDue, 14)],
      },
      {
        id: "exemption",
        title: () => "Check the homestead exemption is current",
        needs: ["exemption"],
        when: f => yes(f.exemption),
        on: ["01-15"],
        howto: "Many counties need it filed by spring; some need it renewed after a move or a change of name.",
      },
      {
        id: "warranty",
        title: () => "Home warranty ends: claim anything outstanding",
        needs: ["warrantyEnds"],
        due: f => (f.warrantyEnds ? addDaysTo(f.warrantyEnds, -30) : null),
      },
    ],
    sources: "Your policy, county and HOA.",
  },
  {
    id: "sprinklers",
    name: "Sprinklers",
    group: "Outside",
    icon: "🌱",
    hint: "Recorded here; looked after in the yard app, later.",
    list: "Zones",
    questions: [
      { key: "controller", label: "Controller", type: "text" },
      { key: "heads", label: "Heads", type: "text", hint: "Rotors, sprays, drip" },
      { key: "backflowTest", label: "Backflow test required", type: "yesno", options: YES_NO },
    ],
    routines: [
      {
        id: "backflow",
        title: () => "Book the sprinklers' backflow test",
        needs: ["backflowTest"],
        when: f => yes(f.backflowTest),
        every: [12, "month"],
        howto: "Many cities require a certified tester once a year and the report filed with the water utility.",
      },
    ],
    where: "The controller is usually in the garage; the backflow preventer on the supply line outside.",
  },
  {
    id: "other",
    name: "Something else",
    group: "Other",
    icon: "📦",
    hint: "Anything to keep a record of: a grill, an outdoor fridge, the lights.",
    questions: [
      { key: "make", label: "Make", type: "text" },
      { key: "model", label: "Model", type: "text" },
      { key: "location", label: "Where it is", type: "text" },
    ],
    routines: [],
  },
];

/** "MM-DD", `days` before another "MM-DD" (in a common year). */
function monthDayBefore(md, days) {
  if (!/^\d{2}-\d{2}$/.test(String(md ?? ""))) return null;
  return addDaysTo(`2027-${md}`, -days).slice(5);
}

function addDaysTo(date, n) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export const GUIDE_BY_ID = Object.fromEntries(GUIDES.map(g => [g.id, g]));
