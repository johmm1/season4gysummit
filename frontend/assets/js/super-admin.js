import { requireAdminSession, wireLogoutButton } from "./auth.js";
import { apiFetch, showError, showSuccess, escapeHtml } from "./utils.js";

const admin = await requireAdminSession();
if (!admin) throw new Error("Not signed in");
if (admin.role !== "SUPER_ADMIN") {
  document.querySelector(".admin-main").innerHTML = '<section class="dashboard-panel"><h1>Access restricted</h1><p>Only Super Administrators can open this page.</p><a class="btn btn-primary" href="dashboard.html">Return to dashboard</a></section>';
  throw new Error("Super Administrator access required");
}

wireLogoutButton();
const $ = (id) => document.getElementById(id);
$("adminName").textContent = admin.fullName || "Super Admin";
$("adminRole").textContent = "SUPER ADMIN";

// Wire controls before any network request so the criteria buttons remain responsive even if another panel is slow.
$("createJudgeForm").addEventListener("submit", createJudge);
$("saveJudgingCriteria").addEventListener("click", saveJudgingCriteria);
$("addDanceCriterion").addEventListener("click", (event) => { event.preventDefault(); addCriterionRow("Dance"); });
$("addFolkCriterion").addEventListener("click", (event) => { event.preventDefault(); addCriterionRow("Folk Song"); });
await Promise.all([loadAdmins(), loadParishSlots(), loadJudges(), loadJudgingCriteria()]);

$("createAdminForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.submitter;
  if (button) button.disabled = true;
  try {
    await apiFetch("/admin/admins", {
      method: "POST",
      body: {
        fullName: $("newAdminName").value.trim(),
        email: $("adminEmail").value.trim(),
        phone: $("adminPhone").value.trim(),
        role: $("newAdminRole").value,
        temporaryPassword: crypto.randomUUID().slice(0, 16),
      },
    });
    showSuccess("Administrator account created. They can set their password using Forgot password.");
    event.target.reset();
    $("adminPhone").value = "0700000000";
    await loadAdmins();
  } catch (error) {
    showError(error.message || "Could not create administrator.");
  } finally {
    if (button) button.disabled = false;
  }
});

$("addSlotsForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.submitter;
  if (button) button.disabled = true;
  try {
    await apiFetch("/admission/codes/add-capacity", {
      method: "POST",
      body: {
        parishId: Number($("slotParish").value),
        additionalSlots: Number($("extraSlots").value),
      },
    });
    showSuccess("Additional parish slots added.");
    $("slotNotice").textContent = "Capacity saved successfully.";
    await loadParishSlots();
  } catch (error) {
    showError(error.message || "Could not add parish slots.");
  } finally {
    if (button) button.disabled = false;
  }
});

async function loadAdmins() {
  try {
    const { admins } = await apiFetch("/admin/admins");
    $("adminTableBody").innerHTML = admins.filter((item) => item.role !== "JUDGE").map((item) => `
      <tr><td>${escapeHtml(item.fullName)}</td><td>${escapeHtml(item.email)}</td>
      <td>${escapeHtml(item.role)}</td><td>${item.isActive ? "Active" : "Disabled"}</td></tr>`).join("")
      || '<tr><td colspan="4">No administrator accounts found.</td></tr>';
  } catch (error) {
    $("adminTableBody").innerHTML = '<tr><td colspan="4">Could not load administrator accounts.</td></tr>';
    console.error(error);
  }
}

async function loadParishSlots() {
  try {
    const { items = [], parishes = [] } = await apiFetch("/admission/codes");
    const select = $("slotParish");
    const selected = select.value;
    select.innerHTML = '<option value="">Choose a parish</option>' + parishes.map((p) =>
      `<option value="${p.parishId}">${escapeHtml(p.parish)}</option>`).join("");
    if (parishes.some((p) => String(p.parishId) === selected)) select.value = selected;
    $("slotsSummary").innerHTML = parishes.map((p) =>
      `<tr><td>${escapeHtml(p.parish)}</td><td>${Number(p.total).toLocaleString("en-KE")}</td>
      <td>${Number(p.used).toLocaleString("en-KE")}</td><td>${Number(p.remaining).toLocaleString("en-KE")}</td></tr>`
    ).join("") || '<tr><td colspan="4">No parishes found.</td></tr>';
    const total = parishes.reduce((sum, p) => sum + Number(p.total || 0), 0);
    const used = parishes.reduce((sum, p) => sum + Number(p.used || 0), 0);
    $("slotNotice").textContent = `Total allocation: ${total} slots · Used: ${used} · Remaining: ${Math.max(0, total-used)}`;
  } catch (error) {
    $("slotNotice").textContent = "Could not load parish slot allocations.";
    $("slotsSummary").innerHTML = '<tr><td colspan="4">Could not load capacity summary.</td></tr>';
    console.error(error);
  }
}

async function createJudge(e){e.preventDefault();const b=e.submitter;if(b)b.disabled=true;const body={fullName:$("judgeName").value.trim(),email:$("judgeEmail").value.trim(),phone:$("judgePhone").value.trim(),password:$("judgePassword").value,category:$("judgeCategory").value};try{await apiFetch("/judging/judges",{method:"POST",body});showSuccess("Judge created and assigned to the selected competition across all parishes.");e.target.reset();await loadJudges();}catch(x){showError(x.message||"Could not create judge.");}finally{if(b)b.disabled=false;}}
async function loadJudges(){try{const{judges=[]}=await apiFetch("/judging/judges");$("judgeTableBody").innerHTML=judges.map(j=>`<tr data-id="${escapeHtml(j.id)}"><td>${escapeHtml(j.fullName)}<br><small>${escapeHtml(j.email)}</small></td><td>${escapeHtml(j.judgingCategory||"Not assigned")}</td><td>${Number(j.marked||0)}</td><td>${j.isActive?"Active":"Disabled"}</td><td><button class="btn btn-outline btn-sm" data-toggle type="button">${j.isActive?"Disable":"Enable"}</button></td></tr>`).join("")||'<tr><td colspan="5">No judges created yet.</td></tr>';$("judgeTableBody").querySelectorAll("[data-toggle]").forEach(btn=>btn.addEventListener("click",async()=>{const row=btn.closest("tr"),j=judges.find(x=>x.id===row.dataset.id);btn.disabled=true;try{await apiFetch(`/judging/judges/${j.id}`,{method:"PATCH",body:{isActive:!j.isActive}});showSuccess(j.isActive?"Judge disabled.":"Judge enabled.");await loadJudges();}catch(e){showError(e.message||"Could not update judge.");btn.disabled=false;}}));}catch(e){$("judgeTableBody").innerHTML='<tr><td colspan="5">Could not load judges.</td></tr>';}}
function addCriterionRow(category, criterion = { label: "", weight: "" }) {
  const body = $(category === "Dance" ? "danceCriteriaRows" : "folkCriteriaRows");
  const row = document.createElement("tr");
  row.innerHTML = `<td><input type="text" class="criterion-label" maxlength="120" placeholder="Enter criterion" value="${escapeHtml(criterion.label || "")}" aria-label="Criterion name"></td><td><input type="number" class="criterion-weight" min="0.01" max="100" step="0.01" placeholder="e.g. 25" value="${criterion.weight ?? ""}" aria-label="Marks allocation percentage"></td><td><button type="button" class="btn btn-outline btn-sm remove-criterion" aria-label="Remove criterion"><i class="fa-solid fa-trash"></i></button></td>`;
  body.appendChild(row);
  row.querySelectorAll("input").forEach(input => input.addEventListener("input", () => updateCriteriaTotal(category)));
  row.querySelector(".remove-criterion").addEventListener("click", () => { row.remove(); updateCriteriaTotal(category); });
  updateCriteriaTotal(category);
}
function updateCriteriaTotal(category) {
  const body = $(category === "Dance" ? "danceCriteriaRows" : "folkCriteriaRows");
  const totalEl = $(category === "Dance" ? "danceCriteriaTotal" : "folkCriteriaTotal");
  const total = [...body.querySelectorAll(".criterion-weight")].reduce((sum, input) => sum + (Number(input.value) || 0), 0);
  totalEl.textContent = `Total: ${Number(total.toFixed(2))}%`;
  totalEl.style.color = Math.abs(total - 100) < 0.0001 ? "var(--success)" : "var(--danger)";
}
function readCriteriaRows(category) {
  const body = $(category === "Dance" ? "danceCriteriaRows" : "folkCriteriaRows");
  return [...body.querySelectorAll("tr")].map((row, i) => {
    const label = row.querySelector(".criterion-label").value.trim();
    const weight = Number(row.querySelector(".criterion-weight").value);
    if (!label || !Number.isFinite(weight) || weight <= 0 || weight > 100) throw Error(`${category}, row ${i + 1}: enter a criterion and a percentage above 0 and up to 100.`);
    return { key: label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""), label, weight };
  });
}
async function loadJudgingCriteria() {
  try {
    const { criteria = {} } = await apiFetch("/judging/config");
    for (const category of ["Dance", "Folk Song"]) {
      const rows = criteria[category] || [];
      const body = $(category === "Dance" ? "danceCriteriaRows" : "folkCriteriaRows");
      body.innerHTML = "";
      (rows.length ? rows : [{ label: "", weight: "" }]).forEach(item => addCriterionRow(category, item));
      updateCriteriaTotal(category);
    }
  } catch (e) { $("criteriaNotice").textContent = e.message || "Could not load criteria."; }
}
async function saveJudgingCriteria() {
  const button = $("saveJudgingCriteria");
  button.disabled = true;
  try {
    const criteria = { Dance: readCriteriaRows("Dance"), "Folk Song": readCriteriaRows("Folk Song") };
    for (const [category, rows] of Object.entries(criteria)) {
      const total = rows.reduce((sum, item) => sum + item.weight, 0);
      if (Math.abs(total - 100) > 0.0001) throw Error(`${category} criteria total ${Number(total.toFixed(2))}%; it must equal 100%.`);
      if (new Set(rows.map(item => item.key)).size !== rows.length) throw Error(`${category} has duplicate criterion names.`);
    }
    await apiFetch("/judging/config", { method: "PUT", body: { criteria } });
    $("criteriaNotice").textContent = "Criteria saved. Judges will see the updated marking sheet.";
    showSuccess("Judging criteria saved.");
  } catch (e) { $("criteriaNotice").textContent = e.message || "Could not save criteria."; showError(e.message || "Could not save criteria."); }
  finally { button.disabled = false; }
}