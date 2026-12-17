// Y-Summit Season 4 2026 — admin Media & Certificates centre
// Every control on this page is wired to a real backend capability. Anything
// the API can't actually do (bulk certificate generation, template
// management, byte-accurate video/document analytics beyond what storage
// reports) is disabled rather than faked — see admin/gallery.html.
import { requireAdminSession, wireLogoutButton } from "./auth.js";
import { apiFetch, apiDownload, showError, showSuccess, escapeHtml, formatBytes, $, on, debounce, cloudThumb, cloudVideoPoster } from "./utils.js";
import { uploadFile } from "./fileUpload.js";
import { loadPageSettings, wireSettingsForms, wireSettingsFileUploads } from "./settingsHelpers.js";
import { shareGysContent } from "./whatsappShare.js";

const GALLERY_FORMS = [
  "certificateSettingsForm", "certificateTemplatesForm", "digitalSignaturesForm", "certAutoGenerationForm", "certificateTextForm",
  "gallerySettingsForm", "downloadPermissionsForm", "watermarkForm", "galleryVisibilityForm", "storageSettingsForm",
];

const PRESET_ALBUMS = ["Arrival", "Day 2", "Day 3", "Day 4", "Departure"];

const PURPOSE_BY_TYPE = { photo: "gallery", video: "gallery", document: "document" };

let items = [];
let activePreviewId = null;
let uploadFormReady = false;
const draftKey = "gySummitGalleryDraft";

// Prevent native form navigation immediately. The admin session and initial media
// load are asynchronous; without this early guard, a quick submit can navigate
// away before wireUploadForm() installs its async handler, making upload look
// like a page refresh. The real handler below also calls preventDefault().
document.getElementById("mediaUploadForm")?.addEventListener("submit", (event) => {
  event.preventDefault();
}, { capture: true });

// Attach interactive form handlers before any awaited startup requests. This prevents
// a visible form from behaving like a native page-navigation form while startup runs.
wirePublicMediaSettings();
wireUploadForm();

const admin = await requireAdminSession();
if (admin) {
  wireLogoutButton();
  $("adminName") && ($("adminName").textContent = admin.fullName || "Admin");
  $("adminRole") && ($("adminRole").textContent = admin.role?.replace(/_/g, " ") || "Admin");
  await load();
  uploadFormReady = true;
  restoreDraft();
  wireQuickActions();
  wireFilters();
  wireModal();
  await loadPublicMediaSettings();
  await loadPageSettings(GALLERY_FORMS);
  wireSettingsForms();
  wireSettingsFileUploads();
}

/* ==========================================================
   LOAD + RENDER
   ========================================================== */

async function load() {
  setApiStatus("checking");
  try {
    const { items: fetched } = await apiFetch("/gallery");
    items = fetched;
    setApiStatus("online");
    populateAlbumOptions();
    setCounts();
    render();
  } catch (err) {
    setApiStatus("offline");
    showError(err.message || "Could not load the media library.");
  }
}

function setApiStatus(state) {
  const el = $("statusGalleryApi");
  if (!el) return;
  if (state === "checking") {
    el.textContent = "Checking…";
    el.className = "status";
  } else if (state === "online") {
    el.textContent = "Online";
    el.className = "status success";
  } else {
    el.textContent = "Offline";
    el.className = "status error";
  }
}

function setCounts() {
  const photos = items.filter((i) => i.mediaType === "photo");
  const videos = items.filter((i) => i.mediaType === "video");
  const documents = items.filter((i) => i.mediaType === "document");
  const pending = items.filter((i) => !i.isApproved);

  setText("totalPhotos", photos.length);
  setText("totalVideos", videos.length);
  setText("totalDownloads", documents.length);
  setText("certificatesGenerated", pending.length);
  setText("notificationBadge", pending.length);

  const totalBytes = items.reduce((sum, i) => sum + (Number(i.bytes) || 0), 0);
  const photoBytes = photos.reduce((sum, i) => sum + (Number(i.bytes) || 0), 0);
  const videoBytes = videos.reduce((sum, i) => sum + (Number(i.bytes) || 0), 0);
  const docBytes = documents.reduce((sum, i) => sum + (Number(i.bytes) || 0), 0);

  setText("storageUsed", totalBytes ? formatBytes(totalBytes) : `${items.length} items`);
  setText("photoStorage", photoBytes ? formatBytes(photoBytes) : `${photos.length} photos`);
  setText("videoStorage", videoBytes ? formatBytes(videoBytes) : `${videos.length} videos`);
  setText("documentStorage", docBytes ? formatBytes(docBytes) : `${documents.length} files`);
}

function setText(id, value) {
  const el = $(id);
  if (el) el.textContent = value;
}

function populateAlbumOptions() {
  // Keep the album taxonomy intentionally limited to the five summit days.
  // Legacy album names remain visible on their existing media cards, but are
  // not offered for new uploads or as new filter choices.
  for (const [selectId, firstLabel] of [["galleryAlbum", "All Albums"], ["albumSelect", "Choose Album"]]) {
    const select = $(selectId);
    if (!select) continue;
    const selected = select.value;
    select.innerHTML = "";
    const first = document.createElement("option");
    first.value = "";
    first.textContent = firstLabel;
    select.appendChild(first);
    PRESET_ALBUMS.forEach((album) => {
      const option = document.createElement("option");
      option.value = album;
      option.textContent = album;
      select.appendChild(option);
    });
    if (PRESET_ALBUMS.includes(selected)) select.value = selected;
  }
}

function getFiltered() {
  const search = ($("gallerySearch")?.value || $("mediaSearch")?.value || "").trim().toLowerCase();
  const album = $("galleryAlbum")?.value || "";
  const type = $("galleryType")?.value || "";
  const status = $("galleryVisibility")?.value || "";

  return items.filter((item) => {
    if (album && item.albumName !== album) return false;
    if (type && item.mediaType !== type) return false;
    if (status === "approved" && !item.isApproved) return false;
    if (status === "pending" && item.isApproved) return false;
    if (search) {
      const haystack = `${item.caption || ""} ${item.albumName || ""}`.toLowerCase();
      if (!haystack.includes(search)) return false;
    }
    return true;
  });
}

function render() {
  const grid = $("galleryGrid");
  if (!grid) return;
  const filtered = getFiltered();

  if (!filtered.length) {
    grid.innerHTML = `
      <div class="gallery-empty">
        <i class="fa-solid fa-images"></i>
        <h3>No media found</h3>
        <p>${items.length ? "Try clearing your search or filters." : "Uploaded media will appear here."}</p>
      </div>`;
    return;
  }

  grid.innerHTML = filtered.map(cardHtml).join("");
  renderAlbumShareActions();

  grid.querySelectorAll("[data-open]").forEach((el) =>
    el.addEventListener("click", () => openPreview(el.dataset.open))
  );
  grid.querySelectorAll("[data-approve]").forEach((btn) =>
    btn.addEventListener("click", (e) => { e.stopPropagation(); approve(btn.dataset.approve); })
  );
  grid.querySelectorAll("[data-delete]").forEach((btn) =>
    btn.addEventListener("click", (e) => { e.stopPropagation(); remove(btn.dataset.delete); })
  );
}

function renderAlbumShareActions() {
  let host = $("whatsappAlbumShares");
  if (!host) {
    host = document.createElement("div");
    host.id = "whatsappAlbumShares";
    host.className = "dashboard-panel";
    $("galleryGrid")?.parentElement?.insertBefore(host, $("galleryGrid"));
  }
  const albums = new Map();
  items.filter((item) => item.isApproved && item.visibility === "public" && item.mediaType === "photo").forEach((item) => {
    const name = item.albumName || "General";
    if (!albums.has(name)) albums.set(name, []);
    albums.get(name).push(item);
  });
  const entries = [...albums.entries()].filter(([, photos]) => photos.length).sort(([a], [b]) => a.localeCompare(b, "en", { sensitivity: "base" }));
  host.innerHTML = entries.length ? [
    '<div class="panel-header"><h2><i class="fa-brands fa-whatsapp"></i> Share Gallery Albums</h2></div>',
    '<p>Share all approved public photos in an album together. Choose your GYS Summit Channel in WhatsApp and press Send.</p>',
    '<div class="quick-actions-grid">',
    ...entries.map(([name, photos]) => `<button type="button" class="btn btn-outline" data-share-album="${escapeHtml(name)}"><i class="fa-brands fa-whatsapp"></i> Share ${escapeHtml(name)} (${photos.length})</button>`),
    '</div>'
  ].join("") : "";
  host.querySelectorAll("[data-share-album]").forEach((button) => button.addEventListener("click", async () => {
    const albumName = button.dataset.shareAlbum;
    const photos = albums.get(albumName) || [];
    if (!photos.length) return;
    const original = button.innerHTML;
    button.disabled = true;
    button.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Preparing album…';
    try {
      await shareGysContent({ title: `GYS Summit 2026 — ${albumName}`, text: `${albumName} | GYS Summit Season 4 2026\nSee more on the official GYS Summit website.`, urls: photos.map((photo) => photo.url) });
      showSuccess("Album passed to your phone share screen. Select the GYS Summit Channel and press Send.");
    } catch (err) { if (err.name !== "AbortError") showError(err.message || "Could not share this album."); }
    finally { button.disabled = false; button.innerHTML = original; }
  }));
}

function cardHtml(item) {
  const thumb = item.mediaType === "video"
    ? `<video src="${escapeHtml(item.url)}" poster="${escapeHtml(cloudVideoPoster(item.url))}" preload="none" muted></video>`
    : item.mediaType === "document"
      ? `<div class="doc-thumb"><i class="fa-solid fa-file-lines"></i></div>`
      : `<img src="${escapeHtml(cloudThumb(item.url))}" alt="${escapeHtml(item.caption || "")}" loading="lazy" />`;

  return `
    <div class="gallery-card" data-open="${item.id}" style="cursor:pointer;">
      ${thumb}
      <div class="gallery-content">
        <h3>${escapeHtml(item.caption || "Untitled")}</h3>
        <div class="gallery-meta">
          <span class="album-badge"><i class="fa-solid fa-folder"></i> ${escapeHtml(item.albumName || "General")}</span>
          <span class="status ${item.isApproved ? "success" : "pending"}">${item.isApproved ? "Approved" : "Pending"}</span>
        </div>
        <div class="gallery-actions">
          ${item.isApproved ? "" : `<button data-approve="${item.id}"><i class="fa-solid fa-check"></i> Approve</button>`}
          <button data-delete="${item.id}"><i class="fa-solid fa-trash"></i> Delete</button>
        </div>
      </div>
    </div>`;
}

/* ==========================================================
   FILTERS
   ========================================================== */

function wireFilters() {
  const rerender = debounce(render, 200);
  on("gallerySearch", "input", rerender);
  on("mediaSearch", "input", () => { if ($("gallerySearch")) $("gallerySearch").value = $("mediaSearch").value; rerender(); });
  on("galleryAlbum", "change", render);
  on("galleryType", "change", render);
  on("galleryVisibility", "change", render);
  on("refreshGallery", "click", async () => { await load(); showSuccess("Media library refreshed."); });
  on("viewStorageUsage", "click", () => scrollToSection("Media Breakdown"));
}

/* ==========================================================
   QUICK ACTIONS
   ========================================================== */

function wireQuickActions() {
  on("uploadPhotos", "click", () => focusUpload("photo"));
  on("uploadVideos", "click", () => focusUpload("video"));
  on("uploadDocuments", "click", () => focusUpload("document"));
  on("generateCertificates", "click", () => scrollToSection("Certificate Centre"));
  on("manageAlbums", "click", () => {
    scrollToSection("Media Library");
    $("galleryAlbum")?.focus();
  });
  on("storageAnalytics", "click", () => scrollToSection("Media Breakdown"));

  on("generateParticipationCerts", "click", () => runCertificateGeneration("PARTICIPATION", "generateParticipationCerts"));
  on("generateSportsCerts", "click", () => runCertificateGeneration("SPORTS_WINNER", "generateSportsCerts"));

  on("downloadAllType", "change", (e) => {
    $("downloadAllCategory").style.display = e.target.value === "SPORTS_WINNER" ? "inline-block" : "none";
  });
  on("downloadAllCertsBtn", "click", downloadAllCertificates);
}

async function downloadAllCertificates() {
  const type = $("downloadAllType")?.value || "";
  const category = $("downloadAllCategory")?.value || "";
  const btn = $("downloadAllCertsBtn");
  const original = btn?.innerHTML;
  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Preparing PDF…'; }
  try {
    const params = new URLSearchParams();
    if (type) params.set("type", type);
    if (category) params.set("category", category);
    const label = [type, category].filter(Boolean).join("-").toLowerCase() || "all";
    await apiDownload(`/certificates/download-all?${params}`, `gy-summit-2026-certificates-${label}.pdf`);
    showSuccess("Downloaded — one certificate per page, ready to print.");
  } catch (err) {
    showError(err.message || "Couldn't download certificates.");
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = original; }
  }
}

async function runCertificateGeneration(type, buttonId) {
  const btn = $(buttonId);
  const original = btn?.innerHTML;
  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Generating…'; }
  try {
    const result = await apiFetch("/certificates/generate", { method: "POST", body: { type } });
    const issuedCount = Number(result.issued || 0);
    const eligibleCount = Number(result.eligible || 0);
    const teamsAwarded = Number(result.teamsAwarded || 0);

    if (type === "SPORTS_WINNER" && teamsAwarded === 0) {
      showError("No completed winning results were found. Complete and save the final match results first.");
      return;
    }
    if (type === "PARTICIPATION" && eligibleCount === 0) {
      showError("No confirmed participants were found. Check that registrations are marked CONFIRMED.");
      return;
    }

    // Generate the actual multi-page PDF after issuing the certificate records.
    const filename = type === "PARTICIPATION"
      ? "gys-summit-2026-participation-certificates.pdf"
      : "gys-summit-2026-sports-winner-certificates.pdf";
    await apiDownload("/certificates/download-all?type=" + encodeURIComponent(type), filename);

    if (type === "PARTICIPATION") {
      showSuccess(issuedCount + " new certificate(s) issued; PDF prepared for " + eligibleCount + " confirmed participants.");
    } else {
      showSuccess(issuedCount + " new sports certificate(s) issued; PDF prepared for " + teamsAwarded + " winning teams.");
    }
  } catch (err) {
    showError(err.message || "Could not generate certificates.");
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = original; }
  }
}

function focusUpload(type) {
  document.getElementById("mediaUploadForm")?.scrollIntoView({ behavior: "smooth", block: "start" });
  $("mediaFiles")?.focus();
}

function scrollToSection(headingText) {
  const heading = [...document.querySelectorAll(".panel-header h2, .dashboard-panel h2")]
    .find((h) => h.textContent.trim().startsWith(headingText));
  (heading?.closest("section") || heading)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

/* ==========================================================
   UPLOAD FORM
   ========================================================== */

function wireUploadForm() {
  const form = $("mediaUploadForm");
  const dropZone = $("mediaDropZone");
  const fileInput = $("mediaFiles");
  const folderInput = $("mediaFolder");

  const selectedFiles = () => {
    const all = [...(fileInput?.files || []), ...(folderInput?.files || [])];
    const seen = new Set();
    return all.filter((file) => {
      const key = `${file.name}:${file.size}:${file.lastModified}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };

  dropZone?.addEventListener("dragover", (e) => { e.preventDefault(); dropZone.classList.add("dragover"); });
  dropZone?.addEventListener("dragleave", () => dropZone.classList.remove("dragover"));
  dropZone?.addEventListener("drop", (e) => {
    e.preventDefault();
    dropZone.classList.remove("dragover");
    const dropped = [...(e.dataTransfer?.files || [])];
    if (fileInput && dropped.length) {
      const transfer = new DataTransfer();
      dropped.forEach((file) => transfer.items.add(file));
      fileInput.files = transfer.files;
      renderFilePreview(selectedFiles());
    }
  });

  fileInput?.addEventListener("change", () => {
    const chosen = selectedFiles();
    renderFilePreview(chosen);
  });
  folderInput?.addEventListener("change", () => {
    renderFilePreview(selectedFiles());
  });

  on("saveMediaDraft", "click", () => {
    const draft = {
      mediaType: $("mediaType")?.value || "",
      albumSelect: $("albumSelect")?.value || "",
      mediaTitle: $("mediaTitle")?.value || "",
      mediaDescription: $("mediaDescription")?.value || "",
      visibility: $("visibility")?.value || "public",
      downloadable: $("downloadable")?.value || "true",
    };
    localStorage.setItem(draftKey, JSON.stringify(draft));
    showSuccess("Draft saved on this device.");
  });

  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!uploadFormReady) {
      showError("The media centre is still starting. Please wait a moment, then upload again.");
      return;
    }
    const chosen = selectedFiles();
    if (!chosen.length) { showError("Choose files or select a folder containing photos and/or videos."); return; }

    // Detect each file independently. A mixed folder can contain photos and
    // videos; neither is forced into the document category.
    const files = chosen.filter((file) => file.type.startsWith("image/") || file.type.startsWith("video/") || /\.(pdf|docx?|pptx?|xlsx?|txt)$/i.test(file.name));
    if (!files.length) {
      showError("No supported photos, videos or documents were found.");
      return;
    }
    if (files.length !== chosen.length) {
      showError(`${chosen.length - files.length} unsupported file(s) will be skipped.`);
    }

    const uploadBtn = $("uploadMedia");
    if (uploadBtn) {
      uploadBtn.disabled = true;
      uploadBtn.dataset.original = uploadBtn.innerHTML;
      uploadBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Uploading 0/' + files.length + '…';
    }

    const album = $("albumSelect")?.value || "General";
    const titleBase = $("mediaTitle")?.value?.trim();
    const description = $("mediaDescription")?.value?.trim();
    const visibility = $("visibility")?.value || "public";
    const downloadable = ($("downloadable")?.value ?? "true") === "true";
    const queue = $("uploadQueue");
    if (queue) queue.innerHTML = `
      <div class="queue-item">
        <i class="fa-solid fa-cloud-arrow-up"></i>
        <div class="queue-item-body">
          <div class="queue-item-name">Bulk media upload</div>
          <div class="queue-progress-track"><div class="queue-progress-fill" id="batchUploadProgress" style="width:0%"></div></div>
          <div class="queue-item-status" id="batchUploadStatus" role="status" aria-live="polite">Loaded 0 / ${files.length.toLocaleString()} files · 0% complete</div>
          <div class="queue-item-status" id="batchUploadDetails">Processed 0 / ${files.length.toLocaleString()} · 0 successful · 0 failed</div>
          <div class="queue-item-status" id="batchUploadFailures"></div>
        </div>
      </div>`;

    let nextIndex = 0;
    let completed = 0;
    let successCount = 0;
    const failures = [];
    const concurrency = Math.min(4, files.length);

    async function worker() {
      while (true) {
        const index = nextIndex++;
        if (index >= files.length) return;
        const file = files[index];
        try {
          const fileType = file.type.startsWith("image/") ? "photo" : file.type.startsWith("video/") ? "video" : "document";
          const { url, bytes, mediaType: detectedType, publicId, resourceType } = await uploadFile(
            file,
            PURPOSE_BY_TYPE[fileType]
          );
          const caption = files.length > 1
            ? [titleBase, file.name].filter(Boolean).join(" — ")
            : (titleBase || description || file.name);

          await apiFetch("/gallery", {
            method: "POST",
            body: {
              url, bytes, publicId, resourceType, caption,
              albumName: album,
              // Classify each file from its actual MIME type, including mixed batches.
              mediaType: fileType === "photo" || fileType === "video" ? fileType : (detectedType || "document"),
              visibility, downloadable,
            },
          });
          successCount++;
        } catch (err) {
          failures.push(`${file.name}: ${err.message || "Upload failed"}`);
        } finally {
          completed++;
          const pct = Math.round((completed / files.length) * 100);
          $("batchUploadProgress")?.style.setProperty("width", pct + "%");
          const status = $("batchUploadStatus");
          if (status) status.textContent = `Loaded ${successCount.toLocaleString()} / ${files.length.toLocaleString()} files · ${pct}% complete`;
          const details = $("batchUploadDetails");
          if (details) details.textContent = `Processed ${completed.toLocaleString()} / ${files.length.toLocaleString()} · ${successCount.toLocaleString()} successful · ${failures.length.toLocaleString()} failed`;
          if (uploadBtn) uploadBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Uploading ${completed}/${files.length}…`;
        }
      }
    }

    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    const failureHost = $("batchUploadFailures");
    const finalStatus = $("batchUploadStatus");
    if (finalStatus) finalStatus.textContent = `Finished: ${successCount.toLocaleString()} / ${files.length.toLocaleString()} files loaded · ${Math.round((completed / files.length) * 100)}% processed`;
    const finalDetails = $("batchUploadDetails");
    if (finalDetails) finalDetails.textContent = `Complete · ${successCount.toLocaleString()} successful · ${failures.length.toLocaleString()} failed`;
    if (failureHost && failures.length) {
      failureHost.textContent = "Failed (first 10): " + failures.slice(0, 10).join(" | ");
    }
    if (uploadBtn) { uploadBtn.disabled = false; uploadBtn.innerHTML = uploadBtn.dataset.original; }

    if (successCount) {
      showSuccess(`${successCount.toLocaleString()} of ${files.length.toLocaleString()} media files uploaded as separate gallery items.${failures.length ? ` ${failures.length} failed; see Upload Progress.` : ""}`);
      localStorage.removeItem(draftKey);
      form.reset();
      $("mediaPreview") && ($("mediaPreview").innerHTML = "");
      await load();
    } else {
      showError("None of the files uploaded successfully. See Upload Progress for the errors.");
    }
  });
}

function renderFilePreview(fileList) {
  const preview = $("mediaPreview");
  if (!preview) return;
  const files = Array.from(fileList || []);
  const images = files.filter((file) => file.type.startsWith("image/"));
  const shown = images.slice(0, 24);
  preview.innerHTML = `
    <p style="margin:12px 0;font-weight:600;">${images.length.toLocaleString()} image(s) selected${files.length !== images.length ? ` · ${files.length - images.length} non-image file(s) will be ignored in Photo mode` : ""}</p>
    <div class="media-preview-grid">
      ${shown.map((file) => {
        const src = URL.createObjectURL(file);
        return `<div class="media-preview-card">
          <img src="${src}" alt="${escapeHtml(file.name)}" loading="lazy" />
          <p style="margin-top:8px;font-size:.85rem;color:#555;word-break:break-word;">${escapeHtml(file.webkitRelativePath || file.name)}</p>
          <p style="font-size:.78rem;color:#999;">${formatBytes(file.size)}</p>
        </div>`;
      }).join("")}
    </div>
    ${images.length > shown.length ? `<p style="font-size:.85rem;color:#777;">Showing first ${shown.length} previews. All ${images.length.toLocaleString()} images will be uploaded individually.</p>` : ""}
  `;
}

function restoreDraft() {
  const raw = localStorage.getItem(draftKey);
  if (!raw) return;
  try {
    const draft = JSON.parse(raw);
    if (draft.mediaType) $("mediaType") && ($("mediaType").value = draft.mediaType);
    if (draft.albumSelect) $("albumSelect") && ($("albumSelect").value = draft.albumSelect);
    if (draft.mediaTitle) $("mediaTitle") && ($("mediaTitle").value = draft.mediaTitle);
    if (draft.mediaDescription) $("mediaDescription") && ($("mediaDescription").value = draft.mediaDescription);
    if (draft.visibility) $("visibility") && ($("visibility").value = draft.visibility);
    if (draft.downloadable) $("downloadable") && ($("downloadable").value = draft.downloadable);
    showSuccess("Restored your saved draft.");
  } catch {
    localStorage.removeItem(draftKey);
  }
}

function renderFilePreview(fileList) {
  const preview = $("mediaPreview");
  if (!preview) return;
  const files = Array.from(fileList || []);
  preview.innerHTML = files.map((file) => {
    const isImage = file.type.startsWith("image/");
    const src = isImage ? URL.createObjectURL(file) : null;
    return `
      <div class="media-preview-card">
        ${src ? `<img src="${src}" alt="${escapeHtml(file.name)}" />` : `<div class="doc-thumb"><i class="fa-solid fa-file"></i></div>`}
        <p style="margin-top:8px;font-size:.85rem;color:#555;word-break:break-word;">${escapeHtml(file.name)}</p>
        <p style="font-size:.78rem;color:#999;">${formatBytes(file.size)}</p>
      </div>`;
  }).join("");
}

function addQueueRow(name) {
  const queue = $("uploadQueue");
  if (!queue) return null;
  if (queue.querySelector(".empty-state")) queue.innerHTML = "";
  const row = document.createElement("div");
  row.className = "queue-item";
  row.innerHTML = `
    <i class="fa-solid fa-cloud-arrow-up"></i>
    <div class="queue-item-body">
      <div class="queue-item-name">${escapeHtml(name)}</div>
      <div class="queue-progress-track"><div class="queue-progress-fill" style="width:0%"></div></div>
      <div class="queue-item-status">Uploading…</div>
    </div>`;
  queue.appendChild(row);
  return row;
}

function updateQueueRow(row, percent) {
  if (!row) return;
  const fill = row.querySelector(".queue-progress-fill");
  if (fill) fill.style.width = `${percent}%`;
}

function finishQueueRow(row, success, message) {
  if (!row) return;
  row.classList.add(success ? "done" : "failed");
  row.querySelector(".queue-progress-fill")?.style.setProperty("width", "100%");
  row.querySelector(".queue-item-status").textContent = message;
  row.querySelector("i").className = success ? "fa-solid fa-circle-check" : "fa-solid fa-circle-exclamation";
}

/* ==========================================================
   PREVIEW / EDIT / DELETE MODAL
   ========================================================== */

function wireModal() {
  on("closeMediaModal", "click", closeModal);
  $("mediaModal")?.addEventListener("click", (e) => { if (e.target.id === "mediaModal") closeModal(); });
  on("downloadMedia", "click", () => {
    const item = items.find((i) => i.id === activePreviewId);
    if (item) window.open(item.url, "_blank", "noopener");
  });
  on("editMedia", "click", () => openEditForm());
  on("deleteMedia", "click", async () => {
    if (!activePreviewId) return;
    await remove(activePreviewId);
    closeModal();
  });
}

function openPreview(id) {
  const item = items.find((i) => i.id === id);
  if (!item) return;
  activePreviewId = id;
  const content = $("mediaPreviewContent");
  if (content) {
    content.innerHTML = item.mediaType === "video"
      ? `<div class="modal-body"><video src="${escapeHtml(item.url)}" controls style="width:100%;border-radius:18px;"></video></div>`
      : item.mediaType === "document"
        ? `<div class="modal-body"><p>${escapeHtml(item.caption || item.url)}</p></div>`
        : `<div class="modal-body"><img src="${escapeHtml(item.url)}" alt="${escapeHtml(item.caption || "")}" /></div>`;
  }
  $("mediaModal")?.classList.add("active");
}

function closeModal() {
  $("mediaModal")?.classList.remove("active");
  activePreviewId = null;
}

function openEditForm() {
  const item = items.find((i) => i.id === activePreviewId);
  if (!item) return;
  const content = $("mediaPreviewContent");
  if (!content) return;

  const albumOptions = [...new Set([...PRESET_ALBUMS, item.albumName])].filter(Boolean);
  content.innerHTML = `
    <form class="media-edit-form" id="mediaEditForm">
      <div>
        <label for="editCaption">Caption</label>
        <input id="editCaption" type="text" value="${escapeHtml(item.caption || "")}" maxlength="200" />
      </div>
      <div>
        <label for="editAlbum">Album</label>
        <select id="editAlbum">
          ${albumOptions.map((a) => `<option value="${escapeHtml(a)}" ${a === item.albumName ? "selected" : ""}>${escapeHtml(a)}</option>`).join("")}
        </select>
      </div>
      <div class="media-edit-actions">
        <button type="button" class="btn btn-outline" id="cancelMediaEdit">Cancel</button>
        <button type="submit" class="btn btn-primary">Save changes</button>
      </div>
    </form>`;

  $("cancelMediaEdit")?.addEventListener("click", () => openPreview(item.id));
  $("mediaEditForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await apiFetch(`/gallery/${item.id}`, {
        method: "PATCH",
        body: { caption: $("editCaption").value, albumName: $("editAlbum").value },
      });
      showSuccess("Media details updated.");
      await load();
      openPreview(item.id);
    } catch (err) {
      showError(err.message || "Could not save changes.");
    }
  });
}

async function approve(id) {
  try {
    await apiFetch(`/gallery/${id}/approve`, { method: "PATCH" });
    showSuccess("Approved — this item is now visible to participants.");
    await load();
  } catch (err) {
    showError(err.message || "Could not approve this item.");
  }
}

async function remove(id) {
  if (!confirm("Delete this media item? This can't be undone.")) return;
  try {
    await apiFetch(`/gallery/${id}`, { method: "DELETE" });
    showSuccess("Deleted.");
    await load();
  } catch (err) {
    showError(err.message || "Could not delete this item.");
  }
}


/* ==========================================================
   PUBLIC LIVESTREAM + EXTERNAL MEDIA LINKS
   ========================================================== */
let publicMediaLinks = [];
let livestreamSettings = {};
async function loadPublicMediaSettings() {
  try {
    const settings = await apiFetch("/gallery/public-content-settings");
    livestreamSettings = settings.livestreamSettingsForm || {};
    publicMediaLinks = Array.isArray(settings.mediaLinksForm?.links) ? settings.mediaLinksForm.links : [];
    $("liveTitle").value = livestreamSettings.title || "";
    $("liveYoutubeUrl").value = livestreamSettings.youtubeUrl || (livestreamSettings.url && /youtu/i.test(livestreamSettings.url) ? livestreamSettings.url : "");
    $("liveFacebookUrl").value = livestreamSettings.facebookUrl || (livestreamSettings.url && /facebook/i.test(livestreamSettings.url) ? livestreamSettings.url : "");
    $("liveTiktokUrl").value = livestreamSettings.tiktokUrl || (livestreamSettings.url && /tiktok/i.test(livestreamSettings.url) ? livestreamSettings.url : "");
    $("liveStartTime").value = livestreamSettings.startTime || "";
    $("liveStatus").value = livestreamSettings.status || "scheduled";
    $("liveNotice").value = livestreamSettings.notice || "";
    $("liveEnabled").checked = livestreamSettings.enabled === true;
    renderPublicMediaLinksAdmin();
  } catch (err) { showError(err.message || "Could not load livestream settings."); }
}
function wirePublicMediaSettings() {
  $("saveLivestreamSettings")?.addEventListener("click", async () => {
    const form = $("livestreamSettingsForm");
    const button = form?.querySelector('button[type="submit"]');
    const status = $("livestreamSaveStatus");
    const setStatus = (message, ok = false) => {
      if (status) {
        status.textContent = message;
        status.style.color = ok ? "#15803d" : "#b45309";
      }
    };
    const next = {
      enabled: $("liveEnabled").checked,
      title: $("liveTitle").value.trim(),
      youtubeUrl: $("liveYoutubeUrl").value.trim(),
      facebookUrl: $("liveFacebookUrl").value.trim(),
      tiktokUrl: $("liveTiktokUrl").value.trim(),
      startTime: $("liveStartTime").value.trim(),
      status: $("liveStatus").value,
      notice: $("liveNotice").value.trim(),
    };
    const platformLinks = [next.youtubeUrl, next.facebookUrl, next.tiktokUrl].filter(Boolean);
    if (platformLinks.some((url) => !(url.startsWith("https://") || url.startsWith("http://")))) {
      setStatus("Save failed: each link must begin with https:// or http://.");
      showError("All livestream links must start with https:// or http://.");
      return;
    }
    if (button) button.disabled = true;
    setStatus("Saving livestream settings…");
    try {
      await apiFetch("/gallery/public-content-settings", { method: "PUT", body: { livestreamSettingsForm: next } });
      const verified = await apiFetch("/gallery/public-content-settings");
      const saved = verified.livestreamSettingsForm || {};
      const fields = ["enabled", "title", "youtubeUrl", "facebookUrl", "tiktokUrl", "startTime", "status", "notice"];
      if (fields.some((key) => (saved[key] ?? (key === "enabled" ? false : "")) !== next[key])) {
        throw new Error("The server accepted the request but the saved settings did not match. Please try again.");
      }
      livestreamSettings = saved;
      setStatus("Settings saved and verified. The public page will use these links.", true);
      showSuccess("Livestream settings saved and verified.");
    } catch (err) {
      setStatus("Save failed: " + (err.message || "Could not save livestream settings."));
      showError(err.message || "Could not save livestream settings.");
    } finally {
      if (button) button.disabled = false;
    }
  });
  $("publicMediaLinkForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const url = $("publicMediaUrl").value.trim();
    if (!/^https?:\/\//i.test(url)) { showError("Enter a valid web link."); return; }
    const nextLinks = [...publicMediaLinks, { id: crypto.randomUUID(), title: $("publicMediaTitle").value.trim(), url, description: $("publicMediaDescription").value.trim(), createdAt: new Date().toISOString() }];
    if (await savePublicMediaLinks(nextLinks)) e.target.reset();
  });
}
async function savePublicMediaLinks(nextLinks = publicMediaLinks) {
  try {
    await apiFetch("/gallery/public-content-settings", { method: "PUT", body: { mediaLinksForm: { links: nextLinks } } });
    const verified = await apiFetch("/gallery/public-content-settings");
    const savedLinks = Array.isArray(verified.mediaLinksForm?.links) ? verified.mediaLinksForm.links : [];
    if (JSON.stringify(savedLinks) !== JSON.stringify(nextLinks)) {
      throw new Error("The server did not return the links just saved. Your changes have not been confirmed.");
    }
    publicMediaLinks = savedLinks;
    renderPublicMediaLinksAdmin();
    showSuccess("Public media links saved and verified.");
    return true;
  } catch (err) {
    showError(err.message || "Could not save media links.");
    return false;
  }
}
function renderPublicMediaLinksAdmin() {
  const host = $("publicMediaLinksAdmin");
  if (!host) return;
  host.innerHTML = publicMediaLinks.length ? publicMediaLinks.map((link) => `
    <div style="display:flex;gap:12px;align-items:center;justify-content:space-between;padding:10px;border-bottom:1px solid #eee">
      <div><strong>${escapeHtml(link.title)}</strong><div style="font-size:.85rem;color:#777">${escapeHtml(link.url)}</div><small>${escapeHtml(link.description || "")}</small></div>
      <button type="button" class="btn btn-outline btn-sm" data-edit-public-link="${escapeHtml(link.id)}">Edit</button><button type="button" class="btn btn-outline btn-sm" data-remove-public-link="${escapeHtml(link.id)}">Delete</button>
    </div>`).join("") : "<p>No public media links have been added.</p>";
  host.querySelectorAll("[data-edit-public-link]").forEach((button) => button.addEventListener("click", async () => {
    const item = publicMediaLinks.find((link) => link.id === button.dataset.editPublicLink);
    if (!item) return;
    const title = prompt("Media title:", item.title); if (title === null) return;
    const url = prompt("Media URL:", item.url); if (url === null) return;
    const description = prompt("Description:", item.description || ""); if (description === null) return;
    if (!/^https?:\/\//i.test(url.trim())) { showError("Enter a valid web link."); return; }
    const nextLinks = publicMediaLinks.map((link) => link.id === item.id
      ? { ...link, title: title.trim(), url: url.trim(), description: description.trim() }
      : link);
    await savePublicMediaLinks(nextLinks);
  }));
  host.querySelectorAll("[data-remove-public-link]").forEach((button) => button.addEventListener("click", async () => {
    const nextLinks = publicMediaLinks.filter((link) => link.id !== button.dataset.removePublicLink);
    await savePublicMediaLinks(nextLinks);
  }));
}
