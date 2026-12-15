// Y-Summit Season 4 2026 — participant account settings
import { requireSession, wireLogoutButton } from "../../assets/js/auth.js";
import { apiFetch, showError, showSuccess, setValue, $ } from "../../assets/js/utils.js";

const user = await requireSession();
if (user) {
  wireLogoutButton();
  setValue("fullName", user.fullName);
  setValue("email", user.email);
  setValue("phone", user.phone);
  setValue("church", user.Church?.name);
  setValue("parish", user.Parish?.name);
  setValue("emergencyName", user.emergencyContactName);
  setValue("emergencyPhone", user.emergencyContactPhone);
  setValue("admissionCode", "Name-based check-in");

}

const deleteOwnAccountBtn = $("deleteOwnAccountBtn");
deleteOwnAccountBtn?.addEventListener("click", async () => {
  const confirmed = window.confirm("Permanently delete your participant account and registration? This cannot be undone. Any paid parish slot will be returned.");
  if (!confirmed) return;
  deleteOwnAccountBtn.disabled = true;
  try {
    await apiFetch("/auth/me", { method: "DELETE" });
    window.alert("Your account has been permanently deleted.");
    window.location.href = "../login.html";
  } catch (err) {
    showError(err.message || "Could not delete your account.");
    deleteOwnAccountBtn.disabled = false;
  }
});

const savedTheme = localStorage.getItem("gySummitTheme") || "vanilla";
function markActiveSwatch(theme) {
  document.querySelectorAll(".theme-swatch").forEach((b) => b.classList.toggle("active", b.dataset.theme === theme));
}
markActiveSwatch(savedTheme);
document.querySelectorAll(".theme-swatch").forEach((btn) => {
  btn.addEventListener("click", () => {
    const theme = btn.dataset.theme;
    localStorage.setItem("gySummitTheme", theme);
    document.documentElement.setAttribute("data-theme", theme);
    markActiveSwatch(theme);
    window.dispatchEvent(new CustomEvent("gySummitThemeChange", { detail: { theme } }));
  });
});
// Stay in sync if the theme is changed from the topbar quick-toggle
// on this same page.
window.addEventListener("gySummitThemeChange", (e) => markActiveSwatch(e.detail.theme));

$("profileSettingsForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await apiFetch("/auth/me", {
      method: "PATCH",
      body: {
        fullName: $("fullName").value.trim(),
        phone: $("phone").value.trim(),
        emergencyContactName: $("emergencyName")?.value.trim(),
        emergencyContactPhone: $("emergencyPhone")?.value.trim(),
      },
    });
    showSuccess("Settings saved.");
  } catch (err) {
    showError(err.message || "Could not save settings.");
  }
});

$("securityForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const current = $("currentPassword").value;
  const next = $("newPassword").value;
  const confirm = $("confirmPassword").value;

  if (next !== confirm) {
    showError("New passwords do not match.");
    return;
  }
  if (next.length < 8) {
    showError("New password must be at least 8 characters.");
    return;
  }

  try {
    await apiFetch("/auth/change-password", {
      method: "POST",
      body: { currentPassword: current, newPassword: next },
    });
    showSuccess("Password updated.");
    e.target.reset();
  } catch (err) {
    showError(err.message || "Could not update password. Check your current password.");
  }
});

