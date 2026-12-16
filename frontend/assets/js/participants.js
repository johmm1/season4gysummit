// Y-Summit Season 4 2026 — admin participants management
import { requireAdminSession, wireLogoutButton } from "./auth.js";
import { apiFetch, showError, showSuccess, formatDate, escapeHtml, debounce, setText, $ } from "./utils.js";
import { loadPageSettings, wireSettingsForms, wireSettingsFileUploads } from "./settingsHelpers.js";

const ACCOUNT_FORMS = ["accessControlForm"];

const admin = await requireAdminSession();
let currentPage = 1;
let pendingDeleteId = null;

if (admin) {
  const deleteButton = $("deleteParticipantBtn");
  if (deleteButton && !["SUPER_ADMIN", "ADMIN"].includes(admin.role)) deleteButton.hidden = true;
  wireLogoutButton();
  await loadParishOptions();
  await Promise.all([loadParticipants(), loadParticipantSummary(), loadParticipantAnalysis()]);
  wireFilters();
  await loadPageSettings(ACCOUNT_FORMS);
  wireSettingsFileUploads();
}

async function loadParishOptions() {
  const select = $("filterParish");
  if (!select) return;
  try {
    const { items } = await apiFetch("/structure/parishes");
    select.innerHTML =
      '<option value="">All Parishes</option>' +
      items.map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join("");
  } catch (err) {
    console.error("Could not load parishes:", err.message);
  }
}

async function loadParticipants(page = 1) {
  currentPage = page;
  const overlay = $("loadingOverlay");
  if (overlay) overlay.style.display = "flex";

  try {
    const params = new URLSearchParams({ page: String(page), pageSize: "25" });
    const search = $("participantSearch")?.value.trim();
    const status = $("filterRegistration")?.value;
    const gender = $("filterGender")?.value;
    const age = $("filterAge")?.value;
    const attendance = $("filterAttendance")?.value;
    const parishId = $("filterParish")?.value;
    const admission = $("filterAdmission")?.value;
    const medical = $("filterMedical")?.value;
    const createdFrom = $("filterCreatedFrom")?.value;
    const createdTo = $("filterCreatedTo")?.value;
    if (search) params.set("search", search);
    if (status) params.set("status", status);
    if (gender) params.set("gender", gender);
    if (age) params.set("age", age);
    if (attendance) params.set("attendance", attendance);
    if (parishId) params.set("parishId", parishId);
    if (admission) params.set("admission", admission);
    if (medical) params.set("medical", medical);
    if (createdFrom) params.set("createdFrom", createdFrom);
    if (createdTo) params.set("createdTo", createdTo);

    const { items, total, totalPages } = await apiFetch(`/admin/participants?${params}`);
    renderTable(items);
    renderPagination(totalPages, page);
  } catch (err) {
    showError(err.message || "Could not load participants.");
  } finally {
    if (overlay) overlay.style.display = "none";
  }
}

function renderTable(items) {
  const table = $("participantsTable");
  if (!table) return;
  const tbody = table.tagName === "TABLE" ? table.querySelector("tbody") || table : table;

  const alphabeticalItems = [...items].sort((a, b) => String(a.fullName || "").localeCompare(String(b.fullName || ""), "en", { sensitivity: "base" }));
  tbody.innerHTML = alphabeticalItems
    .map(
      (u) => `
      <tr data-id="${u.id}">
        <td class="participant-photo-cell">${u.avatarUrl ? `<img src="${escapeHtml(u.avatarUrl)}" alt="" class="participant-thumb" />` : `<span class="participant-thumb participant-thumb-placeholder" aria-label="No profile photo"><i class="fa-solid fa-user"></i></span>`}</td>
        <td>${escapeHtml(u.admissionCard?.cardNumber || "—")}</td>
        <td>${escapeHtml(u.fullName)}</td>
        <td>${escapeHtml(u.username || "—")}</td>
        <td>${escapeHtml(u.Parish?.name || u.Church?.name || "—")}</td>
        <td>${escapeHtml(u.gender || "—")}</td>
        <td>${u.dateOfBirth ? ageFromDob(u.dateOfBirth) : "—"}</td>
        <td>${escapeHtml(u.phone || "—")}</td>
        <td>${escapeHtml(u.medicalCondition || "None")}</td>
        <td>${escapeHtml(u.registration?.status || "—")}</td>
        <td>${u.admissionCard?.isRevoked ? "Revoked" : u.admissionCard ? "Issued" : "—"}</td>
        <td><button class="btn btn-sm btn-outline" data-action="view" data-id="${u.id}">View</button></td>
      </tr>`
    )
    .join("");

  tbody.querySelectorAll(".participant-thumb:not(.participant-thumb-placeholder)").forEach((img) => {
    img.addEventListener("error", () => {
      const fallback = document.createElement("span");
      fallback.className = "participant-thumb participant-thumb-placeholder";
      fallback.setAttribute("aria-label", "Profile photo unavailable");
      fallback.innerHTML = '<i class="fa-solid fa-user"></i>';
      img.replaceWith(fallback);
    }, { once: true });
  });

  tbody.querySelectorAll('[data-action="view"]').forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openDrawer(btn.dataset.id);
    });
  });
  tbody.querySelectorAll("tr[data-id]").forEach((row) => {
    row.style.cursor = "pointer";
    row.addEventListener("click", () => openDrawer(row.dataset.id));
  });
}

// Summary cards always use database-wide totals, never the current page of 25 rows.
async function loadParticipantSummary() {
  try {
    const stats = await apiFetch("/admin/dashboard/stats");
    setText("totalParticipants", stats.totalUsers ?? 0);
    setText("maleParticipants", stats.maleParticipants ?? 0);
    setText("femaleParticipants", stats.femaleParticipants ?? 0);
    setText("admittedParticipants", stats.totalCheckIns ?? 0);
    setText("pendingParticipants", stats.pendingAdmissions ?? Math.max(0, (stats.totalUsers || 0) - (stats.totalCheckIns || 0)));
  } catch (err) {
    console.error("Could not load participant totals:", err.message);
  }
}

function renderPagination(totalPages, page) {
  // Pages are re-fetched on demand; hook up simple prev/next if present.
  const nextBtn = $("nextPage");
  const prevBtn = $("previousPage");
  if (nextBtn) nextBtn.onclick = () => page < totalPages && loadParticipants(page + 1);
  if (prevBtn) prevBtn.onclick = () => page > 1 && loadParticipants(page - 1);
  const indicator = $("pageIndicator");
  if (indicator) indicator.textContent = `Page ${page} of ${totalPages || 1}`;
}

async function openDrawer(id) {
  try {
    const { user } = await apiFetch(`/admin/participants/${id}`);
    setText("drawerName", user.fullName);
    setText("drawerUsername", user.username || "—");
    setText("drawerEmail", user.email);
    setText("drawerPhone", user.phone);
    setText("drawerParish", user.Parish?.name || user.Church?.name || "—");
    setText("drawerGender", user.gender || "—");
    setText("drawerAge", user.dateOfBirth ? ageFromDob(user.dateOfBirth) : "—");
    setText("drawerId", user.idNumber || "—");
    setText("drawerKin", user.emergencyContactName || "—");
    setText("drawerRelationship", "Emergency contact");
    setText("drawerEmergencyPhone", user.emergencyContactPhone || "—");
    setText("drawerMedical", user.hasMedicalCondition ? (user.medicalCondition || "Yes") : "None reported");
    setText("drawerRegistration", user.registration?.status === "CONFIRMED" ? "Registered" : user.registration?.status || "—");
    setText("drawerAdmission", user.admissionCard?.cardNumber || "Not issued");
    setText("drawerAdmissionStatus", user.admissionCard ? (user.admissionCard.isRevoked ? "Revoked" : "Active") : "—");
    setText("drawerDate", formatDate(user.registration?.createdAt));
    const photo = $("drawerPhoto");
    const photoFallback = $("drawerPhotoFallback");
    if (photo) {
      photo.hidden = !user.avatarUrl;
      photo.onerror = () => {
        photo.hidden = true;
        if (photoFallback) photoFallback.hidden = false;
      };
      if (user.avatarUrl) {
        photo.src = user.avatarUrl;
        if (photoFallback) photoFallback.hidden = true;
      } else {
        photo.removeAttribute("src");
        if (photoFallback) photoFallback.hidden = false;
      }
    }

    const drawer = $("participantDrawer");
    if (drawer) drawer.classList.add("open");

    $("confirmDelete")?.setAttribute("data-id", id);
    pendingDeleteId = id;
  } catch (err) {
    showError(err.message || "Could not load participant.");
  }
}

function ageFromDob(dob) {
  const diff = Date.now() - new Date(dob).getTime();
  return Math.floor(diff / (365.25 * 24 * 3600 * 1000));
}

$("closeDrawer")?.addEventListener("click", () => $("participantDrawer")?.classList.remove("open"));

$("printProfileBtn")?.addEventListener("click", () => window.print());

$("deleteParticipantBtn")?.addEventListener("click", () => {
  const modal = $("deleteModal");
  if (modal) {
    modal.classList.remove("hidden");
    modal.style.display = "flex";
  }
});

$("cancelDelete")?.addEventListener("click", () => {
  const modal = $("deleteModal");
  if (modal) {
    modal.style.display = "none";
    modal.classList.add("hidden");
  }
});

$("confirmDelete")?.addEventListener("click", async () => {
  if (!pendingDeleteId) return;
  try {
    await apiFetch(`/admin/participants/${pendingDeleteId}`, { method: "DELETE" });
    showSuccess("Participant permanently deleted from the database.");
    const modal = $("deleteModal");
    if (modal) {
      modal.style.display = "none";
      modal.classList.add("hidden");
    }
    $("participantDrawer")?.classList.remove("open");
    pendingDeleteId = null;
    await Promise.all([loadParticipants(currentPage), loadParticipantSummary()]);
  } catch (err) {
    showError(err.message || "Could not update participant.");
  }
});

function wireFilters() {
  const debouncedReload = debounce(() => loadParticipants(1), 350);
  $("participantSearch")?.addEventListener("input", debouncedReload);
  $("filterRegistration")?.addEventListener("change", () => loadParticipants(1));
  $("filterMedical")?.addEventListener("change", () => loadParticipants(1));
  $("filterCreatedFrom")?.addEventListener("change", () => loadParticipants(1));
  $("filterCreatedTo")?.addEventListener("change", () => loadParticipants(1));
  $("filterGender")?.addEventListener("change", () => loadParticipants(1));
  $("filterAge")?.addEventListener("change", () => loadParticipants(1));
  $("filterAttendance")?.addEventListener("change", () => loadParticipants(1));
  $("filterParish")?.addEventListener("change", () => loadParticipants(1));
  $("filterAdmission")?.addEventListener("change", () => loadParticipants(1));
  ["filterRegistration", "filterMedical", "filterCreatedFrom", "filterCreatedTo", "filterGender", "filterAge", "filterAttendance", "filterParish", "filterAdmission"].forEach((id) => {
    $(id)?.addEventListener("change", debounce(() => loadParticipantAnalysis(), 250));
  });
  $("participantSearch")?.addEventListener("input", debounce(() => loadParticipantAnalysis(), 500));
  $("clearParticipantFilters")?.addEventListener("click", () => {
    ["participantSearch", "filterParish", "filterGender", "filterAge", "filterAdmission", "filterRegistration", "filterAttendance", "filterMedical", "filterCreatedFrom", "filterCreatedTo"].forEach((id) => { const el = $(id); if (el) el.value = ""; });
    loadParticipants(1);
  });
}



function currentParticipantFilterParams() {
  const params = new URLSearchParams({ page: "1", pageSize: "100" });
  const search = $("participantSearch")?.value.trim();
  const values = {
    status: $("filterRegistration")?.value,
    gender: $("filterGender")?.value,
    parishId: $("filterParish")?.value,
    admission: $("filterAdmission")?.value,
    medical: $("filterMedical")?.value,
    createdFrom: $("filterCreatedFrom")?.value,
    createdTo: $("filterCreatedTo")?.value,
    age: $("filterAge")?.value,
    attendance: $("filterAttendance")?.value,
  };
  if (search) params.set("search", search);
  Object.entries(values).forEach(([key, value]) => { if (value) params.set(key, value); });
  return params;
}

function participantAgeGroup(dob) {
  if (!dob) return "Unknown";
  const today = new Date();
  const birth = new Date(dob);
  if (Number.isNaN(birth.getTime())) return "Unknown";
  let age = today.getFullYear() - birth.getFullYear();
  const month = today.getMonth() - birth.getMonth();
  if (month < 0 || (month === 0 && today.getDate() < birth.getDate())) age--;
  if (age <= 15) return "15 and below";
  if (age <= 18) return "16–18";
  if (age <= 23) return "19–23";
  return "24+";
}

function normalizedGender(value) {
  const gender = String(value || "").trim().toUpperCase();
  if (["FEMALE", "LADY", "LADIES"].includes(gender)) return "Ladies";
  if (["MALE", "GENT", "GENTS"].includes(gender)) return "Gents";
  return "Unspecified";
}

function percentage(value, total) {
  return total ? `${((value / total) * 100).toFixed(1)}%` : "0.0%";
}

async function loadParticipantAnalysis() {
  const summary = $("analysisSummary");
  if (!summary) return;
  summary.innerHTML = "<p>Updating technical analysis…</p>";
  try {
    const params = currentParticipantFilterParams();
    const first = await apiFetch(`/admin/participants?${params}`);
    const people = [...(first.items || [])];
    for (let page = 2; page <= Number(first.totalPages || 1); page++) {
      params.set("page", String(page));
      const next = await apiFetch(`/admin/participants?${params}`);
      people.push(...(next.items || []));
    }

    const total = people.length;
    const ageLabels = ["15 and below", "16–18", "19–23", "24+"];
    const ageCounts = Object.fromEntries(ageLabels.map((label) => [label, 0]));
    const genderCounts = { Ladies: 0, Gents: 0, Unspecified: 0 };
    const parishMap = new Map();
    const cross = Object.fromEntries(ageLabels.map((label) => [label, { Ladies: 0, Gents: 0, Total: 0 }]));

    people.forEach((person) => {
      const age = participantAgeGroup(person.dateOfBirth);
      const gender = normalizedGender(person.gender);
      const parish = person.Parish?.name || person.Church?.name || "Unassigned";
      if (ageCounts[age] !== undefined) ageCounts[age]++;
      genderCounts[gender] = (genderCounts[gender] || 0) + 1;
      if (!parishMap.has(parish)) parishMap.set(parish, { total: 0, Ladies: 0, Gents: 0 });
      const row = parishMap.get(parish);
      row.total++;
      if (gender === "Ladies" || gender === "Gents") row[gender]++;
      if (cross[age]) {
        cross[age].Total++;
        if (gender === "Ladies" || gender === "Gents") cross[age][gender]++;
      }
    });

    summary.innerHTML = [
      ["Participants in analysis", total],
      ["Ladies", genderCounts.Ladies],
      ["Gents", genderCounts.Gents],
      ["Parishes represented", parishMap.size],
    ].map(([label, value]) => `<div class="overview-card"><div><h2>${value}</h2><p>${label}</p></div></div>`).join("");

    $("analysisAge").innerHTML = ageLabels.map((label) =>
      `<div style="display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-bottom:1px solid var(--border-color,#ddd)"><span>${label}</span><strong>${ageCounts[label]} <small>(${percentage(ageCounts[label], total)})</small></strong></div>`
    ).join("");
    $("analysisGender").innerHTML = ["Ladies", "Gents", "Unspecified"].map((label) =>
      `<div style="display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-bottom:1px solid var(--border-color,#ddd)"><span>${label}</span><strong>${genderCounts[label]} <small>(${percentage(genderCounts[label], total)})</small></strong></div>`
    ).join("");

    $("analysisParish").innerHTML = [...parishMap.entries()].sort((a,b)=>b[1].total-a[1].total).map(([name,row]) =>
      `<tr><td>${escapeHtml(name)}</td><td>${row.total}</td><td>${row.Ladies}</td><td>${row.Gents}</td><td>${percentage(row.total,total)}</td></tr>`
    ).join("") || '<tr><td colspan="5">No matching participants.</td></tr>';

    $("analysisAgeGender").innerHTML = ageLabels.map((label) => {
      const row = cross[label];
      return `<tr><td>${label}</td><td>${row.Ladies}</td><td>${row.Gents}</td><td>${row.Total}</td></tr>`;
    }).join("") + `<tr><th>Total</th><th>${genderCounts.Ladies}</th><th>${genderCounts.Gents}</th><th>${total}</th></tr>`;
  } catch (err) {
    summary.innerHTML = `<p>Analysis unavailable: ${escapeHtml(err.message || "Could not calculate statistics.")}</p>`;
  }
}

// Export the complete latest participant result set (not just the visible 25-row page) as PDF.
async function exportAllFilteredParticipantsPdf(printWindow = null) {
  const button = $("exportParticipantsPdf");
  const originalLabel = button?.innerHTML;
  if (button) {
    button.disabled = true;
    button.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Preparing PDF...';
  }

  try {
    if (!window.jspdf?.jsPDF) {
      throw new Error("The PDF generator could not load. Check your internet connection and try again.");
    }

    const params = new URLSearchParams({ page: "1", pageSize: "100" });
    const search = $("participantSearch")?.value.trim();
    const values = {
      status: $("filterRegistration")?.value,
      gender: $("filterGender")?.value,
      parishId: $("filterParish")?.value,
      admission: $("filterAdmission")?.value,
      medical: $("filterMedical")?.value,
      createdFrom: $("filterCreatedFrom")?.value,
      createdTo: $("filterCreatedTo")?.value,
      age: $("filterAge")?.value,
      attendance: $("filterAttendance")?.value,
    };
    if (search) params.set("search", search);
    Object.entries(values).forEach(([key, value]) => {
      if (value) params.set(key, value);
    });

    const first = await apiFetch(`/admin/participants?${params}`);
    const participants = [...(first.items || [])];
    const totalPages = Number(first.totalPages || 1);

    for (let page = 2; page <= totalPages; page += 1) {
      params.set("page", String(page));
      const next = await apiFetch(`/admin/participants?${params}`);
      participants.push(...(next.items || []));
    }

    if (!participants.length) {
      showError("No participants match the selected filters.");
      return;
    }

    const doc = new window.jspdf.jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    const generatedAt = new Date().toLocaleString("en-KE", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Africa/Nairobi",
    });
    // Privacy-first export: participant PDFs contain names and parishes only.
    const body = [...participants].sort((a, b) => String(a.fullName || "").localeCompare(String(b.fullName || ""), "en", { sensitivity: "base" })).map((u) => [
      u.fullName || "—",
      u.Parish?.name || u.Church?.name || "—",
    ]);

    // Visual technical-analysis report based on the exact same filtered population.
    const ageLabels = ["15 and below", "16–18", "19–23", "24+"];
    const ageCounts = Object.fromEntries(ageLabels.map((label) => [label, 0]));
    const genderCounts = { Ladies: 0, Gents: 0, Unspecified: 0 };
    const parishCounts = new Map();
    const ageGender = Object.fromEntries(ageLabels.map((label) => [label, { Ladies: 0, Gents: 0, Total: 0 }]));
    participants.forEach((person) => {
      const ageGroup = participantAgeGroup(person.dateOfBirth);
      const genderGroup = normalizedGender(person.gender);
      const parishName = person.Parish?.name || person.Church?.name || "Unassigned";
      if (ageCounts[ageGroup] !== undefined) ageCounts[ageGroup]++;
      genderCounts[genderGroup] = (genderCounts[genderGroup] || 0) + 1;
      parishCounts.set(parishName, (parishCounts.get(parishName) || 0) + 1);
      if (ageGender[ageGroup]) {
        ageGender[ageGroup].Total++;
        if (genderGroup === "Ladies" || genderGroup === "Gents") ageGender[ageGroup][genderGroup]++;
      }
    });

    const pageWidth = doc.internal.pageSize.getWidth();
    const chartBrown = [115, 63, 32];
    const chartOrange = [220, 119, 43];
    const chartCream = [248, 244, 238];
    const drawReportHeader = (subtitle) => {
      doc.setFillColor(...chartBrown);
      doc.rect(0, 0, pageWidth, 31, "F");
      doc.setTextColor(255, 255, 255);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(14);
      doc.text("GITHUNGURI PRESBYTERY Y-SUMMIT 2026", 14, 13);
      doc.setFontSize(11);
      doc.text(subtitle, 14, 23);
      doc.setTextColor(45, 38, 32);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.text(`Filtered population: ${participants.length} participants`, 14, 38);
      doc.text(`Generated: ${generatedAt} EAT`, pageWidth - 14, 38, { align: "right" });
    };
    const drawHorizontalBars = (items, x, y, width, rowHeight, maxValue, colors = [chartOrange]) => {
      items.forEach((item, index) => {
        const yy = y + index * rowHeight;
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8);
        doc.text(String(item.label), x, yy + 3.5);
        const barX = x + 43;
        const barWidth = Math.max(0, (width - 65) * (maxValue ? item.value / maxValue : 0));
        doc.setFillColor(235, 229, 221);
        doc.roundedRect(barX, yy, width - 65, 5, 1, 1, "F");
        doc.setFillColor(...colors[index % colors.length]);
        if (barWidth > 0) doc.roundedRect(barX, yy, barWidth, 5, 1, 1, "F");
        doc.setFont("helvetica", "bold");
        doc.text(`${item.value} (${percentage(item.value, participants.length)})`, x + width, yy + 3.5, { align: "right" });
      });
    };

    const drawPieChart = (items, cx, cy, radius, legendX, legendY, colors) => {
      const total = items.reduce((sum, item) => sum + item.value, 0);
      if (!total) {
        doc.setFont("helvetica", "italic");
        doc.setFontSize(7);
        doc.text("No data", legendX, legendY + 3);
        return;
      }
      let angle = -Math.PI / 2;
      items.forEach((item, index) => {
        if (!item.value) return;
        const nextAngle = angle + (item.value / total) * Math.PI * 2;
        const color = colors[index % colors.length];
        doc.setFillColor(...color);
        const steps = Math.max(2, Math.ceil((nextAngle - angle) / (Math.PI / 24)));
        for (let step = 0; step < steps; step += 1) {
          const a1 = angle + (nextAngle - angle) * step / steps;
          const a2 = angle + (nextAngle - angle) * (step + 1) / steps;
          doc.triangle(
            cx, cy,
            cx + Math.cos(a1) * radius, cy + Math.sin(a1) * radius,
            cx + Math.cos(a2) * radius, cy + Math.sin(a2) * radius,
            "F"
          );
        }
        angle = nextAngle;
      });
      items.forEach((item, index) => {
        const yy = legendY + index * 7;
        doc.setFillColor(...colors[index % colors.length]);
        doc.rect(legendX, yy, 3.5, 3.5, "F");
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7);
        doc.setTextColor(45, 38, 32);
        doc.text(`${item.label}: ${item.value} (${percentage(item.value, total)})`, legendX + 5, yy + 3);
      });
    };

    // Page 1: age and gender bar + pie charts, with an age-by-gender table.
    drawReportHeader("TECHNICAL PARTICIPANT ANALYSIS");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text("Age distribution", 14, 51);
    drawHorizontalBars(ageLabels.map((label) => ({ label, value: ageCounts[label] })), 14, 57, 105, 10, Math.max(1, ...Object.values(ageCounts)), [chartOrange, chartBrown]);
    drawPieChart(ageLabels.map((label) => ({ label, value: ageCounts[label] })), 143, 77, 16, 163, 62, [chartBrown, chartOrange, [190, 145, 105], [215, 198, 178]]);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text("Gender distribution", 14, 108);
    drawHorizontalBars(["Ladies", "Gents", "Unspecified"].map((label) => ({ label, value: genderCounts[label] || 0 })), 14, 114, 105, 10, Math.max(1, ...Object.values(genderCounts)), [chartBrown, chartOrange]);
    drawPieChart(["Ladies", "Gents", "Unspecified"].map((label) => ({ label, value: genderCounts[label] || 0 })), 143, 130, 16, 163, 116, [chartBrown, chartOrange, [190, 145, 105]]);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text("Age group by gender", 14, 157);
    doc.autoTable({
      startY: 162,
      head: [["Age group", "Ladies", "Gents", "Total", "% of participants"]],
      body: ageLabels.map((label) => {
        const row = ageGender[label];
        return [label, row.Ladies, row.Gents, row.Total, percentage(row.Total, participants.length)];
      }),
      foot: [["TOTAL", genderCounts.Ladies, genderCounts.Gents, participants.length, "100%"]],
      theme: "grid",
      styles: { font: "helvetica", fontSize: 8, cellPadding: 2.2, textColor: [45, 38, 32] },
      headStyles: { fillColor: chartBrown, textColor: 255, fontStyle: "bold" },
      footStyles: { fillColor: chartCream, textColor: [45, 38, 32], fontStyle: "bold" },
      alternateRowStyles: { fillColor: chartCream },
      margin: { left: 14, right: 14, bottom: 15 },
    });

    // Page 2: ranked parish chart and a detailed, sortable-style summary table.
    doc.addPage();
    drawReportHeader("PARISH PARTICIPATION BREAKDOWN");
    const sortedParishes = [...parishCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text("Participants by parish — highest to lowest", 14, 51);
    // Keep the complete parish analysis on page 2. The ranked chart is a
    // compact visual of the leading parishes; the table below retains every parish.
    const visibleParishes = sortedParishes.slice(0, 11);
    const parishChartRowHeight = 5.4;
    drawHorizontalBars(
      visibleParishes.map(([label, value]) => ({ label: label.length > 22 ? `${label.slice(0, 19)}...` : label, value })),
      14, 56, pageWidth - 28, parishChartRowHeight, Math.max(1, ...sortedParishes.map(([, value]) => value)), [chartOrange, chartBrown]
    );
    const parishTableY = 56 + visibleParishes.length * parishChartRowHeight + 7;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.text("Detailed parish statistics", 14, parishTableY);
    doc.autoTable({
      startY: parishTableY + 4,
      head: [["Rank", "Parish", "Participants", "% of total"]],
      body: sortedParishes.map(([name, count], index) => [index + 1, name, count, percentage(count, participants.length)]),
      foot: [["", "TOTAL", participants.length, "100%"]],
      theme: "grid",
      styles: { font: "helvetica", fontSize: 6.5, cellPadding: 1.1, minCellHeight: 4, textColor: [45, 38, 32] },
      headStyles: { fillColor: chartBrown, textColor: 255, fontStyle: "bold" },
      footStyles: { fillColor: chartCream, textColor: [45, 38, 32], fontStyle: "bold" },
      alternateRowStyles: { fillColor: chartCream },
      columnStyles: { 0: { cellWidth: 15 }, 1: { cellWidth: 88 }, 2: { cellWidth: 35 }, 3: { cellWidth: 40 } },
      margin: { left: 14, right: 14, bottom: 15 },
    });

    // Continue the participant register directly beneath the analysis when
    // the current page has room; otherwise begin on the very next page.
    if (typeof doc.autoTable !== "function") {
      throw new Error("The PDF table component could not load. Refresh the page and try again.");
    }

    const pageHeight = doc.internal.pageSize.getHeight();
    const analysisEndY = doc.lastAutoTable?.finalY || 45;
    let firstStartY = analysisEndY + 9;
    let firstPageCapacity = Math.floor((pageHeight - 20 - (firstStartY + 17)) / 5.2);

    if (firstPageCapacity < 1) {
      firstStartY = 15;
      firstPageCapacity = 55;
    }

    const pageChunks = [];
    let consumed = 0;
    const firstRows = body.slice(0, Math.min(firstPageCapacity, body.length));
    if (firstRows.length) {
      pageChunks.push({ rows: firstRows, startY: firstStartY, samePage: firstStartY > 15 });
      consumed = firstRows.length;
    }
    for (let i = consumed; i < body.length; i += 55) {
      pageChunks.push({ rows: body.slice(i, i + 55), startY: 34, samePage: false });
    }

    pageChunks.forEach((chunk, pageIndex) => {
      if (pageIndex > 0 || !chunk.samePage) doc.addPage();
      const pageRows = chunk.rows;
      const headerY = chunk.startY;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(16);
      doc.text("GITHUNGURI PRESBYTERY Y-SUMMIT 2026", 14, headerY + 5);
      doc.setFontSize(12);
      doc.text("Registered Participants", 14, headerY + 12);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      const firstRowNumber = pageChunks.slice(0, pageIndex).reduce((sum, item) => sum + item.rows.length, 0) + 1;
      doc.text(`Participants ${firstRowNumber}–${firstRowNumber + pageRows.length - 1} of ${participants.length}`, 14, headerY + 19);
      doc.autoTable({
        startY: headerY + 24,
        head: [["Participant Name", "Parish"]],
        body: pageRows,
        theme: "grid",
        showHead: "everyPage",
        rowPageBreak: "avoid",
        styles: { font: "helvetica", fontSize: 6, cellPadding: 0.7, overflow: "ellipsize", minCellHeight: 3.6 },
        headStyles: { fillColor: [115, 63, 32], textColor: 255, fontStyle: "bold", cellPadding: 1 },
        alternateRowStyles: { fillColor: [248, 244, 238] },
        columnStyles: { 0: { cellWidth: 112 }, 1: { cellWidth: 72 } },
        margin: { top: headerY + 24, right: 12, bottom: 15, left: 12 },
        tableWidth: 184,
      });
    });

    // Add consistent page footers after all pages have been created.
    for (let page = 1; page <= doc.internal.getNumberOfPages(); page += 1) {
      doc.setPage(page);
      const pageHeight = doc.internal.pageSize.getHeight();
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.text("Y-Summit 2026 • Participants Registry", 12, pageHeight - 7);
      doc.text(`Page ${page} of ${doc.internal.getNumberOfPages()}`, doc.internal.pageSize.getWidth() - 12, pageHeight - 7, { align: "right" });
    }

    if (printWindow) {
      doc.autoPrint();
      printWindow.location.href = doc.output("bloburl");
      showSuccess(`Print-ready list prepared: ${participants.length} participants.`);
    } else {
      doc.save(`y-summit-participants-${new Date().toISOString().slice(0, 10)}.pdf`);
      showSuccess(`PDF downloaded: ${participants.length} participants.`);
    }
  } catch (err) {
    showError(err.message || "Could not export the participant PDF.");
  } finally {
    if (button) {
      button.disabled = false;
      button.innerHTML = originalLabel || '<i class="fa-solid fa-file-pdf"></i> Download Participants PDF';
    }
  }
}

$("exportParticipantsPdf")?.addEventListener("click", exportAllFilteredParticipantsPdf);
$("printParticipantsList")?.addEventListener("click", () => {
  const printWindow = window.open("about:blank", "_blank");
  if (!printWindow) {
    showError("Allow pop-ups for this site to print the participant list.");
    return;
  }
  exportAllFilteredParticipantsPdf(printWindow);
});
