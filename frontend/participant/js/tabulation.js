// Participant-facing read-only tabulation.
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
function labelRound(round){return round==="FINAL"?"Grand Final":round==="GROUP"?"Heat":round||"—";}
async function load(){
  $("tabulationStatus").textContent="Loading latest results…";
  try{
    const {categories}=await apiFetch("/judging/tabulation");
    const blocks=[];
    for(const [category,data] of Object.entries(categories||{})){
      const final=data.final||{};
      const winner=final.winner?'<p><strong>Grand Final winner:</strong> '+escapeHtml(final.winner.team)+' — '+Number(final.winner.average).toFixed(2)+'/100</p>':final.tie?'<p><strong>Grand Final:</strong> Tie between '+final.ranked.map(r=>escapeHtml(r.team)).join(", ")+'</p>': '<p>Grand Final result pending.</p>';
      const rows=(data.ranked||[]).map(r=>{
      const breakdown=(r.criteria||[]).map(c=>'<li>'+escapeHtml(c.label)+': <strong>'+(c.average===null?'Pending':Number(c.average).toFixed(2)+'/10')+'</strong></li>').join('');
      return '<tr><td>'+r.rank+'</td><td>'+escapeHtml(r.team)+'</td><td>'+escapeHtml(labelRound(r.round))+(r.group?' · '+escapeHtml(r.group):'')+'</td><td>'+(r.average===null?'Pending':Number(r.average).toFixed(2)+'/100')+'</td><td>'+(r.positionPoints===11?'11':'—')+'</td><td>'+(r.judges||0)+'</td></tr><tr><td colspan="6"><details><summary>View judging criteria breakdown</summary><ul>'+(breakdown||'<li>No marks submitted yet.</li>')+'</ul></details></td></tr>';
    }).join("");
      const waiting=(data.unmarked||[]).length?'<p>Awaiting marks: '+data.unmarked.map(x=>escapeHtml(x.team)).join(", ")+'</p>':'';
      blocks.push('<section class="card"><div class="card-header"><h3>'+escapeHtml(category)+'</h3></div>'+winner+'<div class="table-responsive"><table class="standings-table"><thead><tr><th>Position</th><th>Parish / Team</th><th>Round</th><th>Average score</th><th>Position points</th><th>Judges marked</th></tr></thead><tbody>'+ (rows||'<tr><td colspan="6">No results published yet.</td></tr>')+'</tbody></table></div>'+waiting+'<p><small>'+(final.complete?'Grand Final marking complete.':'Grand Final result is provisional until marking is complete.')+'</small></p></section>');
    }
    $("tabulationSummary").innerHTML=blocks.join("")||"<p>No tabulation available yet.</p>";
    $("tabulationTable").innerHTML="";
    $("tabulationStatus").textContent="Last refreshed: "+new Date().toLocaleString("en-KE");
  }catch(err){$("tabulationStatus").textContent=err.message||"Could not load tabulation.";}
}
