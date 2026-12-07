import { apiFetch, showError, showSuccess, escapeHtml, $ } from "./utils.js";

const HALF_MS = 25 * 60 * 1000;
let selectedId = "";
let clockState = null;
let tickHandle = null;

const formatClock = (ms) => {
  const total = Math.ceil(Math.max(0, ms) / 1000);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
};

export async function initLiveMatchControl() {
  const select = $("liveMatchSelect");
  if (!select) return;
  select.addEventListener("change", async () => {
    selectedId = select.value;
    await loadSelected();
  });
  $("liveMatchRefresh")?.addEventListener("click", loadFixtures);
  $("liveClockStart")?.addEventListener("click", () => clockAction("START"));
  $("liveClockPause")?.addEventListener("click", () => clockAction("PAUSE"));
  $("liveHalfTime")?.addEventListener("click", () => clockAction("HALF_TIME"));
  $("liveSecondHalf")?.addEventListener("click", () => clockAction("START_SECOND_HALF"));
  $("liveAddTime")?.addEventListener("click", () => {
    const minutes = Number($("liveAddedMinutes")?.value);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 30) return showError("Enter added time from 1 to 30 minutes.");
    clockAction("ADD_TIME", minutes);
  });
  $("liveFullTime")?.addEventListener("click", () => {
    if (confirm("End this match and save it as completed?")) clockAction("FULL_TIME");
  });
  $("liveSaveScore")?.addEventListener("click", saveScore);
  $("liveResetClock")?.addEventListener("click", () => {
    if (confirm("Reset the match clock to the start of the first half?")) clockAction("RESET");
  });
  await loadFixtures();
  tickHandle = window.setInterval(renderClock, 250);
}

async function loadFixtures() {
  try {
    const { events: allEvents } = await apiFetch("/sports");
    const events = allEvents.filter(e => ["Football", "Volleyball"].includes(e.category));
    const select = $("liveMatchSelect");
    if (!select) return;
    const previous = selectedId || select.value;
    select.innerHTML = '<option value="">Choose a football fixture…</option>' + events.map((e) =>
      `<option value="${escapeHtml(e.id)}">${escapeHtml(e.teamHome || "Home TBC")} vs ${escapeHtml(e.teamAway || "Away TBC")} · ${escapeHtml(e.status)}</option>`
    ).join("");
    if (events.some(e => e.id === previous)) select.value = previous;
    selectedId = select.value;
    if (selectedId) await loadSelected();
    else {
      clockState = null;
      $("liveClockDisplay").textContent = "25:00";
      $("liveMatchTeams").textContent = "Select a fixture to begin.";
    }
  } catch (err) { showError(err.message || "Could not fetch Y-Summit fixtures."); }
}

async function loadSelected() {
  if (!selectedId) return;
  try {
    const { events } = await apiFetch("/sports");
    const event = events.find(e => e.id === selectedId);
    if (!event) throw new Error("Fixture not found.");
    const football = event.category === "Football";
    $("liveClockPanel").style.display = football ? "" : "none";
    $("liveClockControls").style.display = football ? "" : "none";
    if (football) {
      const { clock } = await apiFetch(`/sports-clock/${selectedId}`);
      clockState = clock;
    } else {
      clockState = null;
      $("liveClockDisplay").textContent = "—";
      $("liveClockPeriod").textContent = "Volleyball is score-based";
      $("liveClockState").textContent = "NO MATCH TIMER";
    }
    $("liveMatchTeams").textContent = `${event.teamHome || "Home"}  vs  ${event.teamAway || "Away"}`;
    $("liveScoreHome").value = event.scoreHome ?? 0;
    $("liveScoreAway").value = event.scoreAway ?? 0;
    $("liveMatchStatus").textContent = event.status;
    if (football) renderClock();
  } catch (err) { showError(err.message || "Could not load match details."); }
}

async function clockAction(action, minutes) {
  if (!selectedId) return showError("Select a fixture first.");
  if (!clockState) return showError("The match timer is only available for football.");
  try {
    const result = await apiFetch(`/sports-clock/${selectedId}`, { method: "PATCH", body: { action, ...(minutes ? { minutes } : {}) } });
    clockState = result.clock;
    $("liveMatchStatus").textContent = result.event.status;
    renderClock();
    if (action === "FULL_TIME") showSuccess("Full-time saved. Result is now included in standings.");
    else showSuccess("Match clock updated.");
  } catch (err) { showError(err.message || "Could not update the match clock."); }
}

async function saveScore() {
  if (!selectedId) return showError("Select a fixture first.");
  const home = Number($("liveScoreHome").value);
  const away = Number($("liveScoreAway").value);
  if (!Number.isInteger(home) || home < 0 || !Number.isInteger(away) || away < 0) return showError("Scores must be zero or a positive whole number.");
  try {
    await apiFetch(`/sports/${selectedId}`, { method: "PATCH", body: { scoreHome: home, scoreAway: away } });
    showSuccess("Live score saved.");
    await loadFixtures();
  } catch (err) { showError(err.message || "Could not save score."); }
}

function renderClock() {
  if (!clockState) return;
  let ms = Number(clockState.remainingMs) || 0;
  if (clockState.runningSince) ms = Math.max(0, ms - (Date.now() - new Date(clockState.runningSince).getTime()));
  $("liveClockDisplay").textContent = formatClock(ms);
  const period = clockState.period === "SECOND_HALF" ? "Second half" : clockState.phase === "HALF_TIME" ? "Half-time" : clockState.phase === "FULL_TIME" ? "Full-time" : "First half";
  $("liveClockPeriod").textContent = period + (clockState.addedMinutes ? ` · +${clockState.addedMinutes} min added` : "");
  $("liveClockState").textContent = clockState.runningSince && ms > 0 ? "RUNNING" : clockState.phase.replaceAll("_", " ");
}
