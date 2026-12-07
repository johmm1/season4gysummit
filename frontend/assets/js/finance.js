import { requireAdminSession, wireLogoutButton } from "./auth.js";
import { apiFetch, showError, showSuccess, escapeHtml } from "./utils.js";
const admin = await requireAdminSession();
if (!admin) throw new Error("Not signed in");
wireLogoutButton();
const $ = id => document.getElementById(id);
const kes = n => "KSh " + Number(n || 0).toLocaleString("en-KE");
$("entryDate").value = new Date().toISOString().slice(0,10);
async function loadAccounts() {
  try {
    const d = await apiFetch("/finance/accounts");
    $("expectedRevenue").textContent = kes(d.expectedRevenue);
    $("expectedNote").textContent = d.participants + " registered × " + kes(d.feePerParticipant);
    $("received").textContent = kes(d.received);
    $("income").textContent = kes(d.income);
    $("expenditure").textContent = kes(d.expenditure);
    $("balance").textContent = kes(d.balance);
    const rows = d.entries || [];
    $("cashbookRows").innerHTML = rows.length ? rows.map(x =>
      "<tr><td>" + escapeHtml(x.entryDate) + "</td><td>" + (x.entryType === "INCOME" ? "Income" : "Expenditure") +
      "</td><td>" + escapeHtml(x.description) + "</td><td>" + escapeHtml(x.category || "—") +
      "</td><td>" + kes(x.amount) + "</td><td><button type='button' data-delete='" + x.id +
      "' aria-label='Delete entry'>Delete</button></td></tr>"
    ).join("") : "<tr><td colspan='6'>No cashbook entries recorded yet.</td></tr>";
  } catch (err) { showError(err.message || "Could not load finance accounts."); }
}
$("cashbookForm").addEventListener("submit", async e => {
  e.preventDefault();
  const btn = $("saveEntry"); btn.disabled = true;
  try {
    await apiFetch("/finance/accounts", { method: "POST", body: {
      entryType: $("entryType").value, amount: Number($("entryAmount").value),
      description: $("entryDescription").value.trim(), category: $("entryCategory").value.trim(),
      entryDate: $("entryDate").value
    }});
    $("cashbookForm").reset();
    $("entryDate").value = new Date().toISOString().slice(0,10);
    showSuccess("Cashbook entry saved."); await loadAccounts();
  } catch (err) { showError(err.message || "Could not save entry."); }
  finally { btn.disabled = false; }
});
$("cashbookRows").addEventListener("click", async e => {
  const b = e.target.closest("[data-delete]"); if (!b) return;
  if (!confirm("Delete this cashbook entry?")) return;
  try { await apiFetch("/finance/accounts/" + encodeURIComponent(b.dataset.delete), { method: "DELETE" }); showSuccess("Entry deleted."); await loadAccounts(); }
  catch (err) { showError(err.message || "Could not delete entry."); }
});
loadAccounts();