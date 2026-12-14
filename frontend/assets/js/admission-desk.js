// Y-Summit Season 4 2026 — admissions desk
import { requireAdminSession, wireLogoutButton } from "./auth.js";
import { apiFetch, showError, showSuccess, escapeHtml, debounce, formatKes } from "./utils.js";

const admin = await requireAdminSession();
if (!admin) throw new Error("Not signed in");

wireLogoutButton();

const $ = (id) => document.getElementById(id);
let selectedId = null;
let dormitories = [];
let searchToken = 0;

// ---------- clock ----------
setInterval(() => { $("liveClock").textContent = new Date().toLocaleTimeString("en-KE", { hour12: false }); }, 1000);
$("liveClock").textContent = new Date().toLocaleTimeString("en-KE", { hour12: false });

// ---------- tabs ----------
document.querySelectorAll(".desk-tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".desk-tab").forEach((t) => t.classList.toggle("is-active", t === tab));
    document.querySelectorAll(".desk-pane").forEach((p) => { p.hidden = p.id !== `pane-${tab.dataset.tab}`; });
    if (tab.dataset.tab === "slots") loadSlots();
    if (tab.dataset.tab === "dorms") loadDorms();
    if (tab.dataset.tab === "recent") loadRecent();
    if (tab.dataset.tab === "desk") $("nameSearch").focus();
  });
});

// ---------- totals ----------
let statsRequestInFlight = false;
async function loadStats() {
  if (statsRequestInFlight) return;
  statsRequestInFlight = true;
  try {
    const s = await apiFetch("/admission/summary");
    $("statRegistered").textContent = s.registered;
    $("statAdmitted").textContent = s.admitted;
  } catch (err) {
    console.warn("Could not refresh admission totals:", err.message);
  } finally {
    statsRequestInFlight = false;
  }
}

// Keep desk totals current even when registrations/admissions are made by
// another staff member or through another page/device.
setInterval(() => {
  if (!document.hidden) loadStats();
}, 10000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) loadStats();
});

// ---------- search ----------
const runSearch = debounce(async () => {
  const q = $("nameSearch").value.trim();
  const box = $("results");
  if (q.length < 2) {
    box.innerHTML = "";
    $("searchHint").textContent = "Start typing to see suggestions. You can also type the last digits of a phone number.";
    return;
  }
  const mine = ++searchToken;
  try {
    const { items } = await apiFetch(`/admission/search?q=${encodeURIComponent(q)}`);
    if (mine !== searchToken) return; // a newer search is already running
    if (!items.length) {
      box.innerHTML = `<div class="desk-empty">No one found for “${escapeHtml(q)}”.<br>Try fewer letters or just the first name.</div>`;
      $("searchHint").textContent = "";
      return;
    }
    $("searchHint").textContent = items.length === 1 ? "1 suggestion" : `${items.length} suggestions — tap the right person`;
    box.innerHTML = items.map((p) => `
      <button type="button" class="desk-result ${p.id === selectedId ? "is-selected" : ""}" data-id="${p.id}">
        <b>${escapeHtml(p.fullName)}</b>
        <small>${escapeHtml([p.parish, p.church].filter(Boolean).join(" · ") || "No parish recorded")}${p.phone ? " · " + escapeHtml(p.phone) : ""}</small>
        <span class="desk-badges">
          ${p.admitted ? '<span class="desk-badge ok">Admitted</span>' : ""}
          ${p.paid ? '<span class="desk-badge ok">Paid</span>' : '<span class="desk-badge warn">Not paid</span>'}
          ${!p.exact ? '<span class="desk-badge">Similar spelling</span>' : ""}
        </span>
      </button>`).join("");
  } catch (err) {
    showError(err.message || "Search failed.");
  }
}, 220);

$("nameSearch").addEventListener("input", runSearch);
$("results").addEventListener("click", (e) => {
  const btn = e.target.closest(".desk-result");
  if (!btn) return;
  selectedId = btn.dataset.id;
  document.querySelectorAll(".desk-result").forEach((el) => el.classList.toggle("is-selected", el === btn));
  openPerson(selectedId);
  if (window.innerWidth <= 900) $("person").scrollIntoView({ behavior: "smooth", block: "start" });
});

// ---------- participant panel ----------
async function openPerson(id) {
  const panel = $("person");
  panel.hidden = false;
  panel.innerHTML = '<p class="muted">Loading…</p>';
  try {
    const [{ participant }, dorms] = await Promise.all([
      apiFetch(`/admission/participant/${id}`),
      dormitories.length ? { items: dormitories } : apiFetch("/admission/dormitories"),
    ]);
    dormitories = dorms.items;
    renderPerson(participant);
  } catch (err) {
    panel.innerHTML = `<p class="muted">${escapeHtml(err.message)}</p>`;
  }
}

function slotMeter(slots, parishName) {
  if (!slots.configured) {
    return `<div class="slot-meter is-full"><div class="line"><span><b>${escapeHtml(parishName || "No parish recorded")}</b></span>
      <span>No admission slots have been allocated to this parish yet</span></div></div>`;
  }
  const pct = slots.total ? Math.min(100, Math.round((slots.used / slots.total) * 100)) : 100;
  return `<div class="slot-meter ${slots.remaining === 0 ? "is-full" : ""}">
    <div class="line"><span><b>${escapeHtml(parishName)}</b></span>
    <span><b>${slots.remaining}</b> slot${slots.remaining === 1 ? "" : "s"} left · ${slots.used} of ${slots.total} used</span></div>
    <div class="bar"><i style="width:${pct}%"></i></div>
    </div>`;
}

function ageFromDob(dateOfBirth) {
  if (!dateOfBirth) return null;
  const dob = new Date(dateOfBirth);
  if (Number.isNaN(dob.getTime())) return null;
  const today = new Date();
  let age = today.getFullYear() - dob.getFullYear();
  const birthdayPending = today.getMonth() < dob.getMonth()
    || (today.getMonth() === dob.getMonth() && today.getDate() < dob.getDate());
  if (birthdayPending) age -= 1;
  return age >= 0 ? age : null;
}

function renderPerson(p) {
  const initials = p.fullName.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  const m = p.medical || {};
  const alerts = [
    m.hasCondition && m.condition ? `Condition: ${m.condition}${m.medication ? " (medication: " + m.medication + ")" : ""}` : null,
    m.allergies ? `Allergies: ${m.allergies}` : null,
    m.disability ? `Disability: ${m.disability}` : null,
    m.diet ? `Diet: ${m.diet}` : null,
  ].filter(Boolean);

  // Parish admission capacity is reserved when payment is marked; dormitory bed capacity is checked on assignment.
  const dormOptions = dormitories.map((d) => {
    const wrongGender = d.gender !== "MIXED" && p.gender && d.gender !== p.gender;
    const full = d.available === 0 && p.dormitory?.id !== d.id;
    const label = `${d.name}${d.capacity ? ` (${d.available} of ${d.capacity} free)` : ""}${d.gender !== "MIXED" ? ` · ${d.gender === "MALE" ? "males" : "females"}` : ""}`;
    return `<option value="${d.id}" ${p.dormitory?.id === d.id ? "selected" : ""} ${wrongGender || full ? "disabled" : ""}>${escapeHtml(label)}</option>`;
  }).join("");

  $("person").innerHTML = `
    <div class="person-top">
      <div class="person-avatar">${p.avatarUrl ? `<img src="${escapeHtml(p.avatarUrl)}" alt="">` : escapeHtml(initials)}</div>
      <div>
        <h2>${escapeHtml(p.fullName)}${ageFromDob(p.dateOfBirth) !== null ? ` (${ageFromDob(p.dateOfBirth)})` : ""}</h2>
        <p>${escapeHtml([p.church, p.gender ? p.gender.toLowerCase() : null, p.phone].filter(Boolean).join(" · "))}</p>
      </div>
    </div>

    ${slotMeter(p.slots, p.parish?.name)}
    ${alerts.length ? `<div class="alert-box"><b><i class="fa-solid fa-triangle-exclamation"></i> Health &amp; care notes</b>${alerts.map(escapeHtml).join("<br>")}</div>` : ""}

    <div class="step ${p.paid ? "done" : ""}"><div class="step-num">${p.paid ? "✓" : "1"}</div><div>
      <h3>Payment status</h3>
      <p>${p.paid ? "Marked as paid: " + formatKes(p.amountPaid ?? p.amountDue) : "If Finance has allocated slots to this parish, Admissions can mark this participant as paid. One slot will be used immediately."}</p>
      ${p.paid ? "" : '<div class="step-actions"><button class="desk-btn primary" id="markPaidBtn" type="button"><i class="fa-solid fa-check"></i> Mark as paid</button></div>'}
    </div></div>

    <div class="step ${p.dormitory ? "done" : ""}">
      <div class="step-num">${p.dormitory ? "✓" : "2"}</div>
      <div>
        <h3>Dormitory</h3>
        ${dormitories.length
          ? `<p>${p.dormitory ? "Assigned to " + escapeHtml(p.dormitory.name) + "." : "Choose where this participant will sleep."}</p>
             <div class="step-actions">
               <select id="dormSelect" aria-label="Dormitory"><option value="">— Select dormitory —</option>${dormOptions}</select>
               <button class="desk-btn primary small" id="assignDorm" type="button">Assign</button>
             </div>`
          : `<p>No dormitories added yet. Add them in the <b>Dormitories</b> tab.</p>`}
      </div>
    </div>

    <div class="step ${p.admitted ? "done" : ""}">
      <div class="step-num">${p.admitted ? "✓" : "3"}</div>
      <div>
        <h3>Admission</h3>
        ${p.admitted
          ? `<p>Admitted${p.admittedAt ? " at " + new Date(p.admittedAt).toLocaleTimeString("en-KE", { hour: "2-digit", minute: "2-digit" }) : ""}.</p>`
          : `<p>${p.paid ? "Slot reserved and payment marked. Complete check-in." : "Mark this participant as paid first. Admissions will use one of the parish's awarded slots."}</p>
             <div class="step-actions"><button class="desk-btn primary" id="admitBtn" type="button" ${p.paid ? "" : "disabled"}><i class="fa-solid fa-door-open"></i> Admit</button></div>`}
      </div>
    </div>`;

  $("markPaidBtn")?.addEventListener("click", async () => {
    if (!confirm("Mark " + p.fullName + " as paid and use one slot allocated to " + (p.parish?.name || "their parish") + "?")) return;
    await act(`/admission/${p.id}/mark-paid`, {}, `${p.fullName} marked as paid. One parish slot has been used.`);
    dormitories = [];
  });
  $("assignDorm")?.addEventListener("click", () => {
    const v = $("dormSelect").value;
    const nextId = v ? Number(v) : null;
    if (nextId === (p.dormitory?.id ?? null)) {
      showSuccess(`${p.fullName} is already assigned to ${p.dormitory?.name || "no dormitory"}. Bed count unchanged.`);
      return;
    }
    act(`/admission/${p.id}/dormitory`, { dormitoryId: nextId }, v ? "Dormitory assigned." : "Dormitory cleared.");
  });
  $("admitBtn")?.addEventListener("click", async () => {
    if (!p.dormitory && dormitories.length && !confirm("No dormitory assigned yet. Admit anyway?")) return;
    await act(`/admission/${p.id}/admit`, {}, `${p.fullName} admitted.`);
    dormitories = []; // refresh bed counts next time
  });
}

async function act(path, body, message) {
  const buttons = document.querySelectorAll("#person button");
  buttons.forEach((b) => { b.disabled = true; });
  try {
    const { participant } = await apiFetch(path, { method: "POST", body });
    showSuccess(message);
    dormitories = (await apiFetch("/admission/dormitories")).items;
    renderPerson(participant);
    loadStats();
    runSearch(); // keep the suggestion badges current
  } catch (err) {
    showError(err.message);
    buttons.forEach((b) => { b.disabled = false; });
  }
}

// ---------- parish slots (bank reference codes) ----------
async function loadSlots() {
  const sumBody = $("slotsSummary");
  const codeBody = $("codesBody");
  const parishSelect = $("slotParish");
  try {
    const { items, parishes } = await apiFetch("/admission/codes");
    parishSelect.innerHTML = parishes.map((p) =>
      `<option value="${p.parishId}">${escapeHtml(p.parish)}</option>`
    ).join("") || '<option value="">No parishes found</option>';
    sumBody.innerHTML = parishes.map((r) => `
      <tr><td>${escapeHtml(r.parish)}</td><td class="num">${r.codes}</td><td class="num">${r.total}</td>
      <td class="num">${r.used}</td><td class="num ${r.codes && r.remaining === 0 ? "zero" : ""}">${r.codes ? r.remaining : "—"}</td></tr>`).join("")
      || '<tr><td colspan="5" class="muted">No parishes found. Add them under Structure.</td></tr>';
    codeBody.innerHTML = items.map((c) => `
      <tr class="${c.isActive ? "" : "is-inactive"}">
        <td><b>Parish admission slots</b></td>
        <td>${escapeHtml(c.parish)}</td>
        <td class="num"><input type="number" min="${c.used}" value="${c.total}" data-code="${c.id}" aria-label="Total slots for ${escapeHtml(c.parish)}"></td>
        <td class="num">${c.used}</td>
        <td class="num ${c.remaining === 0 ? "zero" : ""}">${c.remaining}</td>
        <td class="num" style="white-space:nowrap">
          <button class="desk-btn small" data-save="${c.id}" type="button">Save total</button>
        </td>
      </tr>`).join("") || '<tr><td colspan="6" class="muted">No parish allocations found.</td></tr>';
  } catch (err) {
    codeBody.innerHTML = `<tr><td colspan="6" class="muted">${escapeHtml(err.message)}</td></tr>`;
  }
}

$("addSlots").addEventListener("click", async () => {
  const parishId = Number($("slotParish").value);
  const additionalSlots = Number($("extraSlots").value);
  if (!parishId) return showError("Choose a parish first.");
  if (!Number.isInteger(additionalSlots) || additionalSlots < 1) return showError("Enter a whole number of additional slots.");
  const button = $("addSlots");
  button.disabled = true;
  try {
    await apiFetch("/admission/codes/add-capacity", { method: "POST", body: { parishId, additionalSlots } });
    showSuccess(`${additionalSlots} additional slots added.`);
    await loadSlots();
  } catch (err) {
    showError(err.message);
  } finally {
    button.disabled = false;
  }
});

$("codesBody").addEventListener("click", async (e) => {
  const save = e.target.closest("[data-save]");
  if (!save) return;
  try {
    const input = document.querySelector(`input[data-code="${save.dataset.save}"]`);
    await apiFetch(`/admission/codes/${save.dataset.save}`, { method: "PATCH", body: { totalSlots: Number(input.value) } });
    showSuccess("Parish capacity saved.");
    await loadSlots();
  } catch (err) { showError(err.message); }
});

// ---------- dormitories ----------
async function loadDorms() {
  const body = $("dormBody");
  try {
    dormitories = (await apiFetch("/admission/dormitories")).items;
    renderDorms();
  } catch (err) { body.innerHTML = `<tr><td colspan="5" class="muted">${escapeHtml(err.message)}</td></tr>`; }
}
function renderDorms() {
  $("dormBody").innerHTML = dormitories.map((d) => `
    <tr>
      <td>${escapeHtml(d.name)}</td>
      <td>${d.gender === "MIXED" ? "Everyone" : d.gender === "MALE" ? "Males" : "Females"}</td>
      <td class="num">${d.capacity ?? "—"}</td>
      <td class="num">${d.occupied}</td>
      <td class="num"><button class="desk-btn ghost small" data-del="${d.id}" type="button" aria-label="Delete ${escapeHtml(d.name)}"><i class="fa-solid fa-trash"></i></button></td>
    </tr>`).join("") || '<tr><td colspan="5" class="muted">No dormitories yet — add some on the left.</td></tr>';
}
$("addDorms").addEventListener("click", async () => {
  const name = $("dormName").value.trim();
  const gender = $("dormGender").value;
  const capacityValue = $("dormCapacity").value.trim();
  const capacity = Number(capacityValue);
  if (!name) return showError("Enter the dormitory name.");
  if (!capacityValue || !Number.isInteger(capacity) || capacity < 1 || capacity > 5000) {
    return showError("Enter a whole-number capacity between 1 and 5,000 beds.");
  }
  const button = $("addDorms");
  button.disabled = true;
  try {
    const res = await apiFetch("/admission/dormitories", {
      method: "POST",
      body: { name, gender, capacity },
    });
    dormitories = res.items;
    $("dormName").value = "";
    renderDorms();
    showSuccess(`${name} saved. You can now add the next dormitory.`);
    $("dormName").focus();
  } catch (err) {
    showError(err.message);
  } finally {
    button.disabled = false;
  }
});
$("dormBody").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-del]");
  if (!btn || !confirm("Delete this dormitory?")) return;
  try {
    dormitories = (await apiFetch(`/admission/dormitories/${btn.dataset.del}`, { method: "DELETE" })).items;
    renderDorms();
  } catch (err) { showError(err.message); }
});

// ---------- recently admitted ----------
async function loadRecent() {
  const list = $("recentList");
  try {
    const { items } = await apiFetch("/attendance?type=CHECK_IN&pageSize=30");
    list.innerHTML = items.length ? items.map((a) => `
      <div class="item"><div><b>${escapeHtml(a.user?.fullName || "—")}</b><br><small>${escapeHtml(a.user?.Parish?.name || "")}</small></div>
      <small>${new Date(a.scannedAt).toLocaleTimeString("en-KE", { hour: "2-digit", minute: "2-digit" })}</small></div>`).join("")
      : '<p class="muted">No one has been admitted yet.</p>';
  } catch (err) { list.innerHTML = `<p class="muted">${escapeHtml(err.message)}</p>`; }
}

loadStats();
