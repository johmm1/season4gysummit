// Y-Summit Season 4 2026 — participant sports fixtures & results (read-only view)
import { requireSession, wireLogoutButton } from "../../assets/js/auth.js";
import { apiFetch, showError, formatDateTime, displayTime, escapeHtml, setText, $ } from "../../assets/js/utils.js";

const user = await requireSession();
let allEvents = [];
let groupTables = []; // GET /sports/groups: group tables (Football/Volleyball) and heats (Folk Song/Dance)
const JUDGED = new Set();
const TEAM_SPORTS = new Set(["Football", "Volleyball"]);
const SPORT_NAMES = { football: "Football", volleyball: "Volleyball" };

/** Event date/time in East Africa Time, whatever the viewer's device time zone is. */
function eat(startsAt) {
  const iso = new Date(new Date(startsAt).getTime() + 3 * 3600000).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}
const shortDate = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const stripSport = (team) => String(team || "").replace(/\s+(Football|Volleyball|Dance|Folk Song)\s*$/i, "");

function stageLabel(event) {
  if (event.bracketSlot === "THIRD") return "Third-place";
  if (event.round === "QUARTER") return "Cross-pool";
  if (event.round === "GROUP") {
    if (event.category === "Football" || event.category === "Volleyball") return `Pool ${event.group || ""}`.trim();
    if (JUDGED.has(event.category)) return `Heat ${event.group || ""}`.trim();
    return event.group ? `Group ${event.group}` : "Group stage";
  }
  if (event.round === "SEMI") return "Semi-final";
  if (event.round === "FINAL") return "Final";
  return "";
}

function updateGroupFilterLabels() {
  const filter = $("groupFilter");
  if (!filter) return;
  const isPoolSport = activeSport === "Football" || activeSport === "Volleyball";
  const label = isPoolSport ? "Pool" : "Group";
  const availablePools = [...new Set(groupTables
    .filter((table) => table.type === "table" && table.category === activeSport)
    .map((table) => String(table.group))
    .filter(Boolean))].sort();
  const current = filter.value;
  filter.innerHTML = `<option value="all">${isPoolSport ? "All Pools" : "All Groups"}</option>` +
    availablePools.map((pool) => `<option value="${escapeHtml(pool)}">${label} ${escapeHtml(pool)}</option>`).join("");
  filter.value = availablePools.includes(current) ? current : "all";
}
let activeSport = "Football";
let timetableDays = [];
let activeTimetableDay = null;

if (user) {
  wireLogoutButton();
  setText("participantName", user.fullName);
  setText("participantParish", user.Parish?.name || user.Church?.name || "—");
  const photo = $("participantPhoto");
  if (photo && user.avatarUrl) photo.src = user.avatarUrl;
  hideUnsupportedSections();
  clearFixturePlaceholders();
  // Wire navigation immediately; API latency must never disable sport tabs.
  wireSportTabs();
  wireControls();
  await loadFixtures();
  await loadTimetable();
  // Keep participant fixtures in sync with the database without manual refresh.
  window.setInterval(() => {
    loadFixtures();
    loadTimetable();
  }, 30000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) loadFixtures();
  });
}

function wireSportTabs() {
  const tabs = document.querySelector(".sports-tabs");
  if (!tabs || tabs.dataset.sportTabsWired === "true") return;
  tabs.dataset.sportTabsWired = "true";
  tabs.addEventListener("click", (event) => {
    const btn = event.target.closest(".sport-tab[data-sport]");
    if (!btn || !tabs.contains(btn)) return;
    const sport = SPORT_NAMES[btn.dataset.sport];
    if (!sport) return;
    activeSport = sport;
    tabs.querySelectorAll(".sport-tab[data-sport]").forEach((tab) => {
      const selected = tab === btn;
      tab.classList.toggle("active", selected);
      tab.setAttribute("aria-pressed", String(selected));
    });
    // Re-render from the latest available data without waiting for a request.
    updateGroupFilterLabels();
    applyFilters();
    renderStandings(allEvents);
    renderBracket(allEvents);
    renderDanceSchedule(allEvents);
    // Refresh the selected sport in the background; navigation remains instant.
    loadFixtures(sport);
  });
}

function hideUnsupportedSections() {
  // Top scorers / MVP need per-player stat tracking, which doesn't exist yet —
  // hide rather than show a permanently-empty list.
  for (const id of ["topScorersList", "mvpList"]) {
    const section = $(id)?.closest("section, .card");
    if (section) section.style.display = "none";
  }
}

function clearFixturePlaceholders() {
  const fixtures = $("fixturesTable");
  if (fixtures) fixtures.innerHTML = `<tr><td colspan="7">Loading the latest fixtures…</td></tr>`;
  const today = $("todayMatches");
  if (today) today.innerHTML = "<p>Loading the latest matches…</p>";
  const results = $("resultsContainer");
  if (results) results.innerHTML = "<p>Loading the latest results…</p>";
  const standings = $("standingsTable");
  if (standings) standings.innerHTML = '<tr><td colspan="10">Loading live standings…</td></tr>';
  const groups = $("groupsGrid");
  if (groups) groups.innerHTML = "<p>Loading official pools…</p>";
  for (const id of ["sf1Home", "sf1Away", "sf2Home", "sf2Away", "finalHome", "finalAway", "championName"]) {
    setText(id, "To be determined");
  }
}

async function loadFixtures(category) {
  try {
    const { events } = await apiFetch(category ? `/sports?category=${encodeURIComponent(category)}` : "/sports");
    allEvents = events.filter((event) => TEAM_SPORTS.has(event.category));
    try {
      groupTables = (await apiFetch("/sports/groups")).groups || [];
    } catch {
      groupTables = [];
    }
    applyFilters();
    renderResults(allEvents.filter((e) => e.status === "COMPLETED"));
    renderToday(allEvents);
    renderStandings(allEvents);
    renderBracket(allEvents);
    renderDanceSchedule(allEvents);
  } catch (err) {
    const table = $("fixturesTable");
    if (table) table.innerHTML = `<tr><td colspan="7">Fixtures could not be refreshed. Please try again.</td></tr>`;
    const today = $("todayMatches");
    if (today) today.innerHTML = "<p>Today’s matches could not be refreshed.</p>";
    showError(err.message || "Could not load sports fixtures.");
  }
}

function wireControls() {
  $("fixtureSearch")?.addEventListener("input", applyFilters);
  $("fixtureRound")?.addEventListener("change", applyFilters);
  $("groupFilter")?.addEventListener("change", () => renderStandings(allEvents));
}

function applyFilters() {
  const search = ($("fixtureSearch")?.value || "").toLowerCase();
  const round = $("fixtureRound")?.value;
  const filtered = allEvents.filter((e) => {
    if (activeSport && e.category !== activeSport) return false;
    if (round && round !== "all") {
      const wanted = round === "group" ? "GROUP" : round === "quarter" ? "QUARTER" : round === "semi" ? "SEMI" : round === "final" ? "FINAL" : null;
      if (wanted && e.round !== wanted) return false;
    }
    if (search) {
      const haystack = `${e.teamHome || ""} ${e.teamAway || ""} ${e.venue}`.toLowerCase();
      if (!haystack.includes(search)) return false;
    }
    return true;
  });
  renderFixtures(filtered);
}

function renderFixtures(events) {
  const table = $("fixturesTable");
  if (!table) return;
  const tbody = table.tagName === "TABLE" ? table.querySelector("tbody") || table : table;

  if (!events.length) {
    tbody.innerHTML = `<tr><td colspan="7">No fixtures scheduled yet.</td></tr>`;
    return;
  }

  tbody.innerHTML = events
    .map((e) => {
      const { date, time } = eat(e.startsAt);
      const statusClass = e.status === "COMPLETED" ? "badge-success" : e.status === "ONGOING" ? "badge-danger" : e.status === "CANCELLED" ? "badge-outline" : "badge-warning";
      const judged = JUDGED.has(e.category);
      // Judged performances have one team: show the heat / final instead of "vs TBD".
      const roundTag = stageLabel(e);
      const home = escapeHtml(stripSport(e.teamHome) || "TBD");
      const middle = judged ? "·" : "VS";
      const away = judged ? escapeHtml(roundTag) : escapeHtml(stripSport(e.teamAway) || "TBD");
      const score = !judged && e.status === "COMPLETED" && e.scoreHome != null ? ` <strong>${e.scoreHome} : ${e.scoreAway}</strong>` : "";
      return `
      <tr class="${mine(`${e.teamHome} ${e.teamAway}`) ? "mine" : ""}">
        <td>${escapeHtml(shortDate(date))}</td>
        <td>${escapeHtml(displayTime(time))}</td>
        <td><small class="fixture-stage">${escapeHtml(roundTag)}</small><br>${home}</td>
        <td>${middle}</td>
        <td>${away}${score}</td>
        <td>${escapeHtml(e.venue)}</td>
        <td><span class="badge ${statusClass}">${escapeHtml(e.status)}</span></td>
      </tr>`;
    })
    .join("");
}

function renderResults(completed) {
  const container = $("resultsContainer");
  if (!container) return;
  if (!completed.length) {
    container.innerHTML = "<p>No results yet.</p>";
    return;
  }
  completed = completed.filter((e) => !JUDGED.has(e.category));
  if (!completed.length) {
    container.innerHTML = "<p>No results yet.</p>";
    return;
  }
  container.innerHTML = completed
    .map(
      (e) => `
      <div class="result-card">
        <strong>${escapeHtml(e.teamHome || "TBD")} ${e.scoreHome ?? "-"} : ${e.scoreAway ?? "-"} ${escapeHtml(e.teamAway || "TBD")}</strong>
        <div>${escapeHtml(e.category)} — ${escapeHtml(e.venue)}</div>
      </div>`
    )
    .join("");
}

function renderToday(events) {
  const container = $("todayMatches");
  if (!container) return;
  const today = eat(new Date()).date;
  const todays = events.filter((e) => eat(e.startsAt).date === today);
  container.innerHTML = todays.length
    ? todays.map((e) => `<div class="${mine(`${e.teamHome} ${e.teamAway}`) ? "mine" : ""}">${escapeHtml(e.category)}: ${escapeHtml(stripSport(e.teamHome) || "TBD")}${e.teamAway ? ` vs ${escapeHtml(stripSport(e.teamAway))}` : ""} — ${formatDateTime(e.startsAt)}</div>`).join("")
    : "<p>No matches scheduled today.</p>";
}

function renderStandings(events) {
  const tbody = $("standingsTable");
  if (!tbody) return;
  const card = tbody.closest("section, .card");
  const judged = JUDGED.has(activeSport);
  // Dance / Folk Song have no points table: their heat rankings are in "Groups" above.
  if (card) card.style.display = judged ? "none" : "";
  if (judged) return;

  updateGroupFilterLabels();
  const groupFilter = $("groupFilter")?.value;
  // Server-side tables use the win/draw points set in Sports settings.
  const tables = groupTables.filter((g) => g.type === "table" && g.category === activeSport && (!groupFilter || groupFilter === "all" || g.group === groupFilter));
  const rows = tables.flatMap((g) => g.teams.map((t) => ({ ...t, group: g.group })));
  if (groupFilter === "all" || !groupFilter) rows.sort((a, b) => b.points - a.points || b.gd - a.gd || b.gf - a.gf || a.team.localeCompare(b.team));

  const played = rows.some((t) => t.played > 0);
  if (!rows.length || !played) {
    tbody.innerHTML = `<tr><td colspan="10">No completed ${escapeHtml(activeSport)} group matches yet.</td></tr>`;
    return;
  }

  tbody.innerHTML = rows
    .map(
      (t, i) => `
      <tr class="${mine(t.team) ? "mine" : ""}">
        <td>${i + 1}</td>
        <td>${escapeHtml(stripSport(t.team))} <small>(${activeSport === "Football" || activeSport === "Volleyball" ? "Pool" : "Group"} ${escapeHtml(t.group)})</small></td>
        <td>${t.played}</td>
        <td>${t.won}</td>
        <td>${t.drawn}</td>
        <td>${t.lost}</td>
        <td>${t.gf}</td>
        <td>${t.ga}</td>
        <td>${t.gd}</td>
        <td><strong>${t.points}</strong></td>
      </tr>`
    )
    .join("");
}

function renderBracket(events) {
  const bySlot = {};
  for (const e of events) {
    if (e.bracketSlot && e.category === activeSport) bySlot[e.bracketSlot] = e;
  }
  const map = {
    sf1: "SF1", sf2: "SF2", final: "F", // the planner and /generate-bracket both name the final slot "F"
  };
  for (const [prefix, slot] of Object.entries(map)) {
    const e = bySlot[slot];
    setText(`${prefix}Home`, e?.teamHome ? `${e.teamHome}${e.scoreHome != null ? ` (${e.scoreHome})` : ""}` : "TBD");
    setText(`${prefix}Away`, e?.teamAway ? `${e.teamAway}${e.scoreAway != null ? ` (${e.scoreAway})` : ""}` : "TBD");
  }
  const third = bySlot.THIRD;
  const thirdPlaceBracket = $("thirdPlaceBracket");
  if (thirdPlaceBracket) thirdPlaceBracket.style.display = third ? "" : "none";
  setText("thirdHome", third?.teamHome || "Loser SF1");
  setText("thirdAway", third?.teamAway || "Loser SF2");
  const final = bySlot.F;
  if (final?.status === "COMPLETED" && final.scoreHome != null && final.scoreAway != null) {
    const winner = final.scoreHome > final.scoreAway ? final.teamHome : final.scoreAway > final.scoreHome ? final.teamAway : null;
    setText("championName", winner || "Draw");
  } else {
    setText("championName", "To be decided");
  }
}

function renderDanceSchedule(events) {
  const tbody = $("danceScheduleTable");
  if (!tbody) return;
  const section = $("danceScheduleSection");
  const judged = JUDGED.has(activeSport);
  if (section) section.style.display = "none"; // Dance and Folk Song are not team sports in this summit
  if (!judged) return;
  const list = events.filter((e) => e.category === activeSport);
  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="6">No ${escapeHtml(activeSport)} schedule published yet.</td></tr>`;
    return;
  }
  tbody.innerHTML = list
    .map((e, i) => {
      const { date, time } = eat(e.startsAt);
      const round = e.round === "FINAL" ? "Grand Final" : e.group ? `Heat ${e.group}` : "";
      return `
      <tr class="${mine(e.teamHome) ? "mine" : ""}">
        <td>${i + 1}</td>
        <td>${escapeHtml(stripSport(e.teamHome) || "To be decided")}</td>
        <td>${escapeHtml(round)}</td>
        <td>${escapeHtml(e.venue)}</td>
        <td>${escapeHtml(shortDate(date))} · ${escapeHtml(displayTime(time))}</td>
        <td>${escapeHtml(e.status)}</td>
      </tr>`;
    })
    .join("");
}


/* ==========================================================
   EVENT TIMETABLE + GROUPS
   Fed by GET /sports/schedule (every fixture grouped by event day)
   and GET /sports/groups (group tables / dance heats). Rows for the
   participant's own parish are highlighted.
   ========================================================== */

async function loadTimetable() {
  if (!$("timetableSection")) return;
  try {
    const [{ days }, { groups: allGroups }] = await Promise.all([apiFetch("/sports/schedule"), apiFetch("/sports/groups")]);
    timetableDays = days.map((day) => ({ ...day, events: (day.events || []).filter((event) => TEAM_SPORTS.has(event.category)) })).filter((day) => day.events.length);
    const groups = allGroups.filter((group) => TEAM_SPORTS.has(group.category));
    if (!timetableDays.length) {
      renderTimetableDays();
      renderTimetableList();
      renderGroups(groups);
      return;
    }
    const todayKey = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(new Date());
    activeTimetableDay = (days.find((d) => d.date === todayKey) || days[0]).date;
    renderTimetableDays();
    renderTimetableList();
    renderGroups(groups);
  } catch (err) {
    showError(err.message || "Could not load the event timetable.");
  }
}

function renderTimetableDays() {
  const wrap = $("timetableDays");
  wrap.innerHTML = timetableDays
    .map((d) => `<button type="button" class="timetable-tab ${d.date === activeTimetableDay ? "active" : ""}" data-date="${escapeHtml(d.date)}">${escapeHtml(d.label)}</button>`)
    .join("");
  wrap.querySelectorAll(".timetable-tab").forEach((btn) =>
    btn.addEventListener("click", () => {
      activeTimetableDay = btn.dataset.date;
      renderTimetableDays();
      renderTimetableList();
    })
  );
}

function mine(text) {
  const parish = (user?.Parish?.name || "").toLowerCase();
  return parish && (text || "").toLowerCase().includes(parish);
}

function renderTimetableList() {
  const day = timetableDays.find((d) => d.date === activeTimetableDay);
  const list = $("timetableList");
  if (!day) { list.innerHTML = "<p>No fixtures on this day.</p>"; return; }
  const roundTag = { GROUP: "Group", SEMI: "Semi-final", FINAL: "Final" };
  list.innerHTML = day.events
    .map((e) => {
      const who = e.teamAway ? `${e.teamHome || "TBD"} vs ${e.teamAway}` : e.teamHome || e.name;
      const score = e.status === "COMPLETED" && e.scoreHome !== null ? ` <strong>${e.scoreHome} - ${e.scoreAway}</strong>` : "";
      const tag = `${e.category}${stageLabel(e) ? " · " + stageLabel(e) : ""}`;
      return `<div class="timetable-row ${mine(`${e.teamHome} ${e.teamAway}`) ? "mine" : ""}">
        <span class="tt-time">${escapeHtml(displayTime(e.time))}</span>
        <span class="tt-main"><small>${escapeHtml(tag)}</small><br>${escapeHtml(who)}${score}</span>
        <span class="tt-venue">${escapeHtml(e.venue)}</span>
      </div>`;
    })
    .join("");
}

function renderGroups(groups) {
  const grid = $("groupsGrid");
  if (!grid) return;
  const officialGroups = groups.filter((g) => TEAM_SPORTS.has(g.category) && g.type === "table");
  if (!officialGroups.length) {
    grid.innerHTML = "<p>Official pools will appear here once Sports Admin publishes the group fixtures.</p>";
    return;
  }
  grid.innerHTML = officialGroups
    .map((g) => {
      const rows = (g.teams || []).map((t) => `<li class="${mine(t.team) ? "mine" : ""}">${escapeHtml(t.team)} <small>${t.played} P · ${t.points} pts</small></li>`).join("");
      return `<div class="group-card"><h5>${escapeHtml(g.category)} · Pool ${escapeHtml(g.group)}</h5><ol>${rows || "<li>Teams will appear when fixtures are published.</li>"}</ol></div>`;
    })
    .join("");
}
