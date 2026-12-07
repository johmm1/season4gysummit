// Y-Summit Season 4 2026 — shared app-shell behavior for the admin and
// participant portals: the sidebar toggle button and the footer.
//
// One file for both sections (rather than duplicating this in 16
// separate pages) so the two portals share one exact behavior and
// look, and a future page gets both automatically just by including
// this script and the button markup.
//
// Toggle mechanic: clicking the button flips a single class on
// <body>, "sidebar-toggled". What that class means is entirely up to
// the CSS (admin.css / participants/layout.css), which interprets it
// oppositely depending on screen width — hide-to-expand-content on a
// wide screen, show-as-overlay on a narrow one. This script doesn't
// need to know or care which; it only flips the class.

document.addEventListener("DOMContentLoaded", () => {
  initSidebarToggle();
  applySuperAdminProfileIcon();
  ensureSuperAdminMenuLink();
  injectFooter();
  initThemeSwitcher();
  trackPageView();
});

/**
 * Ensure Super Admin has a reliable menu entry even on older admin pages
 * whose sidebar is not yet using the shared admin-nav renderer.
 */
async function ensureSuperAdminMenuLink() {
  const nav = document.querySelector(".sidebar nav, .sidebar-nav");
  if (!nav) return;
  try {
    const response = await fetch("/api/auth/me", { credentials: "include", cache: "no-store" });
    if (!response.ok) return;
    const payload = await response.json();
    const role = String(payload.user?.role || "").toUpperCase();
    if (role !== "SUPER_ADMIN") return;
    if (nav.querySelector('a[href$="super-admin.html"]')) return;
    const link = document.createElement("a");
    link.href = "super-admin.html";
    link.innerHTML = '<i class="fa-solid fa-user-shield"></i> Super Admin';
    if ((location.pathname.split("/").pop() || "").toLowerCase() === "super-admin.html") {
      link.classList.add("active");
      link.setAttribute("aria-current", "page");
    }
    nav.appendChild(link);
  } catch (error) {
    console.warn("Could not add Super Admin menu link:", error);
  }
}

function initSidebarToggle() {
  const toggleBtn = document.getElementById("mobileMenuToggle");
  const sidebar = document.querySelector(".sidebar");
  if (!toggleBtn || !sidebar) return;

  // Created here rather than in every page's HTML: it's purely a click
  // target for "close the menu on mobile", not real page content.
  const backdrop = document.createElement("div");
  backdrop.className = "sidebar-backdrop";
  document.body.appendChild(backdrop);

  function close() {
    document.body.classList.remove("sidebar-toggled");
    toggleBtn.setAttribute("aria-expanded", "false");
  }

  toggleBtn.addEventListener("click", () => {
    const isOpen = document.body.classList.toggle("sidebar-toggled");
    toggleBtn.setAttribute("aria-expanded", String(isOpen));
  });

  backdrop.addEventListener("click", close);

  // On a narrow screen, tapping a nav link should also close the
  // overlay — otherwise the next page loads with it still open for a
  // moment. (On a wide screen "sidebar-toggled" means hidden, so this
  // is a no-op there, which is fine — nothing to close.)
  sidebar.querySelectorAll("nav a, .sidebar-nav a").forEach((link) => {
    link.addEventListener("click", close);
  });
}

function injectFooter() {
  // Whichever one of these exists tells us which portal we're in.
  const container = document.querySelector(".admin-main, .dashboard-content");
  if (!container || container.querySelector(".app-footer")) return;

  const footer = document.createElement("footer");
  footer.className = "app-footer";
  footer.innerHTML = `Powered by <strong>BABA NEEMA ENTERPRISE</strong>`;
  container.appendChild(footer);
}

// Quick theme switcher — participant portal only. Lets someone flip
// between Vanilla / Dark / Pink / Blue from any page, not just
// Settings → Appearance (which stays the "full" picker with labels).
// Both places read/write the same "gySummitTheme" key and stay in
// sync via the gySummitThemeChange event.
const THEMES = [
  { id: "vanilla", label: "Vanilla" },
  { id: "dark", label: "Dark" },
  { id: "pink", label: "Pink" },
  { id: "blue", label: "Blue" },
];

function initThemeSwitcher() {
  // Admin pages have .admin-main, not .dashboard-content — this
  // widget is participant-only, so bail out on admin pages.
  if (!document.querySelector(".dashboard-content")) return;

  const topbar = document.querySelector(".topbar");
  if (!topbar || topbar.querySelector(".theme-toggle")) return;

  const wrap = document.createElement("div");
  wrap.className = "theme-toggle";

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "theme-toggle-btn";
  btn.setAttribute("aria-label", "Change theme");
  btn.setAttribute("aria-expanded", "false");
  btn.innerHTML = `<i class="fa-solid fa-palette"></i>`;

  const menu = document.createElement("div");
  menu.className = "theme-toggle-menu";
  menu.hidden = true;

  THEMES.forEach((t) => {
    const opt = document.createElement("button");
    opt.type = "button";
    opt.className = `theme-toggle-option theme-dot-${t.id}`;
    opt.dataset.theme = t.id;
    opt.title = t.label;
    opt.setAttribute("aria-label", t.label);
    opt.addEventListener("click", () => {
      setTheme(t.id);
      closeMenu();
    });
    menu.appendChild(opt);
  });

  function markActive() {
    const current = localStorage.getItem("gySummitTheme") || "vanilla";
    menu.querySelectorAll(".theme-toggle-option").forEach((o) => {
      o.classList.toggle("active", o.dataset.theme === current);
    });
  }

  function closeMenu() {
    menu.hidden = true;
    btn.setAttribute("aria-expanded", "false");
  }

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const isHidden = menu.hidden;
    menu.hidden = !isHidden;
    btn.setAttribute("aria-expanded", String(isHidden));
    if (isHidden) markActive();
  });

  document.addEventListener("click", (e) => {
    if (!wrap.contains(e.target)) closeMenu();
  });

  wrap.appendChild(btn);
  wrap.appendChild(menu);

  // Group the toggle with whatever's already on the right side of the
  // topbar (an existing .topbar-right, or a bare .participant-profile
  // on pages that never got that wrapper) so the topbar keeps its
  // original 3-column [menu][title][right group] layout instead of
  // spreading a 4th item unevenly across justify-content:space-between.
  const existingRight = topbar.querySelector(".topbar-right, .participant-profile");
  if (existingRight && existingRight.classList.contains("topbar-right")) {
    existingRight.insertBefore(wrap, existingRight.firstChild);
  } else if (existingRight) {
    const group = document.createElement("div");
    group.className = "topbar-right";
    existingRight.parentNode.insertBefore(group, existingRight);
    group.appendChild(wrap);
    group.appendChild(existingRight);
  } else {
    topbar.appendChild(wrap);
  }

  window.addEventListener("gySummitThemeChange", markActive);
  markActive();
}

function setTheme(theme) {
  try {
    localStorage.setItem("gySummitTheme", theme);
  } catch (e) {
    // localStorage unavailable — theme still applies for this load.
  }
  document.documentElement.setAttribute("data-theme", theme);
  window.dispatchEvent(new CustomEvent("gySummitThemeChange", { detail: { theme } }));
}


/**
 * Records authenticated portal page visits. Anonymous browsing is not tracked.
 * Only pathname + page title are sent; query strings are deliberately omitted.
 */
function trackPageView() {
  const host = window.location.hostname;
  const apiBase = ["localhost", "127.0.0.1"].includes(host)
    ? "http://localhost:4000/api"
    : "/api";

  fetch(`${apiBase}/activity/page-view`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      path: window.location.pathname,
      title: document.title || "",
    }),
    keepalive: true,
  }).catch(() => {
    // Anonymous visits are rejected by the API; tracking never interrupts navigation.
  });
}


/**
 * Apply the dedicated Super Admin image consistently across every admin
 * page that has a profile/avatar slot. Other roles keep their existing icon.
 */
async function applySuperAdminProfileIcon() {
  if (!document.querySelector(".admin-main, .sidebar")) return;
  try {
    const response = await fetch("/api/auth/me", { credentials: "include", cache: "no-store" });
    if (!response.ok) return;
    const { user } = await response.json();
    if (String(user?.role || "").toUpperCase() !== "SUPER_ADMIN") return;

    const iconPath = "../assets/images/super-admin-icon.jpg";
    document.querySelectorAll(".admin-profile img").forEach((img) => {
      img.src = iconPath;
      img.alt = "Super Admin";
    });
    document.querySelectorAll(".admin-user .avatar").forEach((avatar) => {
      const img = document.createElement("img");
      img.src = iconPath;
      img.alt = "Super Admin";
      img.className = "super-admin-avatar-image";
      avatar.replaceChildren(img);
      avatar.classList.add("super-admin-avatar");
    });
    const hasProfileSlot = document.querySelector(".admin-profile img, .admin-user .avatar");
    const header = document.querySelector(".admin-header");
    if (!hasProfileSlot && header) {
      const img = document.createElement("img");
      img.src = iconPath;
      img.alt = "Super Admin";
      img.className = "super-admin-header-avatar";
      img.style.cssText = "width:42px;height:42px;object-fit:cover;border-radius:50%;flex:0 0 auto;margin-left:auto;margin-right:10px;";
      const logout = header.querySelector("#logoutBtn");
      if (logout) header.insertBefore(img, logout);
      else header.appendChild(img);
    }
  } catch (err) {
    console.warn("Could not load admin profile icon:", err);
  }
}
