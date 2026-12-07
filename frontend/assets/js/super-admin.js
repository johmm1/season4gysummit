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

await Promise.all([loadAdmins(), loadParishSlots()]);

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
    $("adminTableBody").innerHTML = admins.map((item) => `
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
