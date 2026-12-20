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

const FINAL_RESULTS = [
  ["Githiga",9,"3",5,"7",11,"1",10,35],
  ["Kahunira",11,"1",4,"8",9,"3",5,29],
  ["Githunguri",10,"2",3,"11",8,"4",7,28],
  ["Gathanji",5,"8",11,"1",0,"—",11,27],
  ["Gathangari",6,"5",7,"5",6,"6",7,26],
  ["Kagaa",8,"6",10,"2",5,"7",2,25],
  ["Riara",7,"4",6,"6",10,"2",1,24],
  ["Gathaithi",0,"9",8,"4",7,"5",9,24],
  ["Kamburu",4,"7",3,"9",4,"8",6,17],
  ["Matuguta",0,"11",9,"3",0,"—",4,13],
  ["Karuthi",0,"10",3,"10",0,"—",3,6]
];
const FOOTBALL_RESULTS = [
  ["1st Knock-out","Riara vs Githunguri","1 : 0"],
  ["1st Knock-out","Gathaithi vs Kahunira","2 : 1"],
  ["1st Knock-out","Kagaa vs Kamburu","1 : 0"],
  ["1st Knock-out","Gathanji vs Karuthi","1 : 0"],
  ["1st Knock-out","Githiga vs Gathangari","0 : 0 · Pen 3–4"],
  ["2nd Knock-out","Kagaa vs Gathaithi","2 : 2 · Pen 3–2"],
  ["2nd Knock-out","Riara vs Gathanji","1 : 4"],
  ["2nd Knock-out","Matuguta vs Gathangari","1 : 1 · Pen 5–4"],
  ["Semi-Final","Kagaa vs Gathaithi","1 : 0"],
  ["Semi-Final","Gathanji vs Matuguta","0 : 0 · Pen 5–4"],
  ["Final","Gathanji vs Kagaa","1 : 0"]
];
const INDIVIDUAL_AWARDS = [
  ["Most Disciplined Team","Kagaa"],
  ["Best Back Defender","Kelvin Githigi (Maestro) – Gathanji"],
  ["Best Goal Keeper","Charles Mutwi – Kagaa"],
  ["Best Midfielder","Samuel Muturi – Gathanji"],
  ["Best Striker","Geoffrey – Kagaa"],
  ["Top Scorer","Ndikins Kibui (3 goals) – Gathanji"]
];
function renderPublishedFinalResults() {
  const root = $("publishedFinalResults");
  if (!root) return;
  const rows = FINAL_RESULTS.map((r) => `<tr><td>${1 + FINAL_RESULTS.filter(other => other[8] > r[8]).length}</td><td><strong>${escapeHtml(r[0])}</strong></td><td>${r[1]} (Pos. ${r[2]})</td><td>${r[3]} pts (Pos. ${r[4]})</td><td>${r[5]} (Pos. ${r[6]})</td><td>${r[7]}</td><td><strong>${r[8]}</strong></td></tr>`).join("");
  const matches = FOOTBALL_RESULTS.map(r => `<tr><td>${r[0]}</td><td>${escapeHtml(r[1])}</td><td>${r[2]}</td></tr>`).join("");
  const awards = INDIVIDUAL_AWARDS.map(r => `<tr><td>${escapeHtml(r[0])}</td><td><strong>${escapeHtml(r[1])}</strong></td></tr>`).join("");
  root.innerHTML = `
    <h4>Combined Overall Results</h4>
    <p>Folk Song + Football + Dance + Modelling · Total marks are the sum of the four competitions.</p>
    <div class="table-responsive"><table class="parish-results-table"><thead><tr><th>Position</th><th>Church</th><th>Folk Song</th><th>Football</th><th>Dance</th><th>Modelling</th><th>Total Marks</th></tr></thead><tbody>${rows}</tbody></table></div>
    <h4 style="margin-top:26px">Football Results</h4>
    <div class="table-responsive"><table class="parish-results-table"><thead><tr><th>Stage</th><th>Match</th><th>Score</th></tr></thead><tbody>${matches}</tbody></table></div>
    <h4 style="margin-top:26px">Individual Recognitions</h4>
    <div class="table-responsive"><table class="parish-results-table"><thead><tr><th>Award</th><th>Winner</th></tr></thead><tbody>${awards}</tbody></table></div>
    <p class="judge-help">These are the published final results supplied for GYS 2026. The live competition matrix below remains connected to the organisers' saved tabulation.</p>`;
}

if (user) renderPublishedFinalResults();

const displayName = (category) => category === "Folk Song" ? "Folk Songs" : category;
const ordinal = (n) => n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th";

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
      '<th>' + escapeHtml(displayName(category)) + '<br><small>Position · Points /11</small></th>'
    ).join("");
    const body = parishes.map((parish) => {
      const cells = categories.map((category) => {
        const position = parish.positions?.[category];
        const points = parish.scores?.[category];
        const value = position === null || position === undefined ? "—" :
          (Number(position) === 0 ? "0 (No participation)" : String(position) + ordinal(Number(position)));
        const pointsText = points === null || points === undefined ? "Pending" : String(Number(points));
        return '<td><strong>' + escapeHtml(value) + '</strong><br><small>' + escapeHtml(pointsText) + ' pts</small></td>';
      }).join("");
      return '<tr><td>' + escapeHtml(parish.name) + '</td>' + cells +
        '<td class="parish-results-total">' + (parish.total === null ? "Pending" : Number(parish.total) + " / 44") + '</td>' +
        '<td class="parish-results-rank">' + (parish.rank === null ? "—" : String(parish.rank)) + '</td></tr>';
    }).join("");
    $("tabulationSummary").innerHTML =
      '<div class="table-responsive"><table class="parish-results-table"><thead><tr><th>Parish</th>' + heading +
      '<th>Total / 44 points</th><th>Overall position</th></tr></thead><tbody>' +
      (body || '<tr><td colspan="7">No participating parishes are available.</td></tr>') +
      '</tbody></table></div>' +
      '<p class="judge-help">This is the same parish-by-competition matrix used by the organisers. Competition cells show the recorded finishing position and points awarded. A non-participating parish is shown as 0. Total points are out of 44.</p>';
    $("tabulationTable").innerHTML = "";
    status.textContent = (data.completeCount || 0) + " of " + (data.totalParishes || parishes.length) +
      " parishes have complete results · Last refreshed: " + new Date().toLocaleString("en-KE");
  } catch (err) {
    status.textContent = err.message || "Could not load the official tabulation.";
  }
}
