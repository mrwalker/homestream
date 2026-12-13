/*
 * The house app and the vehicles app (docs/houses.md, docs/vehicles.md): one script, two
 * pages. /vehicles/ says <body data-area="vehicles">. One page, routed by the hash:
 *   House                                     Vehicles
 *   #                  the houses              #                  the vehicles
 *   #place/<id>        a house                 #vehicle/<id>      a vehicle: its mileage, upkeep,
 *   #system/<id>       a system                                   facts and projects
 *   #add/<placeId>     pick a guide            #add-vehicle       pick what kind
 * Everything comes from GET /api/household/house, and every change answers with it
 * again (app/worker/house/house.js). Plain JS for old WebViews: no modules, no build.
 */
(function () {
  "use strict";

  var API = "/api/household";
  var VEH = document.body.getAttribute("data-area") === "vehicles";
  var AREA = VEH ? "vehicles" : "house";
  var CACHE_KEY = VEH ? "vehicles-app:last" : "house-app:last";
  var state = null;
  var $main = document.getElementById("main");
  var $sheet = document.getElementById("sheet");
  var $back = document.getElementById("sheet-back");
  var $toast = document.getElementById("toast");
  var shown = {};          // private values someone tapped to see, by key
  var sheetSave = null;    // what the open sheet's Save does
  var toastTimer = null;

  var esc = function (s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };
  var rand = function (prefix, n) {
    var s = "";
    while (s.length < n) s += Math.random().toString(36).slice(2);
    return prefix + s.slice(0, n);
  };
  var find = function (list, id) { for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i]; return null; };
  var can = function () { return !!(state && state.can && state.can.manage); };

  // ─── The hub ──────────────────────────────────────────────────────────────────

  function api(path, body) {
    var opts = { credentials: "same-origin" };
    if (body) { opts.method = "POST"; opts.headers = { "Content-Type": "application/json" }; opts.body = JSON.stringify(body); }
    return fetch(API + path, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) { var e = new Error(d.error || ("The hub answered " + r.status)); e.demo = d.demo; throw e; }
        return d;
      });
    });
  }

  /** A change: send it, take the fresh records, redraw. */
  function change(path, body, after) {
    return api(path, body).then(function (d) {
      if (d.places && d.guides) { setState(d); render(); } else return load().then(function () { if (after) after(d); return d; });
      if (after) after(d);
      return d;
    }).catch(function (e) { toast(e.message); throw e; });
  }

  function setState(d) {
    state = d;
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(d)); } catch (e) { /* full or private */ }
  }

  function load() {
    return api("/house").then(function (d) { setState(d); render(); }).catch(function (e) {
      if (!state) $main.innerHTML = '<div class="error">' + esc(e.message) + "</div>";
      else toast(e.message);
    });
  }

  // ─── Dates and words ──────────────────────────────────────────────────────────

  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function daysFrom(a, b) { return Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / 86400000); }
  function shortDate(d) { return MONTHS[Number(d.slice(5, 7)) - 1] + " " + Number(d.slice(8, 10)) + (d.slice(0, 4) !== state.today.slice(0, 4) ? ", " + d.slice(0, 4) : ""); }
  function dueLabel(d) {
    if (!d) return "";
    var n = daysFrom(state.today, d);
    if (n < -1) return -n + " days overdue";
    if (n === -1) return "yesterday";
    if (n === 0) return "today";
    if (n === 1) return "tomorrow";
    if (n < 7) return "in " + n + " days";
    return shortDate(d);
  }
  function dueClass(d) {
    if (!d) return "";
    var n = daysFrom(state.today, d);
    return n < 0 ? "overdue" : n <= 7 ? "soon" : "";
  }
  function everyLabel(t) {
    if (!t.repeatEvery) return "";
    return "every " + (t.repeatEvery === 1 ? t.repeatUnit : t.repeatEvery + " " + t.repeatUnit + "s");
  }
  /** A guide's task's schedule as its guide says it: "every 7,500 miles or a year". */
  function scheduleOf(t) {
    var o = t.ruleId ? ownerOf(t) : null;
    var r = o && o.review ? find(o.review.routines, t.ruleId) : null;
    return r && r.schedule && /miles/.test(r.schedule) ? r.schedule : "";
  }
  function plural(n, word) { return n + " " + word + (n === 1 ? "" : "s"); }

  // ─── Lookups ──────────────────────────────────────────────────────────────────

  var guideOf = function (id) { return find(state.guides, id); };
  // This app's guides: the house's, or the vehicles'. (A snapshot from before v2.35 has no areas: all the house's.)
  var myGuides = function () { return state.guides.filter(function (g) { return (g.area || "house") === AREA; }); };
  var systemName = function (s) { var g = guideOf(s.guide); return s.label || (g ? g.name : s.guide); };
  var vehicles = function () { return (state.vehicles || []).filter(function (v) { return !v.archived; }); };
  // What a guide's task belongs to: a house's system or a vehicle.
  var ownerOf = function (t) { return t.systemId ? find(state.systems, t.systemId) || find(state.vehicles || [], t.systemId) : null; };
  var mine = function (t) { return (t.area || "house") === AREA; };
  var openTasks = function (placeId) {
    return state.tasks.filter(function (t) { return !t.archived && mine(t) && (!placeId || t.placeId === placeId); });
  };
  var miles = function (n) { return Number(n).toLocaleString("en-US"); };
  var dated = function (list) {
    return list.filter(function (t) { return t.dueDate; }).sort(function (a, b) { return a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0; });
  };
  var memberName = function (id) { var m = find(state.members, id); return m ? m.name : id; };

  // ─── Pages ────────────────────────────────────────────────────────────────────

  function render() {
    if (!state) return;
    var who = document.getElementById("who");
    who.textContent = state.viewer ? state.viewer.name || state.viewer.id : "";
    if (!state.enabled) {
      $main.innerHTML = "<h1>" + (VEH ? "Vehicles" : "House") + '</h1><p class="muted">Household records aren\'t set up on this hub yet (it needs its HUB_DB database). See docs/getting-started.md.</p>';
      return;
    }
    var h = (location.hash || "").replace(/^#/, "").split("/");
    var page = h[0], id = decodeURIComponent(h[1] || "");
    if (VEH) {
      if (page === "vehicle" && find(state.vehicles || [], id)) return renderVehicle(find(state.vehicles, id));
      if (page === "add-vehicle") return renderAddVehicle();
      return renderGarage();
    }
    if (page === "place" && find(state.places, id)) return renderPlace(find(state.places, id));
    if (page === "system" && find(state.systems, id)) return renderSystem(find(state.systems, id));
    if (page === "add" && find(state.places, id)) return renderAdd(find(state.places, id));
    renderHome();
  }

  function taskRow(t, opts) {
    opts = opts || {};
    var sys = ownerOf(t);
    var place = opts.showPlace && t.placeId ? find(state.places, t.placeId) : null;
    var sub = [];
    if (place) sub.push(place.name);
    if (opts.showSystem && sys && !t.ruleId) sub.push(systemName(sys));
    if (opts.showOwner && sys) sub.push(systemName(sys));
    if (t.blocked) { var b = find(state.tasks, t.blockedBy); sub.push("waiting on " + (b ? b.title : "another task")); }
    else if (t.repeatEvery) sub.push(scheduleOf(t) || everyLabel(t));
    if (t.assignee) sub.push(memberName(t.assignee));
    var cls = t.blocked ? "waiting" : dueClass(t.dueDate);
    return '<div class="row ' + cls + '" data-act="task" data-id="' + esc(t.id) + '">' +
      '<div class="main"><b>' + esc(t.title) + "</b>" + (sub.length ? "<span>" + esc(sub.join(" · ")) + "</span>" : "") + "</div>" +
      '<div class="side">' + esc(dueLabel(t.dueDate)) + "</div>" +
      (can() && !t.blocked ? (t.ruleId === "mileage" ? '<button class="done" data-act="note-miles" data-id="' + esc(t.systemId) + '">Enter</button>'
        : '<button class="done" data-act="done" data-id="' + esc(t.id) + '">Done</button>') : "") + "</div>";
  }

  function placeLine(p) {
    if (!p.kept && !p.locked) return p.suggest.length ? "Add its systems to keep their upkeep" : "";
    var s = "<b>" + plural(p.kept, "routine") + " kept</b>";
    if (p.locked) s += " · " + p.locked + " more if you answer " + plural(p.questions, "question");
    return s;
  }

  function renderHome() {
    var places = state.places.filter(function (p) { return !p.archived; });
    var html = "<h1>House</h1>";
    var cross = '<p class="small muted" style="margin-top:28px"><a href="/vehicles/">Vehicles and equipment →</a></p>';
    if (!places.length) {
      html += '<p class="muted">Start with a house: its name, and where it is.</p>' +
        (can() ? '<button class="btn go" data-act="edit-place">Add a house</button>' : "") + cross;
      $main.innerHTML = html;
      return;
    }
    var soon = dated(openTasks()).filter(function (t) { return !t.blocked && daysFrom(state.today, t.dueDate) <= 14; }).slice(0, 8);
    html += "<h2>Coming up</h2>" + (soon.length ? soon.map(function (t) { return taskRow(t, { showPlace: places.length > 1 }); }).join("") : '<p class="empty">Nothing in the next two weeks.</p>');
    html += "<h2>Houses" + (can() ? '<button class="btn small" data-act="edit-place">Add</button>' : "") + "</h2>";
    html += places.map(function (p) {
      var next = dated(openTasks(p.id)).filter(function (t) { return !t.blocked; })[0];
      return '<a class="card place" href="#place/' + encodeURIComponent(p.id) + '"><div class="title">' + esc(p.name) + "</div>" +
        (p.address ? '<div class="line">' + esc(p.address) + "</div>" : "") +
        '<div class="line">' + placeLine(p) + "</div>" +
        (next ? '<div class="line">Next: ' + esc(next.title) + " · " + esc(dueLabel(next.dueDate)) + "</div>" : "") + "</a>";
    }).join("");
    $main.innerHTML = html + cross;
  }

  var RECORD = [
    { kind: "part", label: "Parts to buy again", add: "Add a part", name: "What it is", value: "How many, or the model", url: true },
    { kind: "measurement", label: "Measurements", add: "Add a measurement", name: "What", value: "Size" },
    { kind: "room", label: "Rooms", add: "Add a room", name: "Room", value: "Who's in it, or what it's for" },
    { kind: "person", label: "People", add: "Add a person", name: "Name", value: "Phone, or what they do here" },
    { kind: "note", label: "Notes", add: "Add a note", name: "About", value: "The note" },
  ];

  function renderPlace(p) {
    var systems = state.systems.filter(function (s) { return s.placeId === p.id && !s.archived; });
    var tasks = openTasks(p.id);
    var upkeep = dated(tasks.filter(function (t) { return t.ruleId || t.kind === "maintenance" || t.kind === "service"; }))
      .filter(function (t) { return daysFrom(state.today, t.dueDate) <= 60; });
    var projects = tasks.filter(function (t) { return t.kind === "project" || t.kind === "fix"; });
    var finished = state.tasks.filter(function (t) { return t.archived && mine(t) && t.placeId === p.id && (t.kind === "project" || t.kind === "fix") && t.lastDone; });

    var html = '<a class="back" href="#">← Houses</a><h1>' + esc(p.name) + "</h1>" +
      (p.address ? '<div class="muted">' + esc(p.address) + "</div>" : "");
    html += '<div class="unlock">' + (placeLine(p) || "Nothing kept yet.") +
      (p.suggest.length && can() ? '<div class="small muted" style="margin-top:8px">Not added yet:</div><div class="chips">' +
        p.suggest.map(function (s) { return '<button class="chip" data-act="quick-add" data-place="' + esc(p.id) + '" data-guide="' + esc(s.guide) + '">＋ ' + esc(s.name) + " <small>" + plural(s.routines, "routine") + "</small></button>"; }).join("") + "</div>" : "") +
      "</div>";

    html += "<h2>Coming up</h2>" + (upkeep.length ? upkeep.map(function (t) { return taskRow(t, { showSystem: true }); }).join("") : '<p class="empty">Nothing due in the next two months.</p>');

    html += "<h2>Systems" + (can() ? '<a class="btn small" href="#add/' + encodeURIComponent(p.id) + '">Add</a>' : "") + "</h2>";
    html += systems.length ? systems.map(function (s) {
      var g = guideOf(s.guide), r = s.review;
      var line = !r ? "" : g && !g.routines ? "kept as a record" :
        plural(r.kept, "routine") + " kept" + (r.locked ? " · " + r.locked + " more with " + r.unlocks.map(function (u) { return u.label.toLowerCase(); }).slice(0, 2).join(" and ") : "");
      var next = dated(tasks.filter(function (t) { return t.systemId === s.id; }))[0];
      return '<a class="row" href="#system/' + encodeURIComponent(s.id) + '"><div class="icon">' + esc(g ? g.icon : "") + '</div><div class="main"><b>' + esc(systemName(s)) + "</b><span>" + esc(line) + "</span></div>" +
        '<div class="side">' + esc(next ? dueLabel(next.dueDate) : "") + "</div></a>";
    }).join("") : '<p class="empty">No systems yet. Add the heating and cooling, the water heater, the smoke alarms…</p>';

    html += "<h2>Projects" + (can() ? '<button class="btn small" data-act="edit-project" data-place="' + esc(p.id) + '">Add</button>' : "") + "</h2>";
    html += projects.length ? projects.map(function (t) { return taskRow(t, { showSystem: true }); }).join("") : '<p class="empty">One-off jobs: paint the deck, fix the gate.</p>';
    if (finished.length) {
      html += '<div class="small muted" style="margin:10px 0 6px">Finished lately</div>' + finished.map(function (t) {
        return '<div class="row off"><div class="main"><b>' + esc(t.title) + "</b><span>done " + esc(shortDate(t.lastDone)) + "</span></div>" +
          (can() ? '<button class="btn small" data-act="again" data-id="' + esc(t.id) + '">Again?</button>' : "") + "</div>";
      }).join("");
    }

    RECORD.forEach(function (k) {
      var items = state.items.filter(function (i) { return i.placeId === p.id && i.kind === k.kind && !i.archived; });
      if (!items.length && !can()) return;
      html += "<h2>" + esc(k.label) + (can() ? '<button class="btn small" data-act="edit-item" data-place="' + esc(p.id) + '" data-kind="' + k.kind + '">Add</button>' : "") + "</h2>";
      html += items.length ? items.map(itemRow).join("") : "";
    });

    html += historySection(p.id, null);
    if (can()) html += '<p style="margin-top:28px"><button class="btn" data-act="edit-place" data-id="' + esc(p.id) + '">Edit house</button></p>';
    $main.innerHTML = html;
  }

  function itemRow(i) {
    var value = i.private ? privateValue("item:" + i.id, i.value) : esc(i.value || "");
    return '<div class="row" data-act="edit-item" data-id="' + esc(i.id) + '"><div class="main"><b>' + esc(i.name) + "</b>" +
      (i.value || i.private ? "<span>" + value + "</span>" : "") +
      (i.notes ? "<span>" + esc(i.notes) + "</span>" : "") + "</div>" +
      (i.url ? '<a class="side" href="' + esc(i.url) + '" target="_blank" rel="noopener" data-stop="1">Link</a>' : "") + "</div>";
  }

  function privateValue(key, value) {
    if (value == null) return '<span class="private">••••••</span>';
    return shown[key] ? esc(value) + '<button class="reveal" data-act="hide" data-key="' + esc(key) + '">Hide</button>'
      : '<span class="private">••••••</span><button class="reveal" data-act="show" data-key="' + esc(key) + '">Show</button>';
  }

  function historySection(placeId, systemId) {
    var list = state.history.filter(function (e) { return e.placeId === placeId && !e.archived && (!systemId || e.systemId === systemId); });
    if (!list.length && !can()) return "";
    return "<h2>What went wrong" + (can() ? '<button class="btn small" data-act="edit-history" data-place="' + esc(placeId) + '" data-system="' + esc(systemId || "") + '">Add</button>' : "") + "</h2>" +
      (list.length ? list.map(function (e) {
        var sys = !systemId && e.systemId ? find(state.systems, e.systemId) : null;
        return '<div class="note-box" data-act="edit-history" data-id="' + esc(e.id) + '"><b>' + esc(e.title) + (e.solved ? " ✓" : "") + "</b>" +
          esc([e.happened, sys ? systemName(sys) : null].filter(Boolean).join(" · ")) +
          (e.fix ? "\n" + esc(e.fix) : "") + "</div>";
      }).join("") : '<p class="empty">Something that broke, and how it was fixed, so the next person knows.</p>');
  }

  // ─── A system ─────────────────────────────────────────────────────────────────

  var draft = null;   // the system being edited: { facts, extra, label, notes }

  function renderSystem(s) {
    var g = guideOf(s.guide);
    var p = find(state.places, s.placeId);
    draft = { id: s.id, placeId: s.placeId, guide: s.guide, label: s.label || "", facts: JSON.parse(JSON.stringify(s.facts || {})), extra: JSON.parse(JSON.stringify(s.extra || [])), jobs: JSON.parse(JSON.stringify(s.jobs || {})), notes: s.notes || "" };
    var html = '<a class="back" href="#place/' + encodeURIComponent(s.placeId) + '">← ' + esc(p ? p.name : "House") + "</a>" +
      '<h1><span class="icon">' + esc(g.icon || "") + "</span>" + esc(systemName(s)) + "</h1>" +
      (s.label ? '<div class="muted">' + esc(g.name) + "</div>" : "") +
      '<div id="sys-unlock"></div>';

    html += "<h2>Upkeep</h2><div id=\"sys-routines\"></div>";

    html += "<h2>What it is</h2>";
    html += field("label", "Name it", '<input name="label" data-sys="label" value="' + esc(draft.label) + '" placeholder="Optional" maxlength="40"' + (can() ? "" : " disabled") + ">",
      g.hint || "To tell two apart: downstairs AC, garage fridge");
    html += g.questions.map(function (q) { return questionField(q, s); }).join("");

    if (g.list) {
      var entries = state.items.filter(function (i) { return i.systemId === s.id && i.kind === "entry" && !i.archived; });
      html += "<h2>" + esc(g.list) + (can() ? '<button class="btn small" data-act="edit-item" data-place="' + esc(s.placeId) + '" data-kind="entry" data-system="' + esc(s.id) + '">Add</button>' : "") + "</h2>";
      html += entries.length ? entries.map(itemRow).join("") : '<p class="empty">None yet.</p>';
    }

    html += "<h2>More about it" + (can() ? '<button class="btn small" data-act="add-extra">Add</button>' : "") + "</h2><div id=\"sys-extra\"></div>";
    html += field("notes", "Notes", '<textarea name="notes" data-sys="notes" maxlength="2000"' + (can() ? "" : " disabled") + ">" + esc(draft.notes) + "</textarea>");

    if (g.where) html += '<h2>Where to find it</h2><div class="note-box">' + esc(g.where) + "</div>";
    if (g.trouble) html += '<h2>When something\'s wrong</h2><div class="note-box">' + esc(g.trouble) + "</div>";
    html += historySection(s.placeId, s.id);
    if (g.sources) html += '<p class="small muted" style="margin-top:24px">Intervals: ' + esc(g.sources) + "</p>";
    if (can()) html += '<p style="margin-top:20px"><button class="btn danger" data-act="archive-system" data-id="' + esc(s.id) + '">Remove this system</button></p>';
    $main.innerHTML = html;
    drawSystemParts(s);
  }

  function field(name, label, input, hint, assumed) {
    return '<div class="field" data-field="' + esc(name) + '"><label>' + esc(label) + (assumed ? "<em>assumed</em>" : "") + "</label>" + input +
      (hint ? '<div class="hint">' + esc(hint) + "</div>" : "") + "</div>";
  }

  function questionField(q, s) {
    var v = draft.facts[q.key];
    var answered = v != null && v !== "";
    var assumed = !answered && q.default != null;
    var off = can() ? "" : " disabled";
    if (q.type === "choice" || q.type === "yesno") {
      var chips = q.options.map(function (o) {
        var on = answered ? v === o[0] : assumed && q.default === o[0];
        return '<button class="chip' + (on ? (assumed ? " assumed" : " on") : "") + '" data-act="choose" data-key="' + esc(q.key) + '" data-value="' + esc(o[0]) + '"' + off + ">" + esc(o[1]) + "</button>";
      }).join("");
      return field(q.key, q.label, '<div class="chips">' + chips + "</div>", q.hint, assumed);
    }
    var type = q.type === "date" ? "date" : "text";
    var mode = q.type === "number" || q.type === "year" ? ' inputmode="numeric"' : "";
    var ph = assumed ? String(q.default) : q.type === "day" ? "MM-DD" : q.type === "year" ? "Year" : "";
    if (q.private && answered && !shown["fact:" + s.id + ":" + q.key]) {
      return field(q.key, q.label, privateValue("fact:" + s.id + ":" + q.key, v), q.hint);
    }
    return field(q.key, q.label, '<input name="' + esc(q.key) + '" type="' + type + '"' + mode + ' data-fact="' + esc(q.key) + '" value="' + esc(answered ? v : "") + '" placeholder="' + esc(ph) + '"' +
      (assumed ? ' class="assumed"' : "") + off + ">", q.hint, assumed);
  }

  /** The parts of a system's page that change when it's saved, without touching the form. */
  function drawSystemParts(s) {
    var g = guideOf(s.guide), r = s.review;
    var u = document.getElementById("sys-unlock");
    if (u && r) {
      var html = "";
      if (!g.routines) html = "Kept as a record. Its upkeep comes later.";
      else {
        html = "<b>" + plural(r.kept, "routine") + " kept.</b>";
        if (r.unlocks.length) html += " " + r.unlocks.map(function (x) { return "Answer <b>" + esc(x.label.toLowerCase()) + "</b> to unlock " + (x.count === r.locked && r.unlocks.length === 1 ? "" : "up to ") + x.count; }).join("; ") + ".";
        if (r.assumed.length) {
          html += '<div class="small muted" style="margin-top:6px">Assumed: ' + r.assumed.map(function (k) {
            var q = g.questions.filter(function (x) { return x.key === k; })[0];
            var o = q && q.options ? q.options.filter(function (x) { return x[0] === q.default; })[0] : null;
            return esc(q.label.toLowerCase()) + " (" + esc(o ? o[1] : q.default) + ")";
          }).join(", ") + ". Fix any that are wrong below.</div>";
        }
      }
      u.className = "unlock";
      u.innerHTML = html;
    }
    var list = document.getElementById("sys-routines");
    if (list && r) {
      var tasks = state.tasks.filter(function (t) { return t.systemId === s.id && t.ruleId; });
      var kept = r.routines.filter(function (x) { return x.state === "kept"; });
      var locked = r.routines.filter(function (x) { return x.state === "locked"; });
      var off = r.routines.filter(function (x) { return x.state === "off"; });
      var html2 = "";
      kept.forEach(function (x) {
        var mine = dated(tasks.filter(function (t) { return t.ruleId === x.id && !t.archived; }));
        if (mine.length) html2 += mine.map(function (t) { return taskRow(t); }).join("");
        else html2 += '<div class="row off"><div class="main"><b>' + esc(x.title) + "</b><span>" + esc(x.schedule) + " · archived on /household/</span></div></div>";
      });
      // Projects for this system. (A vehicle's are under Projects.)
      if (!draft || !draft.vehicle) state.tasks.filter(function (t) { return t.systemId === s.id && !t.ruleId && !t.archived; }).forEach(function (t) { html2 += taskRow(t); });
      locked.forEach(function (x) {
        var g2 = guideOf(s.guide);
        var needs = x.missing.map(function (k) { var q = g2.questions.filter(function (y) { return y.key === k; })[0]; return q ? q.label.toLowerCase() : k; });
        html2 += '<div class="row locked"><div class="icon">🔒</div><div class="main"><b>' + esc(x.title) + "</b><span>needs its " + esc(needs.join(" and ")) + "</span></div></div>";
      });
      if (!html2) html2 = g.routines ? '<p class="empty">Nothing to keep yet.</p>' : '<p class="empty">Nothing to keep: this one is a record.</p>';
      if (off.length) html2 += '<p class="small muted">Doesn\'t apply here: ' + esc(off.map(function (x) { return x.title.toLowerCase(); }).join("; ")) + ".</p>";
      list.innerHTML = html2;
    }
    var ex = document.getElementById("sys-extra");
    if (ex) {
      ex.innerHTML = draft.extra.length ? draft.extra.map(function (x, i) {
        var v = x.private ? privateValue("extra:" + s.id + ":" + i, x.value) : esc(x.value || "");
        return '<div class="row" data-act="edit-extra" data-index="' + i + '"><div class="main"><b>' + esc(x.name) + "</b><span>" + v + (x.private ? " · private" : "") + "</span></div></div>";
      }).join("") : '<p class="empty">' + (draft.vehicle ? "Anything else: the key fob battery, a Wi-Fi password (mark it private), where the spare key is." : "Anything else: a serial number, the gate code (mark it private), where the shutoff is.") + "</p>";
    }
    var odo = document.getElementById("veh-odo");
    if (odo && s.odometer) odo.innerHTML = odometerLine(s, true);
  }

  var saveTimer = null;
  /** Saves the system being edited; its upkeep re-plans on the hub. */
  function saveSystem(now) {
    clearTimeout(saveTimer);
    var go = function () {
      if (draft.vehicle && !draft.label.trim()) return toast("It needs a name");
      var body = { id: draft.id, guide: draft.guide, label: draft.label, facts: draft.facts, extra: draft.extra, jobs: draft.jobs, notes: draft.notes };
      if (!draft.vehicle) body.placeId = draft.placeId;
      api(draft.vehicle ? "/house/vehicles" : "/house/systems", body).then(function (d) {
        setState(d);
        var s = draft.vehicle ? find(state.vehicles || [], draft.id) : find(state.systems, draft.id);
        if (s && location.hash === "#" + (draft.vehicle ? "vehicle/" : "system/") + encodeURIComponent(s.id)) drawSystemParts(s);
      }).catch(function (e) { toast(e.message); });
    };
    if (now) go(); else saveTimer = setTimeout(go, 400);
  }

  // ─── Adding a system ──────────────────────────────────────────────────────────

  function renderAdd(p) {
    var groups = [];
    myGuides().forEach(function (g) { if (groups.indexOf(g.group) < 0) groups.push(g.group); });
    var have = state.systems.filter(function (s) { return s.placeId === p.id && !s.archived; }).map(function (s) { return s.guide; });
    var html = '<a class="back" href="#place/' + encodeURIComponent(p.id) + '">← ' + esc(p.name) + "</a><h1>Add a system</h1>" +
      '<p class="muted">Pick what it is. It starts with the usual answers assumed, and you can fix any that are wrong.</p><div class="groups">';
    groups.forEach(function (gr) {
      html += "<h3>" + esc(gr) + "</h3>";
      myGuides().filter(function (g) { return g.group === gr; }).forEach(function (g) {
        html += '<button class="pick" data-act="quick-add" data-place="' + esc(p.id) + '" data-guide="' + esc(g.id) + '"><span class="icon">' + esc(g.icon || "") + "</span><div><b>" + esc(g.name) + "</b>" +
          "<span>" + esc(g.routines ? plural(g.routines, "routine") : "a record") + (have.indexOf(g.id) >= 0 ? " · already added" : "") + (g.hint ? " · " + g.hint : "") + "</span></div></button>";
      });
    });
    $main.innerHTML = html + "</div>";
  }

  function quickAdd(placeId, guide) {
    var id = rand("sys-", 10);
    change("/house/systems", { id: id, placeId: placeId, guide: guide, facts: {} }, function () { location.hash = "#system/" + id; }).catch(function () {});
  }

  // ─── Vehicles ─────────────────────────────────────────────────────────────────

  /** "84,210 miles on Jun 1 · about 85,400 now", or what to do with no reading yet. */
  function odometerLine(v, long) {
    var o = v.odometer || {};
    if (o.miles == null) return long ? "<b>No mileage yet.</b> Enter what the odometer says to time the oil changes and tire rotations." : "No mileage yet";
    var s = (long ? "<b>" : "") + miles(o.miles) + " miles" + (long ? "</b>" : "") + " on " + shortDate(o.on);
    if (o.now && o.on < state.today && o.now - o.miles >= 100) s += " · about " + miles(o.now) + " now";
    return s;
  }

  function renderGarage() {
    var list = vehicles();
    var html = "<h1>Vehicles</h1>";
    var cross = '<p class="small muted" style="margin-top:28px"><a href="/house/">← The houses</a></p>';
    if (!list.length) {
      $main.innerHTML = html + '<p class="muted">The cars, a truck, the mower, the leaf blower: add one, answer what you know, and it keeps the oil changes, tire rotations and registrations.</p>' +
        (can() ? '<a class="btn go" href="#add-vehicle">Add a vehicle</a>' : "") + cross;
      return;
    }
    var soon = dated(openTasks()).filter(function (t) { return !t.blocked && daysFrom(state.today, t.dueDate) <= 30; }).slice(0, 10);
    html += "<h2>Coming up</h2>" + (soon.length ? soon.map(function (t) { return taskRow(t, { showOwner: list.length > 1 && !t.ruleId }); }).join("") : '<p class="empty">Nothing in the next month.</p>');
    html += "<h2>Vehicles" + (can() ? '<a class="btn small" href="#add-vehicle">Add</a>' : "") + "</h2>";
    html += list.map(function (v) {
      var g = guideOf(v.guide), r = v.review;
      var next = dated(openTasks().filter(function (t) { return t.systemId === v.id && !t.blocked && t.ruleId !== "mileage"; }))[0];
      var line = r ? "<b>" + plural(r.kept, "routine") + " kept</b>" + (r.locked ? " · " + r.locked + " more with its " + esc(r.unlocks.map(function (u) { return u.label.toLowerCase(); }).slice(0, 2).join(" and ")) : "") : "";
      return '<a class="card place" href="#vehicle/' + encodeURIComponent(v.id) + '"><div class="title">' + esc((g && g.icon ? g.icon + " " : "") + v.label) + "</div>" +
        (g && g.questions.some(function (q) { return q.type === "miles"; }) ? '<div class="line">' + esc(odometerLine(v)) + "</div>" : "") +
        '<div class="line">' + line + "</div>" +
        (next ? '<div class="line">Next: ' + esc(next.title) + " · " + esc(dueLabel(next.dueDate)) + "</div>" : "") + "</a>";
    }).join("");
    $main.innerHTML = html + cross;
  }

  function renderVehicle(v) {
    var g = guideOf(v.guide);
    draft = { vehicle: true, id: v.id, guide: v.guide, label: v.label || "", facts: JSON.parse(JSON.stringify(v.facts || {})), extra: JSON.parse(JSON.stringify(v.extra || [])), jobs: JSON.parse(JSON.stringify(v.jobs || {})), notes: v.notes || "" };
    var hasMiles = g.questions.some(function (q) { return q.type === "miles"; });
    var html = '<a class="back" href="#">← Vehicles</a><h1><span class="icon">' + esc(g.icon || "") + "</span>" + esc(v.label) + "</h1>" +
      '<div class="muted">' + esc([v.facts.year, v.facts.make, v.facts.model].filter(Boolean).join(" ") || g.name) + "</div>";
    if (hasMiles) html += '<div class="unlock odo"><div id="veh-odo">' + odometerLine(v, true) + "</div>" +
      (can() ? '<button class="btn small go" data-act="note-miles" data-id="' + esc(v.id) + '">Enter the mileage</button>' : "") + "</div>";
    html += '<div id="sys-unlock"></div>';
    html += "<h2>Upkeep</h2><div id=\"sys-routines\"></div>";

    var projects = state.tasks.filter(function (t) { return t.systemId === v.id && !t.ruleId && !t.archived; });
    var finished = state.tasks.filter(function (t) { return t.systemId === v.id && !t.ruleId && t.archived && t.lastDone; });
    html += "<h2>Projects and fixes" + (can() ? '<button class="btn small" data-act="edit-vproject" data-vehicle="' + esc(v.id) + '">Add</button>' : "") + "</h2>";
    html += projects.length ? projects.map(function (t) { return taskRow(t); }).join("") : '<p class="empty">One-off jobs: new tires, the cracked windshield, the second key.</p>';
    if (finished.length) {
      html += '<div class="small muted" style="margin:10px 0 6px">Finished lately</div>' + finished.map(function (t) {
        return '<div class="row off"><div class="main"><b>' + esc(t.title) + "</b><span>done " + esc(shortDate(t.lastDone)) + "</span></div>" +
          (can() ? '<button class="btn small" data-act="again" data-id="' + esc(t.id) + '">Again?</button>' : "") + "</div>";
      }).join("");
    }

    html += "<h2>What it is</h2>";
    html += field("label", "Name", '<input name="label" data-sys="label" value="' + esc(draft.label) + '" maxlength="40"' + (can() ? "" : " disabled") + ">", g.hint || "What everyone calls it");
    html += g.questions.filter(function (q) { return q.type !== "miles"; }).map(function (q) { return questionField(q, v); }).join("");
    html += "<h2>More about it" + (can() ? '<button class="btn small" data-act="add-extra">Add</button>' : "") + "</h2><div id=\"sys-extra\"></div>";
    html += field("notes", "Notes", '<textarea name="notes" data-sys="notes" maxlength="2000"' + (can() ? "" : " disabled") + ">" + esc(draft.notes) + "</textarea>");
    if (g.where) html += '<h2>Where to find it</h2><div class="note-box">' + esc(g.where) + "</div>";
    if (g.trouble) html += '<h2>When something\'s wrong</h2><div class="note-box">' + esc(g.trouble) + "</div>";
    if (g.sources) html += '<p class="small muted" style="margin-top:24px">Intervals: ' + esc(g.sources) + " The maker's own schedule wins: answer the questions above, or change a task on /household/.</p>";
    if (can()) html += '<p style="margin-top:20px"><button class="btn danger" data-act="archive-vehicle" data-id="' + esc(v.id) + '">Remove this vehicle</button></p>';
    $main.innerHTML = html;
    drawSystemParts(v);
  }

  function renderAddVehicle() {
    var html = '<a class="back" href="#">← Vehicles</a><h1>Add a vehicle</h1><p class="muted">Pick what it is. It starts with the usual answers assumed, and you can fix any that are wrong.</p><div class="groups">';
    var groups = [];
    myGuides().forEach(function (g) { if (groups.indexOf(g.group) < 0) groups.push(g.group); });
    groups.forEach(function (gr) {
      html += "<h3>" + esc(gr) + "</h3>";
      myGuides().filter(function (g) { return g.group === gr; }).forEach(function (g) {
        html += '<button class="pick" data-act="add-vehicle" data-guide="' + esc(g.id) + '"><span class="icon">' + esc(g.icon || "") + "</span><div><b>" + esc(g.name) + "</b>" +
          "<span>" + esc(plural(g.routines, "routine") + (g.hint ? " · " + g.hint : "")) + "</span></div></button>";
      });
    });
    $main.innerHTML = html + "</div>";
  }

  function addVehicle(guide) {
    var g = guideOf(guide);
    var hasMiles = g.questions.some(function (q) { return q.type === "miles"; });
    openSheet("Add a " + g.name.toLowerCase().replace(/,.*| or .*/, ""),
      input("label", "Name", "", { max: 40, placeholder: g.id === "car" ? "Outback, the blue truck" : g.id === "mower" ? "Mower" : "Leaf blower", hint: "What everyone calls it" }) +
      (hasMiles ? input("miles", "Mileage (optional)", "", { placeholder: "What the odometer says", hint: "Times the oil changes and tire rotations" }) : ""),
      function (v) {
        if (!v.label) return toast("It needs a name");
        var id = rand("veh-", 10);
        var facts = {};
        if (v.miles) facts.miles = v.miles;
        return change("/house/vehicles", { id: id, guide: guide, label: v.label, facts: facts }, function () { closeSheet(); location.hash = "#vehicle/" + id; });
      }, { saveLabel: "Add" });
  }

  /** The odometer now, or on a day. It also does the month's "Note the mileage". */
  function noteMiles(vehicleId) {
    var v = find(state.vehicles || [], vehicleId);
    if (!v) return;
    var o = v.odometer || {};
    openSheet(v.label + "'s mileage",
      (o.miles != null ? '<p class="muted small">Last: ' + esc(odometerLine(v)) + "</p>" : "") +
      input("miles", "Miles", "", { placeholder: o.now ? "About " + miles(o.now) : "What the odometer says" }) +
      input("on", "On", state.today, { type: "date" }),
      function (val) {
        var n = (val.miles || "").replace(/[,\s]/g, "");
        if (!/^\d+$/.test(n)) return toast("Enter the miles, like 84210");
        return change("/house/vehicles/" + v.id + "/miles", { miles: n, on: val.on || state.today }).then(function () { closeSheet(); toast("Mileage noted: " + miles(n)); });
      }, { saveLabel: "Save" });
    var m = $sheet.querySelector("input[name=miles]");
    if (m) m.setAttribute("inputmode", "numeric");
  }

  function editVehicleProject(id, vehicleId) {
    var t = id ? find(state.tasks, id) : null;
    vehicleId = t ? t.systemId : vehicleId;
    var opt = function (v, label, on) { return '<option value="' + esc(v) + '"' + (on ? " selected" : "") + ">" + esc(label) + "</option>"; };
    openSheet(t ? "Project" : "Add a project or fix",
      input("title", "What to do", t && t.title, { max: 80, placeholder: "New tires, pick up the second key" }) +
      field("kind", "Kind", '<select name="kind">' + opt("project", "A project", !t || t.kind === "project") + opt("fix", "Something to fix", t && t.kind === "fix") + "</select>") +
      input("dueDate", "By (optional)", t && t.dueDate, { type: "date" }) +
      field("assignee", "Who", '<select name="assignee">' + opt("", "Anyone", !t || !t.assignee) + state.members.map(function (m) { return opt(m.id, m.name, t && t.assignee === m.id); }).join("") + "</select>") +
      input("notes", "Notes", t && t.notes, { long: true, max: 500 }),
      function (v) {
        if (!v.title) return toast("Say what to do");
        return change("/house/projects", { id: t ? t.id : rand("proj-", 12), vehicleId: vehicleId, title: v.title, kind: v.kind, dueDate: v.dueDate || null,
          assignee: v.assignee || null, notes: v.notes }).then(closeSheet);
      },
      t ? { remove: { label: "Archive", fn: function () { return change("/tasks/" + t.id + "/archive", { archived: true }).then(closeSheet); } } } : {});
  }

  // ─── Sheets ───────────────────────────────────────────────────────────────────

  function openSheet(title, body, onSave, opts) {
    opts = opts || {};
    sheetSave = onSave;
    $sheet.innerHTML = "<h3>" + esc(title) + "</h3>" + body +
      '<div class="actions"><div>' + (opts.remove ? '<button class="btn danger" data-act="sheet-remove">' + esc(opts.remove.label || "Remove") + "</button>" : "") + "</div>" +
      "<div>" + '<button class="btn" data-act="sheet-close">' + esc(opts.closeLabel || (onSave ? "Cancel" : "Close")) + "</button>" +
      (onSave ? '<button class="btn go" data-act="sheet-save">' + esc(opts.saveLabel || "Save") + "</button>" : "") + "</div></div>";
    $sheet.removeRemove = opts.remove ? opts.remove.fn : null;
    $sheet.classList.add("shown");
    $back.classList.add("shown");
    var first = $sheet.querySelector("input:not([type=checkbox]), textarea");
    if (first && opts.focus !== false) setTimeout(function () { first.focus(); }, 50);
  }
  function closeSheet() { $sheet.classList.remove("shown"); $back.classList.remove("shown"); sheetSave = null; }
  function values() {
    var out = {};
    Array.prototype.forEach.call($sheet.querySelectorAll("[name]"), function (el) { out[el.name] = el.type === "checkbox" ? el.checked : el.value.trim(); });
    return out;
  }
  function input(name, label, value, extra) {
    extra = extra || {};
    var tag = extra.long ? '<textarea name="' + name + '" maxlength="' + (extra.max || 2000) + '">' + esc(value || "") + "</textarea>"
      : '<input name="' + name + '" type="' + (extra.type || "text") + '" value="' + esc(value || "") + '" placeholder="' + esc(extra.placeholder || "") + '" maxlength="' + (extra.max || 200) + '">';
    return field(name, label, tag, extra.hint);
  }
  function checkbox(name, label, on) {
    return '<div class="field"><label class="check"><input type="checkbox" name="' + name + '"' + (on ? " checked" : "") + ">" + esc(label) + "</label></div>";
  }

  function editPlace(id) {
    var p = id ? find(state.places, id) : null;
    openSheet(p ? "Edit house" : "Add a house",
      input("name", "Name", p && p.name, { max: 40, placeholder: "Home, the lake house" }) + input("address", "Address", p && p.address),
      function (v) {
        if (!v.name) return toast("Give it a name");
        var body = { id: p ? p.id : rand("place-", 10), name: v.name, address: v.address, notes: p ? p.notes : null };
        return change("/places", body).then(closeSheet);
      },
      p ? { remove: { label: "Archive", fn: function () { return change("/places", { id: p.id, name: p.name, address: p.address, notes: p.notes, archived: true }).then(function () { closeSheet(); location.hash = ""; }); } } } : {});
  }

  function editItem(id, placeId, kind, systemId) {
    var i = id ? find(state.items, id) : null;
    kind = i ? i.kind : kind;
    var k = RECORD.filter(function (x) { return x.kind === kind; })[0] || { label: "Entry", name: "Name", value: "Value" };
    var sys = (i && i.systemId) || systemId;
    var g = sys ? guideOf((find(state.systems, sys) || {}).guide) : null;
    var title = kind === "entry" ? (g && g.list ? g.list.replace(/s$/, "") : "Entry") : (i ? k.label : k.add);
    var value = i ? (i.private && i.value == null ? "" : i.value) : "";
    openSheet(title,
      input("name", kind === "entry" ? "Name" : k.name, i && i.name, { max: 80, placeholder: kind === "entry" ? "1: front lawn" : "" }) +
      input("value", kind === "entry" ? "Setting" : k.value, value, { placeholder: kind === "entry" ? "20 minutes" : "" }) +
      (k.url ? input("url", "Where to buy it (a link)", i && i.url, { type: "url", max: 300 }) : "") +
      input("notes", "Notes", i && i.notes, { long: true, max: 500 }) +
      checkbox("private", "Private: never on a screen or a printout", i && i.private),
      function (v) {
        if (!v.name) return toast("It needs a name");
        return change("/house/items", { id: i ? i.id : rand("item-", 12), placeId: i ? i.placeId : placeId, systemId: sys || null, kind: kind,
          name: v.name, value: v.value, url: v.url || null, notes: v.notes, private: v.private, sort: i ? i.sort : 0 }).then(closeSheet);
      },
      i ? { remove: { fn: function () { return change("/house/items", { id: i.id, placeId: i.placeId, systemId: i.systemId, kind: i.kind, name: i.name, value: i.value, url: i.url, notes: i.notes, private: i.private, archived: true }).then(closeSheet); } } } : {});
  }

  function editHistory(id, placeId, systemId) {
    var e = id ? find(state.history, id) : null;
    openSheet(e ? "What went wrong" : "Something went wrong",
      input("title", "What happened", e && e.title, { max: 120, placeholder: "The dishwasher leaked" }) +
      input("happened", "When", e && e.happened, { max: 40, placeholder: "Last spring" }) +
      input("fix", "What fixed it", e && e.fix, { long: true }) +
      checkbox("solved", "Solved", e ? e.solved : false) +
      input("notes", "Notes", e && e.notes, { long: true }),
      function (v) {
        if (!v.title) return toast("Say what happened");
        return change("/house/history", { id: e ? e.id : rand("hist-", 12), placeId: e ? e.placeId : placeId, systemId: e ? e.systemId : systemId || null,
          title: v.title, happened: v.happened, fix: v.fix, solved: v.solved, notes: v.notes }).then(closeSheet);
      },
      e ? { remove: { fn: function () { return change("/house/history", { id: e.id, placeId: e.placeId, systemId: e.systemId, title: e.title, archived: true }).then(closeSheet); } } } : {});
  }

  function editProject(id, placeId) {
    var t = id ? find(state.tasks, id) : null;
    placeId = t ? t.placeId : placeId;
    var others = openTasks(placeId).filter(function (x) { return x.id !== id && (x.kind === "project" || x.kind === "fix"); });
    var systems = state.systems.filter(function (s) { return s.placeId === placeId && !s.archived; });
    var opt = function (v, label, on) { return '<option value="' + esc(v) + '"' + (on ? " selected" : "") + ">" + esc(label) + "</option>"; };
    openSheet(t ? "Project" : "Add a project",
      input("title", "What to do", t && t.title, { max: 80, placeholder: "Stain the fence" }) +
      field("kind", "Kind", '<select name="kind">' + opt("project", "A project", !t || t.kind === "project") + opt("fix", "Something to fix", t && t.kind === "fix") + "</select>") +
      input("dueDate", "By (optional)", t && t.dueDate, { type: "date" }) +
      (others.length ? field("blockedBy", "Waits on", '<select name="blockedBy">' + opt("", "Nothing", !t || !t.blockedBy) + others.map(function (o) { return opt(o.id, o.title, t && t.blockedBy === o.id); }).join("") + "</select>") : "") +
      (systems.length ? field("systemId", "For", '<select name="systemId">' + opt("", "The house", !t || !t.systemId) + systems.map(function (s) { return opt(s.id, systemName(s), t && t.systemId === s.id); }).join("") + "</select>") : "") +
      field("assignee", "Who", '<select name="assignee">' + opt("", "Anyone", !t || !t.assignee) + state.members.map(function (m) { return opt(m.id, m.name, t && t.assignee === m.id); }).join("") + "</select>") +
      input("notes", "Notes", t && t.notes, { long: true, max: 500 }),
      function (v) {
        if (!v.title) return toast("Say what to do");
        return change("/house/projects", { id: t ? t.id : rand("proj-", 12), placeId: placeId, title: v.title, kind: v.kind, dueDate: v.dueDate || null,
          blockedBy: v.blockedBy || null, systemId: v.systemId || null, assignee: v.assignee || null, notes: v.notes }).then(closeSheet);
      },
      t ? { remove: { label: "Archive", fn: function () { return change("/tasks/" + t.id + "/archive", { archived: true }).then(closeSheet); } } } : {});
  }

  /** A task: its how-to, and done on another day. */
  function openTask(id) {
    var t = find(state.tasks, id);
    if (!t) return;
    if (!t.ruleId && (t.kind === "project" || t.kind === "fix") && can()) return t.area === "vehicles" ? editVehicleProject(id) : editProject(id);
    if (t.ruleId === "mileage" && can()) return noteMiles(t.systemId);
    var sys = ownerOf(t);
    var isVeh = t.area === "vehicles";
    var job = t.ruleId && sys && sys.jobs ? sys.jobs[t.ruleId] || "" : "";
    var body = '<div class="muted small">' + esc([sys ? systemName(sys) : null, scheduleOf(t) || everyLabel(t), t.dueDate ? "due " + dueLabel(t.dueDate) : null].filter(Boolean).join(" · ")) + "</div>" +
      (t.notes ? '<div class="note-box" style="margin-top:12px">' + esc(t.notes) + "</div>" : "") +
      (t.lastDone ? '<p class="small muted">Last done ' + esc(shortDate(t.lastDone)) + "</p>" : "") +
      (t.pinned ? '<p class="small muted">Edited by hand, so the guide leaves it as it is.' + (can() ? ' <button class="reveal" data-act="reset" data-id="' + esc(t.id) + '">Go back to the guide</button>' : "") + "</p>" : "") +
      (can() ? input("doneOn", "Done on", state.today, { type: "date" }) : "") +
      (can() && isVeh ? input("miles", "At how many miles (optional)", "", { placeholder: sys && sys.odometer && sys.odometer.now ? "About " + miles(sys.odometer.now) : "", hint: "The next one is timed from here" }) : "") +
      (can() && t.ruleId && sys ? field("job", "Your note for next time", '<textarea name="job" maxlength="300" placeholder="' + esc(isVeh ? "The fluid it takes, the tool you needed" : "Where it is, what size, what you learned") + '">' + esc(job) + "</textarea>" +
        '<div class="hint">It leads this job\'s notes from now on. <button class="reveal" data-act="save-job" data-id="' + esc(t.id) + '">Save the note</button></div>') : "") +
      '<p class="small"><a href="/household/#' + (isVeh ? "vehicles" : "house") + '">Change its date or how often on /household/</a></p>';
    openSheet(t.title, body, can() ? function (v) {
      var after = v.job != null && v.job !== job ? saveJob(t, v.job) : null;
      var go = function () { return done(t.id, v.doneOn || state.today, v.miles).then(closeSheet, function () {}); };
      return after ? after.then(go) : go();
    } : null, { saveLabel: "Done", focus: false });
  }

  /** The family's own note on a routine: it leads that task's notes from now on. */
  function saveJob(t, note) {
    var sys = ownerOf(t);
    if (!sys) return Promise.resolve();
    var jobs = JSON.parse(JSON.stringify(sys.jobs || {}));
    if (note) jobs[t.ruleId] = note; else delete jobs[t.ruleId];
    var isVeh = t.area === "vehicles";
    var facts = JSON.parse(JSON.stringify(sys.facts || {}));
    // Private facts an adult didn't open came back hidden; leave them out rather than blank them.
    Object.keys(facts).forEach(function (k) { if (facts[k] == null) delete facts[k]; });
    var body = { id: sys.id, guide: sys.guide, label: sys.label, facts: facts, extra: sys.extra, jobs: jobs, notes: sys.notes };
    if (!isVeh) body.placeId = sys.placeId;
    return change(isVeh ? "/house/vehicles" : "/house/systems", body);
  }

  function done(id, doneOn, atMiles) {
    var t = find(state.tasks, id);
    var body = { doneOn: doneOn };
    if (atMiles) body.miles = atMiles;
    return change("/house/tasks/" + id + "/done", body, function () {
      toast("Done: " + (t ? t.title : ""), { label: "Undo", fn: function () { change("/house/tasks/" + id + "/undo", {}).catch(function () {}); } });
      if (t && !t.repeatEvery && (t.kind === "project" || t.kind === "fix")) again(id);
    });
  }

  /** "Again in…?" after a project: one tap and it comes round. */
  function again(id) {
    var t = find(state.tasks, id);
    var choices = [[6, "month", "6 months"], [1, "year", "A year"], [2, "year", "2 years"], [3, "year", "3 years"], [5, "year", "5 years"]];
    openSheet("Again in…?", '<p class="muted">' + esc(t ? t.title : "") + " is done. Does it come round again?</p>" +
      '<div class="chips">' + choices.map(function (c) { return '<button class="chip" data-act="again-pick" data-id="' + esc(id) + '" data-every="' + c[0] + '" data-unit="' + c[1] + '">' + c[2] + "</button>"; }).join("") + "</div>",
      null, { focus: false, closeLabel: "Not again" });
  }

  function editExtra(index) {
    var x = index != null ? draft.extra[index] : null;
    openSheet(x ? x.name : "Add a fact",
      input("name", "What", x && x.name, { max: 40, placeholder: "Serial number, gate code" }) +
      input("value", "Value", x && x.value) +
      checkbox("private", "Private: only adults see it, never on a screen", x && x.private),
      function (v) {
        if (!v.name) return toast("It needs a name");
        var item = { name: v.name, value: v.value, private: v.private };
        if (x) draft.extra[index] = item; else draft.extra.push(item);
        closeSheet();
        saveSystem(true);
      },
      x ? { remove: { fn: function () { draft.extra.splice(index, 1); closeSheet(); saveSystem(true); } } } : {});
  }

  // ─── The toast ────────────────────────────────────────────────────────────────

  function toast(msg, action) {
    clearTimeout(toastTimer);
    $toast.innerHTML = esc(msg) + (action ? '<button data-act="toast">' + esc(action.label) + "</button>" : "");
    $toast.onAction = action ? action.fn : null;
    $toast.classList.add("shown");
    toastTimer = setTimeout(function () { $toast.classList.remove("shown"); }, action ? 6000 : 3500);
  }

  // ─── Events ───────────────────────────────────────────────────────────────────

  document.addEventListener("click", function (ev) {
    var el = ev.target.closest ? ev.target.closest("[data-act], [data-stop]") : null;
    if (!el || el.hasAttribute("data-stop")) return;
    var act = el.getAttribute("data-act");
    var d = function (k) { return el.getAttribute("data-" + k); };
    if (act !== "task") ev.stopPropagation();
    // Only adults change the record; everyone can look.
    if (!can() && /^(edit-|quick-add|add-vehicle|note-miles|save-job|again|reset|add-extra|archive-)/.test(act)) return;
    switch (act) {
      case "task": return openTask(d("id"));
      case "note-miles": return noteMiles(d("id"));
      case "add-vehicle": return addVehicle(d("guide"));
      case "edit-vproject": return editVehicleProject(d("id"), d("vehicle"));
      case "archive-vehicle": {
        var v = find(state.vehicles || [], d("id"));
        return change("/house/vehicles", { id: v.id, guide: v.guide, label: v.label, facts: v.facts, extra: v.extra, jobs: v.jobs, notes: v.notes, archived: true },
          function () { location.hash = ""; }).catch(function () {});
      }
      case "save-job": {
        var t = find(state.tasks, d("id"));
        var ta = $sheet.querySelector("textarea[name=job]");
        if (t && ta) return saveJob(t, ta.value.trim()).then(function () { toast("Note saved"); }, function () {});
        return;
      }
      case "done": ev.stopPropagation(); return done(d("id"), state.today).catch(function () { /* the toast said why */ });
      case "edit-place": return editPlace(d("id"));
      case "edit-item": return editItem(d("id"), d("place"), d("kind"), d("system"));
      case "edit-history": return editHistory(d("id"), d("place"), d("system"));
      case "edit-project": return editProject(d("id"), d("place"));
      case "quick-add": return quickAdd(d("place"), d("guide"));
      case "again": return again(d("id"));
      case "again-pick": return change("/house/tasks/" + d("id") + "/again", { every: Number(d("every")), unit: d("unit") }).then(closeSheet, function () {});
      case "reset": return change("/house/tasks/" + d("id") + "/reset", {}).then(closeSheet, function () {});
      case "add-extra": return editExtra(null);
      case "edit-extra": return can() ? editExtra(Number(d("index"))) : null;
      case "show": shown[d("key")] = true; return render();
      case "hide": delete shown[d("key")]; return render();
      case "archive-system": {
        var s = find(state.systems, d("id"));
        return change("/house/systems", { id: s.id, placeId: s.placeId, guide: s.guide, label: s.label, facts: s.facts, extra: s.extra, notes: s.notes, archived: true },
          function () { location.hash = "#place/" + encodeURIComponent(s.placeId); }).catch(function () {});
      }
      case "choose": {
        if (!can()) return;
        var key = d("key"), value = d("value");
        draft.facts[key] = draft.facts[key] === value ? "" : value;
        var s2 = draft.vehicle ? find(state.vehicles || [], draft.id) : find(state.systems, draft.id);
        var g = guideOf(draft.guide);
        var q = g.questions.filter(function (x) { return x.key === key; })[0];
        var wrap = el.closest(".field");
        if (wrap) wrap.outerHTML = questionField(q, s2);
        return saveSystem(true);
      }
      case "sheet-close": return closeSheet();
      case "sheet-save": if (sheetSave) { var r = sheetSave(values()); if (r && r.catch) r.catch(function () {}); } return;
      case "sheet-remove": if ($sheet.removeRemove) { var r2 = $sheet.removeRemove(); if (r2 && r2.catch) r2.catch(function () {}); } return;
      case "toast": $toast.classList.remove("shown"); if ($toast.onAction) $toast.onAction(); return;
    }
  });

  $back.addEventListener("click", closeSheet);

  // A system's form saves as you go.
  document.addEventListener("input", function (ev) {
    var el = ev.target;
    if (!draft || !el.getAttribute) return;
    var fact = el.getAttribute("data-fact"), sys = el.getAttribute("data-sys");
    if (fact) { draft.facts[fact] = el.value.trim(); }
    else if (sys) { draft[sys] = el.value; }
    else return;
    // Text saves a moment after typing stops; a date or year once it's whole.
    var v = el.value.trim();
    var g = guideOf(draft.guide);
    var q = fact ? g.questions.filter(function (x) { return x.key === fact; })[0] : null;
    if (q && v && ((q.type === "year" && !/^\d{4}$/.test(v)) || (q.type === "day" && !/^\d{2}-\d{2}$/.test(v)) || (q.type === "number" && !/^\d+$/.test(v)))) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () { saveSystem(true); }, 900);
  });

  window.addEventListener("hashchange", function () { closeSheet(); render(); window.scrollTo(0, 0); });
  document.addEventListener("visibilitychange", function () { if (!document.hidden && !$sheet.classList.contains("shown")) load(); });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(function () {});
    var hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener("controllerchange", function () {
      if (hadController && !$sheet.classList.contains("shown")) location.reload();
    });
  }

  try { var cached = JSON.parse(localStorage.getItem(CACHE_KEY) || "null"); if (cached && cached.guides) { state = cached; render(); } } catch (e) { /* none */ }
  load();
})();
