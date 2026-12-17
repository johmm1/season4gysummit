import { requireAdminSession, wireLogoutButton } from "./auth.js";
import { apiFetch, showError, showSuccess, escapeHtml } from "./utils.js";
const admin = await requireAdminSession();
if (!admin) throw new Error("Not signed in");
wireLogoutButton();
const $ = id => document.getElementById(id);
const kes = n => "KSh " + Number(n || 0).toLocaleString("en-KE");
const toDisplayDate = value => {
  const match = String(value || "").match(/^(\\d{4})-(\\d{2})-(\\d{2})/);
  return match ? `${match[3]}/${match[2]}/${match[1].slice(-2)}` : String(value || "");
};
const toApiDate = value => {
  const match = String(value || "").trim().match(/^(\\d{2})\\/(\\d{2})\\/(\\d{2})$/);
  if (!match) throw new Error("Enter the date as DD/MM/YY.");
  const day = Number(match[1]), month = Number(match[2]), year = 2000 + Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new Error("Enter a valid date as DD/MM/YY.");
  }
  return `${year}-${match[2]}-${match[1]}`;
};
const setTodayDate = () => {
  const now = new Date();
  $("entryDate").value = `${String(now.getDate()).padStart(2,"0")}/${String(now.getMonth()+1).padStart(2,"0")}/${String(now.getFullYear()).slice(-2)}`;
};
setTodayDate();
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
      "<tr><td>" + escapeHtml(toDisplayDate(x.entryDate)) + "</td><td>" + (x.entryType === "INCOME" ? "Income" : "Expenditure") +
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
      entryDate: toApiDate($("entryDate").value)
    }});
    $("cashbookForm").reset();
    setTodayDate();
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