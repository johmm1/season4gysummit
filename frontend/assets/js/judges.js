// Y-Summit Season 4 2026 — Judges platform (admin panel).
//
// Two views on one page, chosen by who signs in:
//   JUDGE                       -> mark Folk Song performances
//   SUPER_ADMIN/ADMIN/SPORTS_ADMIN -> create judges, see results and every judge's marks
import { requireSession, wireLogoutButton } from "./auth.js";
import { apiFetch, showError, showSuccess, escapeHtml, displayTime, $ } from "./utils.js";

const ADMINS = new Set(["SUPER_ADMIN", "ADMIN", "SPORTS_ADMIN"]);
const ROUND = { GROUP: "Heat", FINAL: "Grand Final" };

let user = null;
let performances = [];
let criteriaByCategory = {};
let maxMark = 10;

const user0 = await requireSession();
if (user0) {
  user = user0;
  wireLogoutButton();
  $("adminName").textContent = user.fullName || "Judge";
  $("adminRole").textContent = user.role === "JUDGE" ? "Judge" : "Organiser";
  if (user.role === "JUDGE") {
    const nav = document.querySelector(".sidebar nav");
    if (nav) nav.innerHTML = '<a href="judges.html" class="active" aria-current="page"><i class="fa-solid fa-star"></i> Judging</a>';
    await startJudgeView();
  }
  else if (ADMINS.has(user.role)) await startAdminView();
  else window.location.href = "../participant/dashboard.html";
}

function status(text, kind = "") {
  const el = $("judgesStatus");
  if (!el) return;
  el.textContent = text;
  el.style.color = kind === "error" ? "var(--danger)" : kind === "ok" ? "var(--success)" : "";
}

function dayLabel(date) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

/* ------------------------------ judge view ------------------------------ */

async function startJudgeView() {
  $("judgeView").hidden = false;
  $("judgesTitle").textContent = "Judging";
  $("judgesSubtitle").textContent = "Mark each performance on every criterion, from 0 to 10.";
  ["jfCategory", "jfDay", "jfStatus"].forEach((id) => $(id).addEventListener("change", renderJudgeList));
  await loadPerformances();
}

async function loadPerformances() {
  try {
    const data = await apiFetch("/judging/performances");
    performances = data.performances;
    criteriaByCategory = data.criteria;
    if (data.assignment?.category) { $("jfCategory").innerHTML = `<option value="${data.assignment.category}">${data.assignment.category}</option>`; $("jfCategory").disabled = true; $("judgesSubtitle").textContent = `Assigned to ${data.assignment.category}. You can adjudicate this competition across all parishes; the other competition is restricted.`; }
    maxMark = data.max || 10;
    const days = [...new Set(performances.map((p) => p.date))];
    $("jfDay").innerHTML = '<option value="">All days</option>' + days.map((d) => `<option value="${d}">${escapeHtml(dayLabel(d))}</option>`).join("");
    // Open on today's date if it is an event day, otherwise show everything.
    const today = new Date().toISOString().slice(0, 10);
    if (days.includes(today)) $("jfDay").value = today;
    renderJudgeList();
  } catch (err) {
    const msg = err.message || "Could not load performances.";
    showError(msg);
    $("judgeList").innerHTML = `<p class="judge-empty"><strong>The list could not be loaded.</strong><br>${escapeHtml(msg)}<br>Check your connection and refresh. If it keeps happening, tell the organisers.</p>`;
  }
}

function renderJudgeList() {
  const cat = $("jfCategory").value;
  const day = $("jfDay").value;
  const st = $("jfStatus").value;
  const list = performances.filter(
    (p) => (!cat || p.category === cat) && (!day || p.date === day) && (!st || (st === "done" ? p.myScore : !p.myScore))
  );
  const box = $("judgeList");
  if (!list.length) {
    box.innerHTML = !performances.length
      ? '<p class="judge-empty"><strong>There is nothing to judge yet.</strong><br>The organisers still need to publish the Folk Song timetable. Your performances will appear here as soon as they do — refresh this page then.</p>'
      : '<p class="judge-empty">No performances match these filters. Set Competition, Day and Marking status to <b>All</b> to see everything.</p>';
    return;
  }
  box.innerHTML = list.map(cardHtml).join("");
  box.querySelectorAll(".judge-card").forEach((card) => wireCard(card));
}

function cardHtml(p) {
  const criteria = criteriaByCategory[p.category] || [];
  const mine = p.myScore?.scores || {};
  const tag = `${p.category} · ${ROUND[p.round] || ""}${p.group ? " " + p.group : ""}`;
  const disabled = p.locked || !p.ready;
  const note = p.locked ? "Closed" : !p.ready ? "Finalist not decided yet" : p.myScore ? `Marked: ${p.myScore.total.toFixed(1)} / 100` : "Not marked";
  const inputs = criteria
    .map(
      (c) => `<label class="judge-field">
        <span>${escapeHtml(c.label)} <small>(${c.weight}%)</small></span>
        <input type="number" inputmode="decimal" min="0" max="${c.max}" step="0.5" data-key="${escapeHtml(c.key)}" value="${mine[c.key] ?? ""}" ${disabled ? "disabled" : ""}>
      </label>`
    )
    .join("");
  return `<article class="judge-card ${p.myScore ? "done" : ""}" data-id="${escapeHtml(p.id)}" data-category="${escapeHtml(p.category)}">
    <div class="judge-head">
      <div><strong>${escapeHtml(p.team || "To be decided")}</strong><br><small>${escapeHtml(tag)} · ${escapeHtml(dayLabel(p.date))} ${escapeHtml(displayTime(p.time))} · ${escapeHtml(p.venue || "")}</small></div>
      <span class="judge-note">${escapeHtml(note)}</span>
    </div>
    <div class="judge-fields">${inputs}</div>
    <textarea maxlength="500" placeholder="Comments (optional)" ${disabled ? "disabled" : ""}>${escapeHtml(p.myScore?.comments || "")}</textarea>
    <div class="judge-foot">
      <span class="judge-live">Total: <b>—</b> / 100</span>
      <button type="button" class="btn btn-primary btn-sm judge-save" ${disabled ? "disabled" : ""}><i class="fa-solid fa-floppy-disk"></i> ${p.myScore ? "Update marks" : "Submit marks"}</button>
    </div>
  </article>`;
}

function wireCard(card) {
  const category = card.dataset.category;
  const criteria = criteriaByCategory[category] || [];
  const live = card.querySelector(".judge-live b");
  const inputs = [...card.querySelectorAll("input[data-key]")];

  const recalc = () => {
    const filled = inputs.every((i) => i.value !== "" && Number.isFinite(Number(i.value)));
    if (!filled) { live.textContent = "—"; return; }
    const totalWeight = criteria.reduce((s, c) => s + c.weight, 0) || 100;
    const raw = criteria.reduce((s, c) => s + (Number(card.querySelector(`[data-key="${c.key}"]`).value) / maxMark) * c.weight, 0);
    live.textContent = ((raw / totalWeight) * 100).toFixed(1);
  };
  inputs.forEach((i) => i.addEventListener("input", recalc));
  recalc();

  card.querySelector(".judge-save").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const scores = {};
    for (const c of criteria) {
      const el = card.querySelector(`[data-key="${c.key}"]`);
      if (el.value === "") { showError(`Please enter a mark for "${c.label}".`); el.focus(); return; }
      const n = Number(el.value);
      if (n < 0 || n > maxMark) { showError(`"${c.label}" must be between 0 and ${maxMark}.`); el.focus(); return; }
      if (Math.round(n * 2) !== n * 2) { showError(`"${c.label}" can only use whole or half marks.`); el.focus(); return; }
      scores[c.key] = n;
    }
    btn.disabled = true;
    try {
      const comments = card.querySelector("textarea").value.trim();
      const res = await apiFetch(`/judging/events/${card.dataset.id}/score`, { method: "PUT", body: { scores, comments: comments || undefined } });
      const p = performances.find((x) => x.id === card.dataset.id);
      p.myScore = { scores: res.scores, total: res.total, comments };
      showSuccess(`Saved — ${p.team}: ${res.total.toFixed(1)} / 100`);
      renderJudgeList();
    } catch (err) {
      showError(err.message || "Could not save marks.");
      btn.disabled = false;
    }
  });
}

/* ------------------------------ admin view ------------------------------ */

const PARISH_COMPETITIONS = ["Football", "Folk Song", "Dance", "Modelling"];
let parishMarkRows = [];
let originalParishMarks = {};

async function startAdminView() {
  $("adminView").hidden = false;
  $("judgesTitle").textContent = "Results";
  $("judgesSubtitle").textContent = "Update all parish competition marks from one table.";
  $("parishMarksRefresh").addEventListener("click", loadParishMarks);
  $("saveParishMarks").addEventListener("click", saveParishMarks);
  await loadParishMarks();
}

async function loadParishMarks() {
  const table = $("parishMarksTable");
  table.innerHTML = '<p class="judge-help">Loading parish marks…</p>';
  try {
    const data = await apiFetch("/judging/parish-marks");
    parishMarkRows = data.parishes || [];
    originalParishMarks = Object.fromEntries(parishMarkRows.map((p) => [p.id, { ...(p.marks || {}) }]));
    renderParishMarks();
  } catch (err) {
    table.innerHTML = '<p class="judge-empty">Could not load parish marks: ' + escapeHtml(err.message || "Please try again.") + '</p>';
    $("parishMarksCount").textContent = "Unable to load results.";
    $("saveParishMarks").disabled = true;
  }
}

function renderParishMarks() {
  const table = $("parishMarksTable");
  if (!parishMarkRows.length) {
    table.innerHTML = '<p class="judge-empty">No participating parishes were returned.</p>';
    $("parishMarksCount").textContent = "0 parishes";
    $("saveParishMarks").disabled = true;
    return;
  }
  const heads = PARISH_COMPETITIONS.map((c) => '<th>' + escapeHtml(c === "Folk Song" ? "Folk Songs" : c) + '<br><small>Points /11 · Enter 0 if not participating; otherwise position 1–11</small></th>').join("");
  const body = parishMarkRows.map((p) => {
    const marks = p.marks || {};
    const cells = PARISH_COMPETITIONS.map((category) => {
      const value = marks[category] == null ? "" : marks[category];
      return '<td><input class="parish-mark-input" type="number" inputmode="decimal" min="0" max="11" step="1" aria-label="' +
        escapeHtml(p.name + " " + category + " mark") + '" data-parish="' + p.id + '" data-category="' + escapeHtml(category) +
        '" value="' + value + '" placeholder="—"></td>';
    }).join("");
    const complete = PARISH_COMPETITIONS.every((c) => marks[c] !== null && marks[c] !== undefined && marks[c] !== "");
    const total = PARISH_COMPETITIONS.reduce((sum, c) => sum + (marks[c] == null || marks[c] === "" ? 0 : Number(marks[c]) === 0 ? 0 : 12 - Number(marks[c])), 0);
    return '<tr data-parish-row="' + p.id + '"><td>' + escapeHtml(p.name) + '</td>' + cells +
      '<td class="parish-results-total ' + (complete ? "" : "incomplete") + '" data-total>' + (complete ? String(total) : "Pending") +
      '</td><td class="parish-results-rank ' + (complete ? "" : "incomplete") + '" data-rank>—</td></tr>';
  }).join("");
  table.innerHTML = '<table class="parish-results-table"><thead><tr><th>Parish</th>' + heads +
    '<th>Total / 44 points</th><th>Overall position</th></tr></thead><tbody>' + body + '</tbody></table>';
  table.querySelectorAll(".parish-mark-input").forEach((input) => input.addEventListener("input", onParishMarkInput));
  updateParishTotalsAndRanks();
  updateParishSaveState();
  $("parishMarksCount").textContent = parishMarkRows.length + " participating parishes · edit marks and save once";
}

function onParishMarkInput(event) {
  const input = event.currentTarget;
  const parishId = Number(input.dataset.parish);
  const category = input.dataset.category;
  const row = parishMarkRows.find((p) => Number(p.id) === parishId);
  if (!row) return;
  row.marks = row.marks || {};
  row.marks[category] = input.value === "" ? null : Number(input.value);
  input.classList.toggle("dirty", String(originalParishMarks[parishId]?.[category] ?? "") !== input.value);
  updateParishTotalsAndRanks();
  updateParishSaveState();
}

function updateParishTotalsAndRanks() {
  const completeRows = parishMarkRows.filter((p) => PARISH_COMPETITIONS.every((c) =>
    p.marks?.[c] !== null && p.marks?.[c] !== undefined && p.marks?.[c] !== "" && Number.isFinite(Number(p.marks[c]))
  )).map((p) => ({ id: p.id, total: PARISH_COMPETITIONS.reduce((sum, c) => sum + ((Number(p.marks[c]) === 0 ? 0 : 12 - Number(p.marks[c]))), 0) }))
    .sort((a, b) => b.total - a.total);
  const rankById = new Map();
  let previous = null, rank = 0;
  completeRows.forEach((p, index) => {
    if (previous === null || p.total !== previous) rank = index + 1;
    rankById.set(String(p.id), rank);
    previous = p.total;
  });
  document.querySelectorAll("#parishMarksTable tbody tr").forEach((tr) => {
    const id = tr.dataset.parishRow;
    const parish = parishMarkRows.find((p) => String(p.id) === id);
    const complete = PARISH_COMPETITIONS.every((c) => parish?.marks?.[c] !== null && parish?.marks?.[c] !== undefined && parish?.marks?.[c] !== "");
    const total = PARISH_COMPETITIONS.reduce((sum, c) => sum + (parish?.marks?.[c] == null || parish?.marks?.[c] === "" ? 0 : Number(parish.marks[c]) === 0 ? 0 : 12 - Number(parish.marks[c])), 0);
    const totalCell = tr.querySelector("[data-total]");
    const rankCell = tr.querySelector("[data-rank]");
    totalCell.textContent = complete ? String(total) : "Pending";
    totalCell.classList.toggle("incomplete", !complete);
    rankCell.textContent = rankById.has(id) ? rankById.get(id) : "—";
    rankCell.classList.toggle("incomplete", !rankById.has(id));
  });
}

function updateParishSaveState() {
  const dirty = parishMarkRows.some((p) => PARISH_COMPETITIONS.some((c) =>
    String(p.marks?.[c] ?? "") !== String(originalParishMarks[p.id]?.[c] ?? "")
  ));
  $("saveParishMarks").disabled = !dirty;
}

async function saveParishMarks() {
  const invalid = [...document.querySelectorAll("#parishMarksTable .parish-mark-input")].find((input) =>
    input.value !== "" && (!input.checkValidity() || !Number.isFinite(Number(input.value)))
  );
  if (invalid) {
    showError("Enter 0 if the parish did not participate, or a finishing position from 1 to 11 (1 = 1st, 11 = 11th).");
    invalid.focus();
    return;
  }
  const updates = [];
  parishMarkRows.forEach((p) => PARISH_COMPETITIONS.forEach((category) => {
    const current = p.marks?.[category] ?? null;
    const original = originalParishMarks[p.id]?.[category] ?? null;
    if (String(current ?? "") !== String(original ?? "")) updates.push({ parishId: Number(p.id), category, mark: current });
  }));
  if (!updates.length) return;
  const button = $("saveParishMarks");
  button.disabled = true;
  button.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving…';
  try {
    await apiFetch("/judging/parish-marks", { method: "PUT", body: { updates } });
    originalParishMarks = Object.fromEntries(parishMarkRows.map((p) => [p.id, { ...(p.marks || {}) }]));
    document.querySelectorAll(".parish-mark-input").forEach((input) => input.classList.remove("dirty"));
    showSuccess("All parish marks have been saved.");
    updateParishSaveState();
  } catch (err) {
    showError(err.message || "Could not save parish marks.");
    updateParishSaveState();
  } finally {
    button.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Save all changes';
  }
}

// A checklist that answers "why does my judge see nothing?" before it is asked.
async function loadReadiness() {
  const box = $("readiness");
  const list = $("performanceList");
  try {
    const { performances } = await apiFetch("/judging/performances");
    const count = (cat) => performances.filter((p) => p.category === cat).length;
    const ready = (cat) => performances.filter((p) => p.category === cat && p.ready).length;
    const row = (ok, text) => `<li style="margin:6px 0">${ok ? "✅" : "⚠️"} ${text}</li>`;
    const plan = 'Not generated yet — go to <b>Sports → Fixtures → Groups &amp; Day Planner</b>, choose it, and press <b>Generate &amp; Save</b>.';
    box.innerHTML = `<ul style="list-style:none;padding:0;margin:0">
      ${row(count("Folk Song") > 0, count("Folk Song") > 0 ? `Folk Song: ${count("Folk Song")} performance(s), ${ready("Folk Song")} with a team confirmed` : `Folk Song: ${plan}`)}
    </ul>
    <p class="judge-help">Judges only see Folk Song performances.</p>`;
    list.innerHTML = performances.length
      ? `<h4 style="margin:14px 0 8px">What judges will see</h4><table class="judge-table"><thead><tr><th>Day</th><th>Time</th><th>Competition</th><th>Round</th><th>Team</th><th>Venue</th></tr></thead><tbody>${performances
          .map((p) => `<tr><td>${escapeHtml(dayLabel(p.date))}</td><td>${escapeHtml(displayTime(p.time))}</td><td>${escapeHtml(p.category)}</td><td>${escapeHtml((ROUND[p.round] || "") + (p.group ? " " + p.group : ""))}</td><td>${escapeHtml(p.team || "To be decided")}</td><td>${escapeHtml(p.venue || "")}</td></tr>`)
          .join("")}</tbody></table>`
      : "";
  } catch (err) {
    box.innerHTML = `<p class="judge-empty">Could not check: ${escapeHtml(err.message || "unknown error")}</p>`;
  }
}

async function loadJudges() {
  try {
    const { judges } = await apiFetch("/judging/judges");
    $("judgesTable").innerHTML = judges.length
      ? `<table class="judge-table"><thead><tr><th>Name</th><th>Email</th><th>Phone</th><th>Marked</th><th>Status</th><th></th></tr></thead><tbody>${[...judges].sort((a, b) => String(a.fullName || "").localeCompare(String(b.fullName || ""), "en", { sensitivity: "base" }))
          .map(
            (j) => `<tr data-id="${escapeHtml(j.id)}">
              <td>${escapeHtml(j.fullName)}</td><td>${escapeHtml(j.email)}</td><td>${escapeHtml(j.phone)}</td><td>${j.marked}</td>
              <td>${j.isActive ? "Active" : "Disabled"}</td>
              <td class="judge-actions">
                <button class="btn btn-outline btn-sm" data-act="password" type="button">Reset password</button>
                <button class="btn btn-outline btn-sm" data-act="toggle" type="button">${j.isActive ? "Disable" : "Enable"}</button>
              </td></tr>`
          )
          .join("")}</tbody></table>`
      : '<p class="judge-empty">No judges yet. Add one above.</p>';
    $("judgesTable").querySelectorAll("button[data-act]").forEach((btn) =>
      btn.addEventListener("click", async () => {
        const id = btn.closest("tr").dataset.id;
        const judge = judges.find((j) => j.id === id);
        try {
          if (btn.dataset.act === "password") {
            const password = window.prompt(`New temporary password for ${judge.fullName} (min 8 characters):`);
            if (!password) return;
            await apiFetch(`/judging/judges/${id}`, { method: "PATCH", body: { password } });
            showSuccess("Password updated.");
          } else {
            await apiFetch(`/judging/judges/${id}`, { method: "PATCH", body: { isActive: !judge.isActive } });
            showSuccess(judge.isActive ? "Judge disabled." : "Judge enabled.");
            await loadJudges();
          }
        } catch (err) {
          showError(err.message || "Could not update the judge.");
        }
      })
    );
  } catch (err) {
    showError(err.message || "Could not load judges.");
  }
}

async function createJudge(e) {
  e.preventDefault();
  const body = {
    fullName: $("jName").value.trim(),
    email: $("jEmail").value.trim(),
    phone: $("jPhone").value.trim(),
    password: $("jPassword").value,
  };
  try {
    await apiFetch("/judging/judges", { method: "POST", body });
    showSuccess(`Judge account created for ${body.fullName}.`);
    $("judgeForm").reset();
    await loadJudges();
  } catch (err) {
    showError(err.message || "Could not create the judge.");
  }
}

function judgeMarksText(marks) {
  return (marks || []).length
    ? marks.map((m) => `${escapeHtml(m.judge)}: ${Number(m.total).toFixed(1)}`).join("<br>")
    : "—";
}

async function loadLeaderboard() {
  const category = $("lbCategory").value;
  $("resultDetail").innerHTML = "";
  try {
    const { ranked, unmarked, final } = await apiFetch(`/judging/leaderboard?category=${encodeURIComponent(category)}`);
    if (!ranked.length && !unmarked.length) {
      $("leaderboard").innerHTML = `<p class="judge-empty">No ${escapeHtml(category)} performances yet. Generate the timetable in Sports &rarr; Fixtures first.</p>`;
      return;
    }

    // Overall winner = the Grand Final, ranked by the AVERAGE of every judge's total.
    let winnerHtml = "";
    if (final && final.ranked.length) {
      const status = final.tie
        ? `<b>Tie</b> between ${final.leaders.map(escapeHtml).join(" and ")} on ${final.ranked[0].average.toFixed(2)} — the judges need to decide a tie-break.`
        : final.winner
          ? `<b>${final.complete ? "Winner" : "Leading (provisional)"}: ${escapeHtml(final.winner.team)}</b> — average ${final.winner.average.toFixed(2)} / 100`
          : "";
      const finalRows = final.ranked
        .map(
          (r) => `<tr data-id="${escapeHtml(r.id)}"><td>${r.rank}</td><td>${escapeHtml(r.team)}</td><td>${judgeMarksText(r.marks)}</td><td>${r.judges}${r.judgesExpected ? ` of ${r.judgesExpected}` : ""}</td><td><b>${r.average.toFixed(2)}</b></td><td><button class="btn btn-outline btn-sm" type="button" data-act="detail">Marks</button></td></tr>`
        )
        .join("");
      const wait = final.waiting.length ? `<p class="judge-help">Still to be marked: ${final.waiting.map(escapeHtml).join(", ")}</p>` : "";
      const note = final.complete ? "" : '<p class="judge-help">Provisional: the result is final once every judge has marked every Grand Final performance.</p>';
      winnerHtml = `<h4 style="margin:0 0 8px">Overall result — Grand Final</h4>
        <p class="judge-help" style="margin:0 0 8px">${status}</p>
        <table class="judge-table"><thead><tr><th>#</th><th>Team</th><th>Each judge's total</th><th>Judges</th><th>Average /100</th><th></th></tr></thead><tbody>${finalRows}</tbody></table>${note}${wait}
        <h4 style="margin:20px 0 8px">All performances (heats and final)</h4>`;
    }

    const rows = ranked
      .map(
        (r) => `<tr data-id="${escapeHtml(r.id)}"><td>${r.rank}</td><td>${escapeHtml(r.team)}</td><td>${escapeHtml((ROUND[r.round] || "") + (r.group ? " " + r.group : ""))}</td><td>${judgeMarksText(r.marks)}</td><td>${r.judges}${r.judgesExpected ? ` of ${r.judgesExpected}` : ""}</td><td><b>${r.average.toFixed(2)}</b></td><td><button class="btn btn-outline btn-sm" type="button" data-act="detail">Marks</button></td></tr>`
      )
      .join("");
    const waiting = unmarked.length
      ? `<p class="judge-help">Waiting for marks: ${unmarked.map((u) => escapeHtml(u.team)).join(", ")}</p>`
      : "";
    $("leaderboard").innerHTML = `${winnerHtml}<table class="judge-table"><thead><tr><th>#</th><th>Team</th><th>Round</th><th>Each judge's total</th><th>Judges</th><th>Average /100</th><th></th></tr></thead><tbody>${rows}</tbody></table>${waiting}`;
    $("leaderboard").querySelectorAll('button[data-act="detail"]').forEach((btn) =>
      btn.addEventListener("click", () => showDetail(btn.closest("tr").dataset.id))
    );
  } catch (err) {
    showError(err.message || "Could not load results.");
  }
}

async function showDetail(id) {
  try {
    const d = await apiFetch(`/judging/events/${id}/results`);
    const head = d.criteria.map((c) => `<th>${escapeHtml(c.label)}</th>`).join("");
    const rows = d.marks
      .map(
        (m) => `<tr><td>${escapeHtml(m.judge)}</td>${d.criteria.map((c) => `<td>${m.scores[c.key] ?? "—"}</td>`).join("")}<td><b>${m.total.toFixed(1)}</b></td><td>${escapeHtml(m.comments || "")}</td></tr>`
      )
      .join("");
    $("resultDetail").innerHTML = `<h4 style="margin:16px 0 8px">${escapeHtml(d.team)} — judges' marks</h4>
      <div style="overflow-x:auto"><table class="judge-table"><thead><tr><th>Judge</th>${head}<th>Total</th><th>Comments</th></tr></thead><tbody>${rows || '<tr><td colspan="9">No marks yet.</td></tr>'}</tbody></table></div>`;
    $("resultDetail").scrollIntoView({ behavior: "smooth", block: "nearest" });
  } catch (err) {
    showError(err.message || "Could not load the marks.");
  }
}
