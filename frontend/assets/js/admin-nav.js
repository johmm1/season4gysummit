// Y-Summit Season 4 2026 — one shared admin sidebar menu.
(function () {
  var ITEMS = [
    ["dashboard.html", "fa-chart-line", "Dashboard"],
    ["admissions.html", "fa-door-open", "Admissions"],
    ["participants.html", "fa-users", "Participants"],
    ["finance.html", "fa-money-bill-transfer", "Finance"],
    ["sports.html", "fa-futbol", "Sports"],
    ["sports.html?category=Football", "fa-futbol", "Football"],
    ["judges.html?category=Folk%20Song", "fa-music", "Folk Songs"],
    ["judges.html?category=Dance", "fa-person-running", "Dance"],
    ["judges.html?category=Modelling", "fa-star", "Modelling"],
    ["judges.html", "fa-ranking-star", "Results"],
    ["reports.html", "fa-file-pdf", "Reports"],
    ["gallery.html", "fa-images", "Gallery"],
    ["announcements.html", "fa-bullhorn", "Announcements"],
    ["communications.html", "fa-comments", "Communications"],
    ["structure.html", "fa-church", "Structure"],
    ["settings.html", "fa-gear", "Settings"],
    ["super-admin.html", "fa-user-shield", "Super Admin"]
  ];
  var nav = document.querySelector(".sidebar nav");
  if (!nav) return;
  var current = (location.pathname.split("/").pop() || "dashboard.html").toLowerCase();
  var selectedCategory = new URLSearchParams(location.search).get("category") || "";
  nav.innerHTML = ITEMS.map(function (item) {
    var target = item[0].split("?")[0].toLowerCase();
    var category = new URLSearchParams(item[0].split("?")[1] || "").get("category") || "";
    var active = target === current && (category ? category === selectedCategory : !selectedCategory) ? ' class="active" aria-current="page"' : "";
    return '<a href="' + item[0] + '"' + active + '><i class="fa-solid ' + item[1] + '"></i> ' + item[2] + "</a>";
  }).join("");
})();
