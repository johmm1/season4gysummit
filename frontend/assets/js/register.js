// Y-Summit Season 4 2026 — registration page
// Step navigation (next1..next3/back1..back3) and the medical-info toggle
// are already wired by the inline <script> in register.html. This module
// handles: dynamic parish->church loading, optional profile photo reminder,
// and final participant account creation.
import { apiFetch, showError, showSuccess, escapeHtml, $ } from "./utils.js";
import { setToken } from "./auth.js";
import { uploadFile } from "./fileUpload.js";

let selectedPresbyteryId = null;
let selectedParishId = null;
const parishOptionsCache = new Map();
const parishOptionsRequests = new Map();

async function getParishOptions(presbyteryId) {
  const key = String(presbyteryId);
  if (parishOptionsCache.has(key)) return parishOptionsCache.get(key);
  if (!parishOptionsRequests.has(key)) {
    parishOptionsRequests.set(key, apiFetch(`/structure/parishes?presbyteryId=${encodeURIComponent(key)}`)
      .then(({ items }) => { parishOptionsCache.set(key, items || []); return items || []; })
      .finally(() => parishOptionsRequests.delete(key)));
  }
  return parishOptionsRequests.get(key);
}

// ---- Dynamic presbytery -> parish -> church loading ----
async function loadPresbyteries() {
  const presbyterySelect = $("presbytery");
  if (!presbyterySelect) return;
  try {
    const { items } = await apiFetch("/structure/presbyteries");
    presbyterySelect.innerHTML =
      `<option value="">Select Presbytery</option>` +
      items.map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join("") + `<option value="other">Other Presbytery (not listed)</option>`;

    // Only one presbytery today — select it automatically and load its parishes.
    if (items.length === 1) {
      presbyterySelect.value = String(items[0].id);
      presbyterySelect.dispatchEvent(new Event("change"));
    }
  } catch (err) {
    presbyterySelect.innerHTML = `<option value="">Could not load presbyteries</option>`;
    showError(err.message || "Could not load the presbytery list.");
  }
}
$("presbytery")?.addEventListener("change", async (e) => {
  selectedPresbyteryId = e.target.value || null;
  const parishSelect = $("parish");
  const churchSelect = $("church");
  if (!parishSelect) return;

  churchSelect && (churchSelect.innerHTML = `<option value="">Select Parish First</option>`);
  selectedParishId = null;

  if (!selectedPresbyteryId) {
    parishSelect.innerHTML = `<option value="">Select Presbytery First</option>`;
    return;
  }

  parishSelect.innerHTML = `<option value="">Loading parishes...</option>`;
  try {
    const requestedPresbyteryId = selectedPresbyteryId;
    const items = await getParishOptions(requestedPresbyteryId);
    if (String(selectedPresbyteryId) !== String(requestedPresbyteryId)) return;
    parishSelect.innerHTML =
      `<option value="">Select Parish</option>` +
      items.map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join("");
  } catch (err) {
    parishSelect.innerHTML = `<option value="">Could not load parishes</option>`;
    showError(err.message || "Could not load parishes for that presbytery.");
  }
});


const registeredStructure = $("registeredChurchStructure");
const otherStructure = $("otherChurchStructure");
const otherInputs = ["otherPresbyteryName", "otherParishName", "otherChurchName"];
function toggleOtherPresbytery(isOther) {
  if (registeredStructure) registeredStructure.style.display = isOther ? "none" : "grid";
  if (otherStructure) otherStructure.style.display = isOther ? "grid" : "none";
  ["parish", "church"].forEach((id) => { const field = $(id); if (field) field.required = !isOther; });
  otherInputs.forEach((id) => { const field = $(id); if (field) field.required = isOther; });
  if (isOther) {
    selectedPresbyteryId = "other";
    selectedParishId = null;
    if ($("parish")) $("parish").value = "";
    if ($("church")) $("church").value = "";
  }
}
$("presbytery")?.addEventListener("change", (e) => toggleOtherPresbytery(e.target.value === "other"));

// Register the change handler before loading; the single-presbytery auto-select
// dispatches a change event to load its parish options.
await loadPresbyteries();

$("parish")?.addEventListener("change", async (e) => {
  selectedParishId = e.target.value || null;
  const churchSelect = $("church");
  if (!churchSelect) return;

  if (!selectedParishId) {
    churchSelect.innerHTML = `<option value="">Select Parish First</option>`;
    return;
  }

  churchSelect.innerHTML = `<option value="">Loading churches...</option>`;
  try {
    const { items } = await apiFetch(`/structure/churches?parishId=${selectedParishId}`);
    churchSelect.innerHTML =
      `<option value="">Select Church</option>` +
      items.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join("");
  } catch (err) {
    churchSelect.innerHTML = `<option value="">Could not load churches</option>`;
    showError(err.message || "Could not load churches for that parish.");
  }
});

/** Reads a <select>'s value as a real number, or undefined if unset/invalid — never NaN. */
function selectValueAsInt(id) {
  const raw = $(id)?.value;
  if (!raw) return undefined;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) ? n : undefined;
}

/** Validate the participant age at registration (11–40 inclusive). */
function participantAgeFromDob(value) {
  if (!value) return null;
  const dob = new Date(value + "T00:00:00");
  if (Number.isNaN(dob.getTime())) return null;
  const today = new Date();
  let age = today.getFullYear() - dob.getFullYear();
  if (today.getMonth() < dob.getMonth() || (today.getMonth() === dob.getMonth() && today.getDate() < dob.getDate())) age--;
  return age;
}

const dobField = $("dob");
if (dobField) {
  const today = new Date();
  const dateOnly = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  dobField.min = dateOnly(new Date(today.getFullYear() - 40, today.getMonth(), today.getDate()));
  dobField.max = dateOnly(new Date(today.getFullYear() - 11, today.getMonth(), today.getDate()));
  dobField.addEventListener("change", () => {
    const age = participantAgeFromDob(dobField.value);
    dobField.setCustomValidity(age === null || age < 11 || age > 40 ? "Participant age must be between 11 and 40 years." : "");
  });
}
// ---- Final submission ----

const form = $("registerForm");
const duplicatePhoneNotice = $("phoneAlreadyUsedNotice");

$("changeDuplicatePhoneBtn")?.addEventListener("click", () => {
  const steps = [...document.querySelectorAll(".form-step")];
  const indicators = [...document.querySelectorAll(".step")];
  steps.forEach((step) => { step.style.display = "none"; step.classList.remove("active"); });
  indicators.forEach((step) => step.classList.remove("active"));
  if (steps[0]) {
    steps[0].style.display = "block";
    steps[0].classList.add("active");
  }
  indicators[0]?.classList.add("active");
  window.scrollTo({ top: 0, behavior: "smooth" });
  $("phone")?.focus({ preventScroll: true });
});

$("phone")?.addEventListener("input", () => {
  if (duplicatePhoneNotice) duplicatePhoneNotice.hidden = true;
});
form?.addEventListener("submit", async (e) => {
  e.preventDefault();

  const participantAge = participantAgeFromDob($("dob")?.value);
  if (participantAge === null || participantAge < 11 || participantAge > 40) {
    $("dob")?.setCustomValidity("Participant age must be between 11 and 40 years.");
    $("dob")?.reportValidity();
    return;
  }
  $("dob")?.setCustomValidity("");
  const password = $("password").value;
  const confirmPassword = $("confirmPassword").value;
  if (password !== confirmPassword) {
    showError("Passwords do not match.");
    return;
  }
  if (password.length < 8) {
    showError("Password must be at least 8 characters.");
    return;
  }

  const submitBtn = form.querySelector('button[type="submit"]');
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.dataset.originalText = submitBtn.innerHTML;
    submitBtn.innerHTML = "Creating your account...";
  }

  try {
    const presbyteryId = selectValueAsInt("presbytery");
    const parishId = selectValueAsInt("parish");
    const churchId = selectValueAsInt("church");

    const result = await apiFetch("/auth/register", {
      method: "POST",
      body: {
        fullName: $("fullname").value.trim(),
        username: $("username").value.trim(),
        email: $("email").value.trim(),
        password,
        phone: $("phone").value.trim(),
        presbyteryChoice: $("presbytery")?.value === "other" ? "other" : "listed",
        presbyteryId: $("presbytery")?.value === "other" ? undefined : presbyteryId,
        parishId: $("presbytery")?.value === "other" ? undefined : parishId,
        churchId: $("presbytery")?.value === "other" ? undefined : churchId,
        otherPresbyteryName: $("otherPresbyteryName")?.value.trim() || undefined,
        otherParishName: $("otherParishName")?.value.trim() || undefined,
        otherChurchName: $("otherChurchName")?.value.trim() || undefined,
        dateOfBirth: $("dob")?.value || undefined,
        gender: $("gender")?.value || undefined,
        emergencyContactName: $("emergencyName")?.value.trim() || undefined,
        emergencyContactPhone: $("emergencyPhone")?.value.trim() || undefined,
        idNumber: $("idNumber")?.value.trim() || undefined,
        hasMedicalCondition: $("hasMedical")?.value === "Yes",
        medicalCondition: $("medicalCondition")?.value.trim() || undefined,
        medication: $("medication")?.value.trim() || undefined,
        allergies: $("allergies")?.value.trim() || undefined,
        medicalNotes: $("medicalNotes")?.value.trim() || undefined,
        disability: $("disability")?.value.trim() || undefined,
      },
    });

    setToken(result.token);
    showSuccess("Account successfully created. Welcome to Y-Summit!");

    // The photo is uploaded now that the account (and its login) exists,
    // straight to Cloudinary, then saved on the profile. A failed photo
    // never undoes the registration — it just leaves a reminder.
    const photo = $("profilePhoto")?.files?.[0];
    if (photo) {
      if (submitBtn) submitBtn.innerHTML = "Uploading your photo...";
      try {
        const { url } = await uploadFile(photo, "avatar");
        await apiFetch("/auth/me", { method: "PATCH", body: { avatarUrl: url } });
      } catch (photoErr) {
        sessionStorage.setItem("gySummitAddPhotoReminder", "1");
        showError("Your account is ready, but the photo didn't upload. You can add it from your profile.");
      }
    }
    if (submitBtn) submitBtn.innerHTML = "Account Created";
    setTimeout(() => { window.location.href = "participant/dashboard.html"; }, 1400);
  } catch (err) {
    const isDuplicatePhone = err.status === 409
      && /phone/i.test(err.message || "")
      && /(already|registered|in use)/i.test(err.message || "");

    if (isDuplicatePhone && duplicatePhoneNotice) {
      duplicatePhoneNotice.hidden = false;
      duplicatePhoneNotice.scrollIntoView({ behavior: "smooth", block: "center" });
    } else {
      showError(err.message || "Registration failed. Please try again.");
    }

    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerHTML = submitBtn.dataset.originalText;
    }
  }
});
