// Y-Summit Season 4 2026 — admin sports management
//
// Sports centre competitions are Football and Volleyball only.
import { requireAdminSession, wireLogoutButton } from "./auth.js";
import { apiFetch, showError, showSuccess, formatDateTime, escapeHtml, $ } from "./utils.js";
import { initFixturePlanner } from "./fixture-planner.js";
import { initLiveMatchControl } from "./live-match-control.js";

let parishes = [];
let currentTeam = null;
let currentMembers = [];
let allEventsCache = [];

// Navigation is local UI and must remain usable even if the API session check
// is temporarily unavailable. Protected data/actions still require server auth.
wireTabs();
const admin = await requireAdminSession();
if (admin) {
  wireLogoutButton();
  await loadEvents();
  // Re-read fixtures from the database while the admin Sports page is open.
  window.setInterval(() => loadEvents(), 30000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) loadEvents();
  });
  wireFixtureForm();
  $("sportsSearch")?.addEventListener("input", () => renderFixturesTable(allEventsCache));
  initFixturePlanner({ onSaved: async () => { await loadEvents(); await loadTeamsOverview($("teamsOverviewFilter")?.value); } });
  await initTeamRosters();
  await initLiveMatchControl();
  await loadSportsDashboardStats();
  $("refreshSportsOverview")?.addEventListener("click", async () => { await loadEvents(); await loadSportsDashboardStats(); });
  // Keep the summary cards current while the Sports Centre remains open.
  window.setInterval(loadSportsDashboardStats, 30000);
  wireEditFixtureModal();
  wireReportExports();
}

function wireTabs() {
  const navigation = document.querySelector(".sports-navigation");
  if (!navigation || navigation.dataset.tabsWired === "true") return;
  navigation.dataset.tabsWired = "true";
  // Delegate clicks from the navigation bar so every tab is handled even
  // when its icon or label is the clicked element.
  navigation.addEventListener("click", (event) => {
    const btn = event.target.closest(".sports-tab[data-tab]");
    if (!btn || !navigation.contains(btn)) return;
    const tabName = btn.dataset.tab;
    document.querySelectorAll(".sports-tab[data-tab]").forEach((tab) => {
      const active = tab === btn;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll(".sports-section").forEach((section) => {
      section.classList.toggle("active-section", section.id === `${tabName}Tab`);
    });
    // Refresh live competition data whenever a relevant panel is opened.
    if (["football", "volleyball", "fixtures", "teams"].includes(tabName)) {
      loadEvents();
      if (tabName === "teams") {
        loadTeamsOverview($("teamsOverviewFilter")?.value);
        loadSportsDashboardStats();
      }
    }
  });
}

/* ==========================================================
   TEAM ROSTERS
   Teams are seeded one per parish per category (see
   backend/database/seed.js) and can only be fetched here —
   there is no "create team" endpoint, by design.
   ========================================================== */

async function initTeamRosters() {
  try {
    const { items } = await apiFetch("/structure/parishes");
    const participatingParishIds = new Set([1, 2, 4, 6, 7, 8, 9, 10, 11, 14, 15]);
    parishes = items.filter((p) => participatingParishIds.has(Number(p.id))).sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "en", { sensitivity: "base" }));
    const parishSelect = $("parish");
    if (parishSelect) {
      parishSelect.innerHTML =
        '<option value="">Choose Parish</option>' +
        parishes.map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join("");
    }
  } catch (err) {
    showError(err.message || "Could not load parishes.");
  }

  $("competitionType")?.addEventListener("change", loadSelectedTeam);
  $("parish")?.addEventListener("change", loadSelectedTeam);
  $("saveTeamMeta")?.addEventListener("click", saveTeamMeta);
  $("addPlayer")?.addEventListener("click", addPlayerToRoster);
  $("teamsOverviewFilter")?.addEventListener("change", (e) => loadTeamsOverview(e.target.value));
  $("awardCertificatesBtn")?.addEventListener("click", awardChampionCertificates);
  $("refreshParishes")?.addEventListener("click", loadParishesOverview);

  // Repair missing parish teams before rendering counts and roster controls.
  // The endpoint is idempotent and preserves existing roster/team details.
  try {
    const provisioned = await apiFetch("/sports/teams/ensure", { method: "POST" });
    console.info("Sports parish teams ready:", provisioned);
  } catch (err) {
    showError(err.message || "Could not prepare parish sports teams.");
  }

  await loadTeamsOverview();
  await loadParishesOverview();
  await loadSportsDashboardStats();
}

async function loadParishesOverview() {
  const tbody = $("parishesTable");
  if (!tbody) return;
  try {
    const { items } = await apiFetch("/structure/parishes/overview");
    const participatingParishIds = new Set([1, 2, 4, 6, 7, 8, 9, 10, 11, 14, 15]);
    const sportsParishes = items.filter((p) => participatingParishIds.has(Number(p.id))).sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "en", { sensitivity: "base" }));
    if (!sportsParishes.length) {
      tbody.innerHTML = `<tr><td colspan="11">No parishes found.</td></tr>`;
      return;
    }
    tbody.innerHTML = sportsParishes
      .map(
        (p) => `
        <tr data-id="${p.id}">
          <td>${escapeHtml(p.Presbytery?.name || "-")}</td>
          <td>
            <input type="text" class="parish-name-input" data-id="${p.id}" value="${escapeHtml(p.name)}" style="width:100%;padding:6px 10px;border:1px solid #ddd;border-radius:8px;">
          </td>
          <td>${p.churchCount}</td>
          <td>${p.participantCount}</td>
          <td>${p.teamCount}</td>
          <td>${p.standing.played}</td>
          <td>${p.standing.won}</td>
          <td>${p.standing.drawn}</td>
          <td>${p.standing.lost}</td>
          <td><strong>${p.standing.points}</strong></td>
          <td><button class="btn btn-sm btn-primary" data-action="save-parish" data-id="${p.id}">Save</button></td>
        </tr>`
      )
      .join("");

    tbody.querySelectorAll('[data-action="save-parish"]').forEach((btn) =>
      btn.addEventListener("click", () => saveParishName(btn.dataset.id))
    );
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="11">Could not load parishes.</td></tr>`;
    showError(err.message || "Could not load parishes.");
  }
}

async function saveParishName(id) {
  const input = document.querySelector(`.parish-name-input[data-id="${id}"]`);
  const name = input?.value.trim();
  if (!name) { showError("Parish name can't be empty."); return; }
  try {
    await apiFetch(`/structure/parishes/${id}`, { method: "PATCH", body: { name } });
    showSuccess("Parish updated — this now reflects in registration, profiles, and team names.");
    await loadParishesOverview();
    const parishSelect = $("parish");
    if (parishSelect) {
      const { items } = await apiFetch("/structure/parishes");
      const participatingParishIds = new Set([1, 2, 4, 6, 7, 8, 9, 10, 11, 14, 15]);
      const current = parishSelect.value;
      parishSelect.innerHTML =
        '<option value="">Choose Parish</option>' +
        items.filter((p) => participatingParishIds.has(Number(p.id)))
          .map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join("");
      parishSelect.value = current;
    }
    await loadTeamsOverview($("teamsOverviewFilter")?.value);
  } catch (err) {
    showError(err.message || "Could not update this parish.");
  }
}

async function loadSelectedTeam() {
  const category = $("competitionType")?.value;
  const parishId = $("parish")?.value;
  const panel = $("teamRosterPanel");

  if (!category || !parishId) {
    if (panel) panel.style.display = "none";
    currentTeam = null;
    return;
  }

  try {
    const { teams } = await apiFetch(`/sports/teams?category=${encodeURIComponent(category)}&parishId=${parishId}`);
    const team = teams[0];
    if (!team) {
      showError("No team exists yet for this parish and competition — ask a super admin to seed it.");
      if (panel) panel.style.display = "none";
      currentTeam = null;
      return;
    }
    currentTeam = team;
    if (panel) panel.style.display = "";
    setText("rosterTeamName", team.name);
    setValue("coachName", team.coachName || "");
    setValue("chairpersonName", team.chairpersonName || "");
    setValue("chairpersonPhone", team.chairpersonPhone || "");
    await loadRoster();
    await loadPlayerPicker(parishId);
  } catch (err) {
    showError(err.message || "Could not load this team.");
  }
}

function setText(id, value) {
  const el = $(id);
  if (el) el.textContent = value;
}

function setValue(id, value) {
  const el = $(id);
  if (el) el.value = value;
}

async function loadRoster() {
  if (!currentTeam) return;
  try {
    const { members } = await apiFetch(`/sports/teams/${currentTeam.id}/members`);
    currentMembers = members;
    setText("rosterMemberCount", `${members.length} player${members.length === 1 ? "" : "s"}`);
    renderPlayersTable(members);
  } catch (err) {
    showError(err.message || "Could not load the roster.");
  }
}

function renderPlayersTable(members) {
  const tbody = $("playersTableBody");
  if (!tbody) return;

  if (!members.length) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="8">No players added.</td></tr>`;
    return;
  }

  const alphabeticalMembers = [...members].sort((a, b) => String(a.user?.fullName || "").localeCompare(String(b.user?.fullName || ""), "en", { sensitivity: "base" }));
  tbody.innerHTML = alphabeticalMembers
    .map(
      (m, i) => `
      <tr data-user="${m.user.id}">
        <td>${i + 1}</td>
        <td>${escapeHtml(m.user.fullName)}</td>
        <td>${escapeHtml(m.user.gender || "-")}</td>
        <td>${escapeHtml(m.position || "-")}</td>
        <td>${m.jerseyNumber ?? "-"}</td>        <td><button class="btn btn-sm ${m.isCaptain ? "btn-primary" : "btn-outline"}" data-action="captain" data-user="${m.user.id}">${m.isCaptain ? "Captain" : "Make captain"}</button></td>
        <td><button class="btn btn-sm ${m.isEligible ? "btn-outline" : "btn-warning"}" data-action="eligible" data-user="${m.user.id}">${m.isEligible ? "Eligible" : "Ineligible"}</button></td>
        <td><button class="btn btn-sm btn-danger" data-action="remove" data-user="${m.user.id}"><i class="fa-solid fa-trash"></i></button></td>
      </tr>`
    )
    .join("");

  tbody.querySelectorAll('[data-action="captain"]').forEach((btn) =>
    btn.addEventListener("click", () => toggleCaptain(btn.dataset.user))
  );
  tbody.querySelectorAll('[data-action="eligible"]').forEach((btn) =>
    btn.addEventListener("click", () => toggleEligible(btn.dataset.user))
  );
  tbody.querySelectorAll('[data-action="remove"]').forEach((btn) =>
    btn.addEventListener("click", () => removePlayer(btn.dataset.user))
  );
}

async function loadPlayerPicker(parishId) {
  const picker = $("playerPicker");
  if (!picker) return;
  try {
    const { items } = await apiFetch(`/admin/participants?parishId=${parishId}&pageSize=100`);
    const onTeam = new Set(currentMembers.map((m) => m.user.id));
    const available = items.filter((u) => !onTeam.has(u.id)).sort((a, b) => String(a.fullName || "").localeCompare(String(b.fullName || ""), "en", { sensitivity: "base" }));
    picker.innerHTML =
      '<option value="">Select a participant…</option>' +
      available.map((u) => `<option value="${u.id}">${escapeHtml(u.fullName)}</option>`).join("");
  } catch (err) {
    showError(err.message || "Could not load participants for this parish.");
  }
}

async function saveTeamMeta() {
  if (!currentTeam) return;
  try {
    await apiFetch(`/sports/teams/${currentTeam.id}`, {
      method: "PATCH",
      body: {
        coachName: $("coachName")?.value || undefined,
        chairpersonName: $("chairpersonName")?.value || undefined,
        chairpersonPhone: $("chairpersonPhone")?.value || undefined,
      },
    });
    showSuccess("Team details saved.");
  } catch (err) {
    showError(err.message || "Could not save team details.");
  }
}

async function addPlayerToRoster() {
  if (!currentTeam) return;
  const userId = $("playerPicker")?.value;
  if (!userId) {
    showError("Choose a participant to add.");
    return;
  }
  const jersey = $("playerJersey")?.value;
  try {
    await apiFetch(`/sports/teams/${currentTeam.id}/members`, {
      method: "POST",
      body: {
        userId,
        position: $("playerPosition")?.value || undefined,
        jerseyNumber: jersey ? parseInt(jersey, 10) : undefined,
      },
    });
    showSuccess("Player added to the roster.");
    setValue("playerPosition", "");
    setValue("playerJersey", "");
    await loadRoster();
    await loadPlayerPicker($("parish")?.value);
    await loadTeamsOverview($("teamsOverviewFilter")?.value);
  } catch (err) {
    showError(err.message || "Could not add this player.");
  }
}

async function toggleCaptain(userId) {
  if (!currentTeam) return;
  const member = currentMembers.find((m) => m.user.id === userId);
  if (!member) return;
  try {
    const previousCaptain = currentMembers.find((m) => m.isCaptain && m.user.id !== userId);
    if (previousCaptain) {
      await apiFetch(`/sports/teams/${currentTeam.id}/members/${previousCaptain.user.id}`, {
        method: "PATCH",
        body: { isCaptain: false },
      });
    }
    await apiFetch(`/sports/teams/${currentTeam.id}/members/${userId}`, {
      method: "PATCH",
      body: { isCaptain: !member.isCaptain },
    });
    await loadRoster();
  } catch (err) {
    showError(err.message || "Could not update captain.");
  }
}

async function toggleEligible(userId) {
  if (!currentTeam) return;
  const member = currentMembers.find((m) => m.user.id === userId);
  if (!member) return;
  try {
    await apiFetch(`/sports/teams/${currentTeam.id}/members/${userId}`, {
      method: "PATCH",
      body: { isEligible: !member.isEligible },
    });
    await loadRoster();
  } catch (err) {
    showError(err.message || "Could not update eligibility.");
  }
}

async function removePlayer(userId) {
  if (!currentTeam) return;
  if (!confirm("Remove this player from the team?")) return;
  try {
    await apiFetch(`/sports/teams/${currentTeam.id}/members/${userId}`, { method: "DELETE" });
    showSuccess("Player removed.");
    await loadRoster();
    await loadPlayerPicker($("parish")?.value);
    await loadTeamsOverview($("teamsOverviewFilter")?.value);
    await loadSportsDashboardStats();
  } catch (err) {
    showError(err.message || "Could not remove this player.");
  }
}

async function loadTeamsOverview(category) {
  const tbody = $("registeredTeamsTable");
  if (!tbody) return;
  try {
    const { teams } = await apiFetch(category ? `/sports/teams?category=${encodeURIComponent(category)}` : "/sports/teams");
    if (!teams.length) {
      tbody.innerHTML = `<tr><td colspan="6">No teams found.</td></tr>`;
      return;
    }

    const champions = await computeChampions();

    const alphabeticalTeams = [...teams].sort((a, b) => String(a.category || "").localeCompare(String(b.category || ""), "en", { sensitivity: "base" }) || String(a.Parish?.name || a.name || "").localeCompare(String(b.Parish?.name || b.name || ""), "en", { sensitivity: "base" }));
    tbody.innerHTML = alphabeticalTeams
      .map((t) => {
        const isChampion = champions[t.category] === t.name;
        return `
        <tr${isChampion ? ' style="background:#fff8e6;"' : ""}>
          <td>${escapeHtml(t.category)}</td>
          <td>${escapeHtml(t.Parish?.name || "-")}</td>
          <td>${escapeHtml(t.name)}</td>
          <td>${t.memberCount}</td>
          <td>${isChampion ? '<span class="status success"><i class="fa-solid fa-trophy"></i> Champion</span>' : "-"}</td>
          <td><button class="btn btn-sm btn-outline" data-action="open" data-category="${escapeHtml(t.category)}" data-parish="${t.parishId}">Open roster</button></td>
        </tr>`;
      })
      .join("");

    tbody.querySelectorAll('[data-action="open"]').forEach((btn) =>
      btn.addEventListener("click", () => {
        setValue("competitionType", btn.dataset.category);
        setValue("parish", btn.dataset.parish);
        loadSelectedTeam();
        $("teamRosterPanel")?.scrollIntoView({ behavior: "smooth", block: "start" });
      })
    );

    const summary = $("championsSummary");
    if (summary) {
      const entries = Object.entries(champions);
      summary.innerHTML = entries.length
        ? entries.map(([cat, team]) => `<span class="status success"><i class="fa-solid fa-trophy"></i> ${escapeHtml(cat)}: ${escapeHtml(team)}</span>`).join(" ")
        : '<span style="color:#888;">No champions decided yet — play group-stage or final fixtures to see standings here.</span>';
    }
  } catch (err) {
    showError(err.message || "Could not load teams.");
  }
}

// Mirrors the exact winner-determination logic the backend uses for
// certificate generation (bracket FINAL result, falling back to
// group-stage points leader), so the badge shown here always matches who
// actually gets awarded a certificate — one real, connected source of truth.
async function computeChampions() {
  try {
    const { events } = await apiFetch("/sports");
    const champions = {};
    for (const category of ["Football", "Volleyball"]) {
      const categoryEvents = events.filter((e) => e.category === category);
      const final = categoryEvents.find((e) => e.bracketSlot === "FINAL" && e.status === "COMPLETED");
      if (final && final.scoreHome != null && final.scoreAway != null && final.scoreHome !== final.scoreAway) {
        champions[category] = final.scoreHome > final.scoreAway ? final.teamHome : final.teamAway;
        continue;
      }
      const groupResults = categoryEvents.filter((e) => e.round === "GROUP" && e.status === "COMPLETED" && e.teamHome && e.teamAway);
      const table = new Map();
      const ensure = (name) => {
        if (!table.has(name)) table.set(name, 0);
        return name;
      };
      for (const e of groupResults) {
        ensure(e.teamHome);
        ensure(e.teamAway);
        if (e.scoreHome > e.scoreAway) table.set(e.teamHome, table.get(e.teamHome) + 3);
        else if (e.scoreAway > e.scoreHome) table.set(e.teamAway, table.get(e.teamAway) + 3);
        else { table.set(e.teamHome, table.get(e.teamHome) + 1); table.set(e.teamAway, table.get(e.teamAway) + 1); }
      }
      if (table.size) {
        const ranked = [...table.entries()].sort((a, b) => b[1] - a[1]);
        champions[category] = ranked[0][0];
      }
    }
    return champions;
  } catch {
    return {};
  }
}

async function awardChampionCertificates() {
  const btn = $("awardCertificatesBtn");
  const original = btn?.innerHTML;
  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Awarding…'; }
  try {
    const result = await apiFetch("/certificates/generate", { method: "POST", body: { type: "SPORTS_WINNER" } });
    showSuccess(
      result.teamsAwarded
        ? `${result.issued} new certificate(s) issued to members of ${result.teamsAwarded} winning team(s).`
        : "No completed fixtures yet — nothing to award."
    );
  } catch (err) {
    showError(err.message || "Could not award certificates.");
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = original; }
  }
}


async function loadEvents(category) {
  try {
    const { events } = await apiFetch(category ? `/sports?category=${encodeURIComponent(category)}` : "/sports");
    allEventsCache = events;
    renderFixturesTable(events);
    renderStandings(events);
  } catch (err) {
    showError(err.message || "Could not load sports events.");
  }
}

function renderFixturesTable(events) {
  const query = ($("sportsSearch")?.value || "").trim().toLocaleLowerCase();
  const matchesQuery = (e) => !query || [e.category, e.name, e.teamHome, e.teamAway, e.venue, e.status, e.group, e.round]    .filter(Boolean).join(" ").toLocaleLowerCase().includes(query);
  const visibleEvents = events.filter(matchesQuery);
  const categoryKey = (event) => String(event.category || "").trim().toLocaleLowerCase();
  const footballEvents = visibleEvents.filter((e) => categoryKey(e).includes("football"));
  const volleyballEvents = visibleEvents.filter((e) => categoryKey(e).includes("volleyball"));

  // Render the master timeline and each competition table independently.
  // Previously the first existing table (masterTimeline) was selected and
  // the function returned after filling it, leaving Football Fixtures empty.
  const renderMaster = (table) => {
    if (!table) return;
    const tbody = table.tagName === "TABLE" ? table.querySelector("tbody") || table : table;
    if (!visibleEvents.length) {
      tbody.innerHTML = `<tr><td colspan="7">${query ? "No fixtures match your search." : "No fixtures scheduled yet."}</td></tr>`;
      return;
    }
    tbody.innerHTML = visibleEvents.map((e) => `
      <tr data-id="${e.id}">
        <td>${formatDateTime(e.startsAt)}${e.category === "Volleyball" && /immediately after (Match \d+)/i.test(e.name || "") ? " · After previous match" : ""}</td>
        <td>${escapeHtml(e.category)}</td>
        <td>${escapeHtml(e.teamHome || "TBD")} vs ${escapeHtml(e.teamAway || "TBD")}</td>
        <td>${escapeHtml(e.venue || "-")}</td>
        <td>${e.scoreHome ?? "-"} : ${e.scoreAway ?? "-"}</td>
        <td>${escapeHtml(e.status || "SCHEDULED")}</td>
        <td><button class="btn btn-sm btn-outline" data-action="edit" data-id="${e.id}">Edit</button></td>
      </tr>`).join("");
    wireEditButtons(tbody, visibleEvents);
  };

  const renderCompetition = (table, fixtures) => {
    if (!table) return;
    const tbody = table.tagName === "TABLE" ? table.querySelector("tbody") || table : table;
    if (!fixtures.length) {
      const competitionName = table.id.startsWith("football") ? "football" : "volleyball";
      tbody.innerHTML = `<tr><td colspan="9">${query ? "No fixtures match your search." : `No ${competitionName} fixtures found in the database.`}</td></tr>`;
      return;
    }
    tbody.innerHTML = fixtures.map((e) => `
      <tr data-id="${e.id}">
        <td>${e.startsAt ? new Date(e.startsAt).toLocaleDateString("en-KE") : "-"}</td>
        <td>${e.category === "Volleyball" && e.name?.match(/immediately after (Match \d+)/i) ? `After ${e.name.match(/immediately after (Match \d+)/i)[1]}` : e.startsAt ? new Date(e.startsAt).toLocaleTimeString("en-KE", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" }) : "-"}</td>
        <td>${escapeHtml(e.teamHome || "TBD")}</td>
        <td>${e.scoreHome ?? "-"} : ${e.scoreAway ?? "-"}</td>
        <td>${escapeHtml(e.teamAway || "TBD")}</td>
        <td>${escapeHtml(e.venue || "-")}</td>
        <td>${escapeHtml(e.referee || "-")}</td>
        <td>${escapeHtml(e.status || "SCHEDULED")}</td>
        <td><button class="btn btn-sm btn-outline" data-action="edit" data-id="${e.id}">Edit</button></td>
      </tr>`).join("");
    wireEditButtons(tbody, fixtures);
  };

  renderMaster($("masterTimeline") || $("fixturesTable"));
  renderCompetition($("footballFixturesTable"), footballEvents);
  renderCompetition($("volleyballFixturesTable"), volleyballEvents);

  const fixtureSelect = $("footballFixtureSelect");
  if (fixtureSelect) {
    const selected = fixtureSelect.value;
    fixtureSelect.innerHTML = '<option value="">Select Fixture</option>' + footballEvents
      .map((e) => `<option value="${escapeHtml(e.id)}">${escapeHtml(e.teamHome || "TBD")} vs ${escapeHtml(e.teamAway || "TBD")} — ${e.startsAt ? new Date(e.startsAt).toLocaleDateString("en-KE", { timeZone: "Africa/Nairobi" }) : "Date TBD"}</option>`)
      .join("");
    if (footballEvents.some((e) => String(e.id) === selected)) fixtureSelect.value = selected;
  }
}

function wireEditButtons(tbody, fixtures) {
  tbody.querySelectorAll('[data-action="edit"]').forEach((btn) =>
    btn.addEventListener("click", () => openEditFixtureModal(fixtures.find((e) => String(e.id) === btn.dataset.id)))
  );
}

function renderStandings(events) {
  const table = $("standingsTable") || $("footballStandingsTable") || $("volleyballStandingsTable");
  if (!table) return;
  const tbody = table.tagName === "TABLE" ? table.querySelector("tbody") || table : table;

  const teams = new Map();
  for (const e of events.filter((e) => e.status === "COMPLETED")) {
    for (const [team, scored, conceded] of [
      [e.teamHome, e.scoreHome, e.scoreAway],
      [e.teamAway, e.scoreAway, e.scoreHome],
    ]) {
      if (!team) continue;
      const row = teams.get(team) || { team, played: 0, points: 0, scored: 0, conceded: 0 };
      row.played += 1;
      row.scored += scored ?? 0;
      row.conceded += conceded ?? 0;
      if (scored > conceded) row.points += 3;
      else if (scored === conceded) row.points += 1;
      teams.set(team, row);
    }
  }

  const ranked = [...teams.values()].sort((a, b) => b.points - a.points || b.scored - b.conceded - (a.scored - a.conceded));
  tbody.innerHTML = ranked
    .map(
      (r, i) => `<tr><td>${i + 1}</td><td>${escapeHtml(r.team)}</td><td>${r.played}</td><td>${r.points}</td><td>${r.scored - r.conceded}</td></tr>`
    )
    .join("");
}

/* ==========================================================
   EDIT FIXTURE MODAL
   ========================================================== */

let editingFixtureId = null;

async function openEditFixtureModal(event) {
  if (!event) return;
  editingFixtureId = event.id;

  const capitalize = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
  try {
    const { teams } = await apiFetch(`/sports/teams?category=${encodeURIComponent(event.category)}`);
    const options = teams.map((t) => `<option value="${escapeHtml(t.name)}">${escapeHtml(t.name)}</option>`).join("");
    const home = $("editFixtureHome");
    const away = $("editFixtureAway");
    if (home) home.innerHTML = `<option value="">Select home team</option>${options}`;
    if (away) away.innerHTML = `<option value="">Select away team</option>${options}`;
  } catch {
    showError("Could not load teams for this competition.");
  }

  setValue("editFixtureHome", event.teamHome || "");
  setValue("editFixtureAway", event.teamAway || "");
  const start = event.startsAt ? new Date(event.startsAt) : null;
  setValue("editFixtureDate", start ? start.toISOString().slice(0, 10) : "");
  setValue("editFixtureTime", start ? start.toTimeString().slice(0, 5) : "");
  setValue("editFixtureVenue", event.venue || "");
  setValue("editFixtureGender", event.category === "Volleyball" ? "FEMALE" : (event.gender || "MIXED"));
  setValue("editFixtureRound", event.round || "");
  setValue("editFixtureGroup", event.group || "");
  setValue("editFixtureBracketSlot", event.bracketSlot || "");
  setValue("editFixtureStatus", event.status || "SCHEDULED");
  setValue("editFixtureScoreHome", event.scoreHome ?? "");
  setValue("editFixtureScoreAway", event.scoreAway ?? "");
  toggleEditRoundFields();

  $("editFixtureModal")?.classList.remove("hidden");
}

function closeEditFixtureModal() {
  $("editFixtureModal")?.classList.add("hidden");
  editingFixtureId = null;
}

function toggleEditRoundFields() {
  const round = $("editFixtureRound")?.value;
  const groupWrap = $("editFixtureGroupWrap");
  const bracketWrap = $("editFixtureBracketWrap");
  if (groupWrap) groupWrap.style.display = round === "GROUP" ? "" : "none";
  if (bracketWrap) bracketWrap.style.display = ["QUARTER", "SEMI", "FINAL"].includes(round) ? "" : "none";
}

function wireEditFixtureModal() {
  $("editFixtureRound")?.addEventListener("change", toggleEditRoundFields);
  $("cancelEditFixture")?.addEventListener("click", closeEditFixtureModal);
  $("editFixtureModal")?.addEventListener("click", (e) => {
    if (e.target.id === "editFixtureModal") closeEditFixtureModal();
  });

  $("saveEditFixture")?.addEventListener("click", async () => {
    if (!editingFixtureId) return;
    const round = $("editFixtureRound")?.value || undefined;
    const home = $("editFixtureHome")?.value;
    const away = $("editFixtureAway")?.value;
    const scoreHomeVal = $("editFixtureScoreHome")?.value;
    const scoreAwayVal = $("editFixtureScoreAway")?.value;
    const date = $("editFixtureDate")?.value;
    const time = $("editFixtureTime")?.value || "09:00";

    try {
      await apiFetch(`/sports/${editingFixtureId}`, {
        method: "PATCH",
        body: {
          teamHome: home || undefined,
          teamAway: away || undefined,
          venue: $("editFixtureVenue")?.value || undefined,
          gender: $("editFixtureGender")?.value || undefined,
          startsAt: date ? new Date(`${date}T${time}`).toISOString() : undefined,
          round,
          group: round === "GROUP" ? $("editFixtureGroup")?.value || undefined : undefined,
          bracketSlot: ["QUARTER", "SEMI", "FINAL"].includes(round) ? $("editFixtureBracketSlot")?.value || undefined : undefined,
          status: $("editFixtureStatus")?.value || undefined,
          scoreHome: scoreHomeVal === "" ? undefined : parseInt(scoreHomeVal, 10),
          scoreAway: scoreAwayVal === "" ? undefined : parseInt(scoreAwayVal, 10),
        },
      });
      showSuccess("Fixture updated.");
      closeEditFixtureModal();
      await loadEvents();
      await loadTeamsOverview($("teamsOverviewFilter")?.value);
    } catch (err) {
      showError(err.message || "Could not update fixture.");
    }
  });

  $("deleteFixtureBtn")?.addEventListener("click", async () => {
    if (!editingFixtureId) return;
    if (!confirm("Delete this fixture? This can't be undone.")) return;
    try {
      await apiFetch(`/sports/${editingFixtureId}`, { method: "DELETE" });
      showSuccess("Fixture deleted.");
      closeEditFixtureModal();
      await loadEvents();
    } catch (err) {
      showError(err.message || "Could not delete fixture.");
    }
  });
}

function wireFixtureForm() {
  const categorySelect = $("fixtureCompetition");
  const roundSelect = $("fixtureRound");

  const capitalize = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

  async function populateTeamSelects() {
    const category = capitalize(categorySelect?.value);
    if (!category) return;
    try {
      const { teams } = await apiFetch(`/sports/teams?category=${encodeURIComponent(category)}`);
      const options = teams.map((t) => `<option value="${escapeHtml(t.name)}">${escapeHtml(t.name)}</option>`).join("");
      const home = $("fixtureHome");
      const away = $("fixtureAway");
      if (home) home.innerHTML = `<option value="">Select home team</option>${options}`;
      if (away) away.innerHTML = `<option value="">Select away team</option>${options}`;
    } catch (err) {
      showError(err.message || "Could not load teams for this competition.");
    }
  }

  function toggleRoundFields() {
    const round = roundSelect?.value;
    const groupWrap = $("fixtureGroupWrap");
    const bracketWrap = $("fixtureBracketSlotWrap");
    if (groupWrap) groupWrap.style.display = round === "GROUP" ? "" : "none";
    if (bracketWrap) bracketWrap.style.display = ["QUARTER", "SEMI", "FINAL"].includes(round) ? "" : "none";
  }

  categorySelect?.addEventListener("change", () => {
    if (categorySelect.value.toLowerCase() === "volleyball") setValue("fixtureGender", "FEMALE");
    populateTeamSelects();
  });
  roundSelect?.addEventListener("change", toggleRoundFields);
  populateTeamSelects();
  toggleRoundFields();

  $("fixtureForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();    const home = $("fixtureHome")?.value;
    const away = $("fixtureAway")?.value;
    const round = roundSelect?.value || undefined;
    try {
      await apiFetch("/sports", {
        method: "POST",
        body: {
          name: home && away ? `${home} vs ${away}` : capitalize(categorySelect?.value) || "Fixture",
          category: capitalize(categorySelect?.value) || "Football",
          gender: categorySelect?.value.toLowerCase() === "volleyball" ? "FEMALE" : ($("fixtureGender")?.value || "MIXED"),
          venue: $("fixtureVenue")?.value || "TBD",
          startsAt: new Date(`${$("fixtureDate")?.value}T${$("fixtureTime")?.value || "09:00"}`).toISOString(),
          teamHome: home || undefined,
          teamAway: away || undefined,
          round,
          group: round === "GROUP" ? $("fixtureGroup")?.value || undefined : undefined,
          bracketSlot: ["QUARTER", "SEMI", "FINAL"].includes(round) ? $("fixtureBracketSlot")?.value || undefined : undefined,
        },
      });
      showSuccess("Fixture created.");
      e.target.reset();
      toggleRoundFields();
      await loadEvents();
      await loadTeamsOverview($("teamsOverviewFilter")?.value);
    } catch (err) {
      showError(err.message || "Could not create fixture.");
    }
  });
}


function csvCell(value) {
  const text = String(value ?? "");
  return `"${text.replace(/"/g, '""')}"`;
}

function downloadCsv(filename, rows) {
  if (rows.length <= 1) {
    showError("There is no data to export yet.");
    return;
  }
  const csv = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
  const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function exportFixtureResults(categories) {
  const selected = allEventsCache.filter((event) => categories.includes(event.category));
  const rows = [["Date", "Time", "Competition", "Round", "Group", "Home / Performance", "Away", "Home Score", "Away Score", "Venue", "Status"]];
  for (const event of selected) {
    const date = event.startsAt ? new Date(event.startsAt) : null;
    rows.push([
      date ? date.toLocaleDateString("en-KE") : "",
      date ? date.toLocaleTimeString("en-KE", { hour: "2-digit", minute: "2-digit" }) : "",
      event.category, event.round, event.group, event.teamHome, event.teamAway,
      event.scoreHome, event.scoreAway, event.venue, event.status,
    ]);
  }
  const suffix = categories.length === 1 ? categories[0].toLowerCase().replace(/\s+/g, "-") : "all";
  downloadCsv(`y-summit-fixtures-results-${suffix}.csv`, rows);
}

async function exportTeamLists() {
  try {
    const { teams } = await apiFetch("/sports/teams");
    const rosters = await Promise.all(teams.map(async (team) => {
      const { members } = await apiFetch(`/sports/teams/${team.id}/members`);
      return { team, members };
    }));
    const rows = [["Competition", "Team", "Parish", "Coach", "Chairperson", "Member", "Gender", "Date of Birth", "Position", "Jersey Number", "Captain"]];
    for (const { team, members } of rosters) {
      if (!members.length) {
        rows.push([team.category, team.name, team.Parish?.name, team.coachName, team.chairpersonName, "", "", "", "", "", ""]);
        continue;
      }
      for (const entry of members) rows.push([
        team.category, team.name, team.Parish?.name, team.coachName, team.chairpersonName,
        entry.user?.fullName, entry.user?.gender, entry.user?.dateOfBirth,
        entry.position, entry.jerseyNumber, entry.isCaptain ? "Yes" : "No",
      ]);
    }
    downloadCsv("y-summit-team-lists-and-rosters.csv", rows);
  } catch (err) {
    showError(err.message || "Could not export team lists.");
  }
}

async function exportStandingsCsv() {
  try {
    const { groups } = await apiFetch("/sports/groups");
    const rows = [["Competition", "Group", "Type", "Rank", "Team / Performance", "Played", "Won", "Drawn", "Lost", "Goals For", "Goals Against", "Goal Difference", "Points", "Average Score"]];
    for (const group of groups) {
      group.teams.forEach((team, index) => rows.push([
        group.category, group.group, group.type, index + 1, team.team,
        team.played, team.won, team.drawn, team.lost, team.gf, team.ga, team.gd, team.points, team.average,
      ]));
    }
    downloadCsv("y-summit-standings-results.csv", rows);
  } catch (err) {
    showError(err.message || "Could not export standings.");
  }
}


function exportPrayerListTemplate() {
  downloadCsv("y-summit-prayer-list-template.csv", [[
    "Date", "Time", "Prayer Leader", "Presbytery", "Parish", "Church",
    "Prayer Focus", "Notes", "Status",
  ], ["", "", "", "", "", "", "", "", ""]]);
}

function wireReportExports() {
  $("exportFootball")?.addEventListener("click", () => exportFixtureResults(["Football"]));
  $("exportVolleyball")?.addEventListener("click", () => exportFixtureResults(["Volleyball"]));
  $("exportAll")?.addEventListener("click", () => exportFixtureResults([...new Set(allEventsCache.map((event) => event.category))]));
  $("exportTeams")?.addEventListener("click", exportTeamLists);
  $("exportStandings")?.addEventListener("click", exportStandingsCsv);
  $("exportPrayerTemplate")?.addEventListener("click", exportPrayerListTemplate);
}



/* ==========================================================
   LIVE SPORTS DASHBOARD SUMMARY
   Pull the real team rosters and fixture records from the API.
   These cards previously retained their HTML defaults (zero).
   ========================================================== */
async function loadSportsDashboardStats() {
  try {
    const [{ teams }, { events }] = await Promise.all([apiFetch("/sports/teams"), apiFetch("/sports")]);
    const participatingTeams = teams.filter((team) => ["Football", "Volleyball"].includes(team.category));
    if ($("totalSportsTeams")) $("totalSportsTeams").textContent = participatingTeams.length.toLocaleString("en-KE");
    for (const [id, category] of Object.entries({ footballTeams: "Football", volleyballTeams: "Volleyball" })) {
      const element = $(id); if (element) element.textContent = participatingTeams.filter((team) => team.category === category).length.toLocaleString("en-KE");
    }
    const playerIds = new Set(); let rosterSlots = 0; let hasMemberIds = false;
    for (const team of participatingTeams) {
      const members = Array.isArray(team.members) ? team.members : [];
      rosterSlots += Number(team.memberCount) || members.length;
      for (const member of members) { const id = member.userId || member.user?.id; if (id) { hasMemberIds = true; playerIds.add(String(id)); } }
    }
    if ($("registeredPlayers")) $("registeredPlayers").textContent = (hasMemberIds ? playerIds.size : rosterSlots).toLocaleString("en-KE");
    const now = new Date(), fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit" });
    const localDate = fmt.format(now);
    const todays = events.filter((e) => e.startsAt && fmt.format(new Date(e.startsAt)) === localDate).length;
    if ($("todaysFixtures")) $("todaysFixtures").textContent = todays.toLocaleString("en-KE");
    if ($("completedMatches")) $("completedMatches").textContent = events.filter((e) => e.status === "COMPLETED").length.toLocaleString("en-KE");
    renderOverviewTeams(participatingTeams); renderOverviewFixtures(events);
  } catch (err) {
    console.error("Sports dashboard summary could not refresh:", err);
    if ($("overviewTeamsTable")) $("overviewTeamsTable").innerHTML = '<tr><td colspan="4">Could not load teams. Use Refresh to try again.</td></tr>';
    if ($("overviewFixturesTable")) $("overviewFixturesTable").innerHTML = '<tr><td colspan="9">Could not load fixtures. Use Refresh to try again.</td></tr>';
  }
}

function renderOverviewTeams(teams) {
  const tbody = $("overviewTeamsTable"); if (!tbody) return;
  const sorted = [...teams].sort((a,b) => a.category.localeCompare(b.category) || (a.Parish?.name || "").localeCompare(b.Parish?.name || ""));
  if ($("overviewTeamCount")) $("overviewTeamCount").textContent = `${sorted.length} teams from 11 parishes`;
  tbody.innerHTML = sorted.length ? sorted.map((t) => `<tr><td>${escapeHtml(t.category === "Football" ? "Boys’ Football" : "Girls’ Volleyball")}</td><td>${escapeHtml(t.Parish?.name || "—")}</td><td>${escapeHtml(t.name)}</td><td>${Number(t.memberCount || 0)}</td></tr>`).join("") : '<tr><td colspan="4">No participating teams found in the database.</td></tr>';
}

function renderOverviewFixtures(events) {
  const container = $("overviewFixturesTable"); if (!container) return;
  const visible = events.filter((e) => ["Football", "Volleyball"].includes(e.category)).sort((a,b) => new Date(a.startsAt || 0) - new Date(b.startsAt || 0));
  if ($("overviewFixtureCount")) $("overviewFixtureCount").textContent = `${visible.length} fixtures`;
  container.innerHTML = visible.length ? visible.map((e) => {
    const date = e.startsAt ? new Date(e.startsAt).toLocaleDateString("en-KE", { timeZone: "Africa/Nairobi", weekday: "short", day: "2-digit", month: "short", year: "numeric" }) : "Date TBD";
    const clockTime = e.startsAt ? new Date(e.startsAt).toLocaleTimeString("en-KE", { timeZone: "Africa/Nairobi", hour: "2-digit", minute: "2-digit" }) : "Time TBD";
    const sequence = e.category === "Volleyball" ? e.name?.match(/immediately after (Match \\d+)/i) : null;
    const time = sequence ? `After ${sequence[1]}` : clockTime;
    const score = e.scoreHome == null || e.scoreAway == null ? "VS" : `${e.scoreHome} – ${e.scoreAway}`;
    const status = e.status || "SCHEDULED";
    const statusClass = status === "COMPLETED" ? "completed" : status === "ONGOING" ? "live" : "upcoming";
    return `<article class="sports-match-card">
      <div class="sports-match-card__top"><span>${escapeHtml(e.category)}</span><span class="sports-match-status ${statusClass}">${escapeHtml(status)}</span></div>
      <div class="sports-match-card__teams"><strong>${escapeHtml((e.teamHome || "TBD").replace(/ (Football|Volleyball)$/i,""))}</strong><b>${score}</b><strong>${escapeHtml((e.teamAway || "TBD").replace(/ (Football|Volleyball)$/i,""))}</strong></div>
      <div class="sports-match-card__meta"><span><i class="fa-regular fa-calendar"></i> ${date}</span><span><i class="fa-regular fa-clock"></i> ${time}</span><span><i class="fa-solid fa-location-dot"></i> ${escapeHtml(e.venue || "Venue TBC")}</span></div>
    </article>`;
  }).join("") : '<p class="empty-state">No football or volleyball fixtures found.</p>';
}
