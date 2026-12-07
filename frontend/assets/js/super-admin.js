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

await Promise.all([loadAdmins(), loadParishSlots(), loadJudgeParishes(), loadJudges(), loadJudgingCriteria()]);
$("createJudgeForm").addEventListener("submit", createJudge); $("saveJudgingCriteria").addEventListener("click", saveJudgingCriteria);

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

async function loadJudgeParishes(){try{const{items=[]}=await apiFetch("/structure/parishes");$("judgeParish").innerHTML='<option value="">Choose a parish</option>'+items.map(p=>`<option value="${p.id}">${escapeHtml(p.name)}</option>`).join("");}catch(e){showError(e.message||"Could not load parishes.");}}
async function createJudge(e){e.preventDefault();const b=e.submitter;if(b)b.disabled=true;const body={fullName:$("judgeName").value.trim(),email:$("judgeEmail").value.trim(),phone:$("judgePhone").value.trim(),password:$("judgePassword").value,parishId:Number($("judgeParish").value),category:$("judgeCategory").value};try{await apiFetch("/judging/judges",{method:"POST",body});showSuccess("Judge created with parish and competition restrictions.");e.target.reset();await loadJudges();}catch(x){showError(x.message||"Could not create judge.");}finally{if(b)b.disabled=false;}}
async function loadJudges(){try{const{judges=[]}=await apiFetch("/judging/judges");$("judgeTableBody").innerHTML=judges.map(j=>`<tr data-id="${escapeHtml(j.id)}"><td>${escapeHtml(j.fullName)}<br><small>${escapeHtml(j.email)}</small></td><td>${escapeHtml(j.judgingCategory||"Not assigned")}</td><td>${escapeHtml(j.parishName||"Not assigned")}</td><td>${Number(j.marked||0)}</td><td>${j.isActive?"Active":"Disabled"}</td><td><button class="btn btn-outline btn-sm" data-toggle type="button">${j.isActive?"Disable":"Enable"}</button></td></tr>`).join("")||'<tr><td colspan="6">No judges created yet.</td></tr>';$("judgeTableBody").querySelectorAll("[data-toggle]").forEach(btn=>btn.addEventListener("click",async()=>{const row=btn.closest("tr"),j=judges.find(x=>x.id===row.dataset.id);btn.disabled=true;try{await apiFetch(`/judging/judges/${j.id}`,{method:"PATCH",body:{isActive:!j.isActive}});showSuccess(j.isActive?"Judge disabled.":"Judge enabled.");await loadJudges();}catch(e){showError(e.message||"Could not update judge.");btn.disabled=false;}}));}catch(e){$("judgeTableBody").innerHTML='<tr><td colspan="6">Could not load judges.</td></tr>';}}
function parseCriteria(v){return v.split(/\r?\n/).map(x=>x.trim()).filter(Boolean).map((line,i)=>{const p=line.split("|"),label=(p[0]||"").trim(),weight=Number((p[1]||"").trim());if(p.length!==2||!label||!Number.isFinite(weight)||weight<=0||weight>100)throw Error(`Line ${i+1}: use Criterion name | Weight.`);return{key:label.toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_|_$/g,""),label,weight};});}
async function loadJudgingCriteria(){try{const{criteria={}}=await apiFetch("/judging/config");$("danceCriteria").value=(criteria.Dance||[]).map(c=>`${c.label} | ${c.weight}`).join("\n");$("folkCriteria").value=(criteria["Folk Song"]||[]).map(c=>`${c.label} | ${c.weight}`).join("\n");}catch(e){$("criteriaNotice").textContent=e.message||"Could not load criteria.";}}
async function saveJudgingCriteria(){const b=$("saveJudgingCriteria");b.disabled=true;try{const criteria={Dance:parseCriteria($("danceCriteria").value),"Folk Song":parseCriteria($("folkCriteria").value)};for(const [cat,rows]of Object.entries(criteria)){const sum=rows.reduce((a,x)=>a+x.weight,0);if(Math.abs(sum-100)>.0001)throw Error(`${cat} criteria total ${sum}%; must be 100%.`);if(new Set(rows.map(x=>x.key)).size!==rows.length)throw Error(`${cat} has duplicate criterion names.`);}await apiFetch("/judging/config",{method:"PUT",body:{criteria}});$("criteriaNotice").textContent="Criteria saved.";showSuccess("Judging criteria saved.");}catch(e){$("criteriaNotice").textContent=e.message||"Could not save criteria.";showError(e.message||"Could not save criteria.");}finally{b.disabled=false;}}
