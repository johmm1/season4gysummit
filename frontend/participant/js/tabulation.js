// Participant-facing read-only parish tabulation. Uses the same saved results as admin.
import { requireSession, wireLogoutButton } from "../../assets/js/auth.js";
import { apiFetch, escapeHtml, $ } from "../../assets/js/utils.js";

const user = await requireSession();
if (user) {
  wireLogoutButton();
  $("participantName").textContent = user.fullName || "Participant";
  $("participantParish").textContent = user.Parish?.name || user.Church?.name || "—";
  if (user.avatarUrl) $("participantPhoto").src = user.avatarUrl;
  $("refreshTabulation").addEventListener("click", load);
  await load();
}

const COMPETITIONS = ["Football", "Folk Song", "Dance", "Modelling"];
const displayName = (category) => category === "Folk Song" ? "Folk Songs" : category;

async function load() {
  const status = $("tabulationStatus");
  status.textContent = "Loading the latest official parish results…";
  $("tabulationSummary").innerHTML = "";
  try {
    const data = await apiFetch("/judging/tabulation");
    const categories = data.categories || COMPETITIONS;
    if (!data.published) {
      const remaining = Number(data.remainingEntries ?? 0);
      $("tabulationSummary").innerHTML =
        '<div class="judge-help"><strong>Official results are not published yet.</strong><p>The complete results will appear here after the organisers save every parish entry for all four competitions.</p><p><strong>' +
        Number(data.savedEntries || 0) + ' / ' + Number(data.expectedEntries || 44) +
        '</strong> entries saved · <strong>' + remaining + '</strong> entries remaining.</p><p>Each parish must have a position from 1–11 or 0 for non-participation in Football, Folk Songs, Dance and Modelling.</p></div>';
      $("tabulationTable").innerHTML = "";
      status.textContent = "Waiting for all 44 parish competition entries.";
      return;
    }
    const parishes = data.parishes || [];
    const heading = categories.map((category) =>
      "<th>" + escapeHtml(displayName(category)) + "<br><small>Points /11</small></th>"
    ).join("");
    const body = parishes.map((parish) => {
      const cells = categories.map((category) => {
        const score = parish.scores?.[category];
        return "<td>" + (score === null || score === undefined ? '<span class="muted">Pending</span>' : "<strong>" + Number(score) + "</strong>") + "</td>";
      }).join("");
      return "<tr><td>" + escapeHtml(parish.name) + "</td>" + cells +
        '<td><strong>' + (parish.total === null ? "Pending" : Number(parish.total) + " / 44") + "</strong></td>" +
        "<td>" + (parish.rank === null ? "—" : " " + parish.rank) + "</td></tr>";
    }).join("");
    $("tabulationSummary").innerHTML =
      '<div class="table-responsive"><table class="standings-table"><thead><tr><th>Parish</th>' + heading +
      "<th>Total /44</th><th>Overall position</th></tr></thead><tbody>" +
      (body || '<tr><td colspan="7">No participating parishes are available.</td></tr>') +
      "</tbody></table></div>" +
      '<p class="judge-help">Each competition is scored out of 11. The four competition scores add up to a maximum of 44 points. A parish receives 0 for a competition only when the admin records non-participation. Totals and overall positions appear once all four competition scores are saved.</p>';
    $("tabulationTable").innerHTML = "";
    status.textContent = (data.completeCount || 0) + " of " + (data.totalParishes || parishes.length) +
      " parishes have complete results · Last refreshed: " + new Date().toLocaleString("en-KE");
  } catch (err) {
    status.textContent = err.message || "Could not load the official tabulation.";
  }
}
