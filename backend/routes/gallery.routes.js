// Y-Summit Season 4 2026 — gallery
const { Router } = require("express");
const { z } = require("zod");
const { GalleryItem, User, SystemSetting } = require("../models");
const { createUploadSignature, destroyAsset } = require("../services/cloudinaryService");
const { requireAuth, requireRole, ADMIN_ROLES } = require("../middleware/auth");
const { asyncHandler, ApiError } = require("../middleware/errorHandler");
const { logAction } = require("../services/auditService");
const { getForm, invalidateSettingsCache } = require("../services/settingsService");

const router = Router();

// Restricted settings endpoint for gallery admins: only livestream and public media links.
router.get(
  "/public-content-settings",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "GALLERY_ADMIN"),
  asyncHandler(async (_req, res) => {
    const [livestream, media] = await Promise.all([
      SystemSetting.findByPk("livestreamSettingsForm"),
      SystemSetting.findByPk("mediaLinksForm"),
    ]);
    res.json({ livestreamSettingsForm: livestream?.value || {}, mediaLinksForm: media?.value || { links: [] } });
  })
);

router.put(
  "/public-content-settings",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "GALLERY_ADMIN"),
  asyncHandler(async (req, res) => {
    const body = z.object({
      livestreamSettingsForm: z.object({
        enabled: z.boolean().optional(), url: z.string().max(500).optional(),
        youtubeUrl: z.string().max(500).optional(), facebookUrl: z.string().max(500).optional(), tiktokUrl: z.string().max(500).optional(),
        title: z.string().max(150).optional(), notice: z.string().max(300).optional(),
        startTime: z.string().max(80).optional(), status: z.enum(["scheduled", "live", "ended"]).optional(),
      }).optional(),
      mediaLinksForm: z.object({
        links: z.array(z.object({
          id: z.string().max(80), title: z.string().min(1).max(150),
          url: z.string().url().max(500), description: z.string().max(500).optional(),
          createdAt: z.string().max(40).optional(),
        })).max(100),
      }).optional(),
    }).parse(req.body);
    if (body.livestreamSettingsForm) await SystemSetting.upsert({ key: "livestreamSettingsForm", value: body.livestreamSettingsForm });
    if (body.mediaLinksForm) await SystemSetting.upsert({ key: "mediaLinksForm", value: body.mediaLinksForm });
    invalidateSettingsCache();
    res.json({ ok: true });
  })
);

router.get(
  "/upload-signature",
  requireAuth,
  asyncHandler(async (req, res) => {
    // Kept for older clients; the gallery pages use /api/uploads/signature now.
    try {
      res.json({ upload: createUploadSignature(req.query.type === "video" ? "video" : "gallery") });
    } catch (err) {
      throw new ApiError(err.statusCode || 500, err.message);
    }
  })
);

// Public (unauthenticated) gallery feed — only exists while Gallery >
// Visibility > "Public Gallery" AND "Download Permissions" >
// "Require Login to View" (off) both allow it. Previously the gallery had
// no way to be shown to a visitor who isn't logged in at all, no matter
// what these settings said.
router.get(
  "/public",
  asyncHandler(async (_req, res) => {
    const visibility = await getForm("galleryVisibilityForm");
    const downloadPerms = await getForm("downloadPermissionsForm");
    if (visibility.publicGallery === false || downloadPerms.requireGalleryLogin === true) {
      throw new ApiError(403, "The gallery is only visible to logged-in participants right now.");
    }
    const items = await GalleryItem.findAll({
      where: { isApproved: true, visibility: "public" },
      order: [["createdAt", "DESC"]],
      limit: 60,
      include: [{ model: User, as: "uploadedBy", attributes: ["fullName"] }],
    });
    res.json({ items });
  })
);

router.get(
  "/",
  requireAuth,
  asyncHandler(async (req, res) => {
    const isAdmin = ADMIN_ROLES.includes(req.auth.role);
    const where = {};
    if (req.query.album) where.albumName = req.query.album;
    if (req.query.mediaType) where.mediaType = req.query.mediaType;
    if (!isAdmin) {
      where.isApproved = true;
      where.visibility = ["public", "participants"];
    }

    const items = await GalleryItem.findAll({
      where,
      order: [["createdAt", "DESC"]],
      include: [{ model: User, as: "uploadedBy", attributes: ["fullName"] }],
    });

    // Download Permissions > "Allow Downloads" is a global master switch —
    // when off, no item is downloadable regardless of its own per-item
    // `downloadable` flag.
    const downloadPerms = await getForm("downloadPermissionsForm");
    const plain = items.map((i) => i.toJSON());
    if (downloadPerms.allowDownloads === false) {
      plain.forEach((i) => { i.downloadable = false; });
    }

    res.json({ items: plain });
  })
);

const registerSchema = z.object({
  url: z.string().url(),
  caption: z.string().max(200).optional(),
  albumName: z.string().max(80).default("General"),
  mediaType: z.enum(["photo", "video", "document"]).default("photo"),
  visibility: z.enum(["public", "participants", "committee", "private"]).default("public"),
  downloadable: z.boolean().default(true),
  bytes: z.number().int().nonnegative().optional(),
  publicId: z.string().max(255).optional(),
  resourceType: z.enum(["image", "video", "raw"]).optional(),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
});

router.post(
  "/",
  requireAuth,
  asyncHandler(async (req, res) => {
    const body = registerSchema.parse(req.body);
    const isAdmin = ADMIN_ROLES.includes(req.auth.role);

    // Gallery Settings > Max Upload Size / Allowed Formats — previously
    // saved but never checked against an actual upload.
    const gallerySettings = await getForm("gallerySettingsForm");
    if (gallerySettings.maxUploadSize && body.bytes) {
      const maxBytes = Number(gallerySettings.maxUploadSize) * 1024 * 1024; // setting is in MB
      if (body.bytes > maxBytes) {
        throw new ApiError(400, `File is too large — the maximum allowed is ${gallerySettings.maxUploadSize}MB.`);
      }
    }
    if (gallerySettings.allowedFormats && body.mediaType === "photo") {
      const ext = (body.url.split(".").pop() || "").toLowerCase().split("?")[0];
      const allowed = String(gallerySettings.allowedFormats).toLowerCase().split(",").map((s) => s.trim()).filter(Boolean);
      if (allowed.length && !allowed.includes(ext)) {
        throw new ApiError(400, `File format ".${ext}" is not allowed. Accepted formats: ${allowed.join(", ")}.`);
      }
    }

    // Gallery Visibility > "Auto-Publish" / "Require Approval" — previously
    // only admin uploads were ever auto-approved; participant uploads
    // always sat in the moderation queue no matter what these said.
    const visibility = await getForm("galleryVisibilityForm");
    const autoApprove = isAdmin || visibility.autoPublishGallery === true || visibility.galleryApproval === false;

    // Final guard for simultaneous uploads from separate tabs or devices.
    if (body.contentHash) {
      const existing = await GalleryItem.findOne({ where: { contentHash: body.contentHash } });
      if (existing) {
        // The browser normally skips before upload. If two sessions race,
        // remove the just-uploaded duplicate asset so Cloudinary stays clean.
        if (body.publicId) await destroyAsset(body.publicId, body.resourceType || "image");
        return res.status(200).json({ item: existing, duplicate: true });
      }
    }
    const item = await GalleryItem.create({ ...body, uploadedById: req.auth.userId, isApproved: autoApprove });
    res.status(201).json({ item, duplicate: false });
  })
);

const updateSchema = z.object({
  caption: z.string().max(200).optional(),
  albumName: z.string().max(80).optional(),
  visibility: z.enum(["public", "participants", "committee", "private"]).optional(),
  downloadable: z.boolean().optional(),
});

router.patch(
  "/:id",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "GALLERY_ADMIN"),
  asyncHandler(async (req, res) => {
    const body = updateSchema.parse(req.body);
    const item = await GalleryItem.findByPk(req.params.id);
    if (!item) throw new ApiError(404, "Photo not found");
    if (body.caption !== undefined) item.caption = body.caption;
    if (body.albumName !== undefined) item.albumName = body.albumName;
    await item.save();
    res.json({ item });
  })
);

router.patch(
  "/:id/approve",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "GALLERY_ADMIN"),
  asyncHandler(async (req, res) => {
    const item = await GalleryItem.findByPk(req.params.id);
    if (!item) throw new ApiError(404, "Photo not found");
    item.isApproved = true;
    await item.save();
    res.json({ item });
    await logAction(req.auth.userId, "GALLERY_APPROVED", "gallery", item.id, { caption: item.caption });
  })
);

// Delete every registered media item in one album, including its Cloudinary
// image/video/raw assets. Failed Cloudinary deletions stay in the database so
// the admin can retry; no other album or profile/settings asset is touched.
router.delete(
  "/albums/:albumName",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "GALLERY_ADMIN"),
  asyncHandler(async (req, res) => {
    const albumName = z.string().trim().min(1).max(80).parse(req.params.albumName);
    const albumItems = await GalleryItem.findAll({ where: { albumName } });
    const photoItems = albumItems.filter((item) => item.mediaType === "photo");
    const preservedCount = albumItems.length - photoItems.length;
    if (!photoItems.length) throw new ApiError(404, "This album has no photos to delete. Videos and documents are left untouched.");

    const deletedIds = [];
    const failedIds = [];
    for (const item of photoItems) {
      // This album action is image-only: videos and documents are deliberately
      // preserved. Keep a photo's database row if Cloudinary deletion fails.
      const cloudinaryDeleted = Boolean(item.publicId) && await destroyAsset(item.publicId, item.resourceType || "image");
      if (!cloudinaryDeleted) {
        failedIds.push(item.id);
        continue;
      }
      await GalleryItem.destroy({ where: { id: item.id } });
      deletedIds.push(item.id);
    }

    await logAction(req.auth.userId, "GALLERY_ALBUM_IMAGES_DELETED", "gallery", albumName, {
      deletedCount: deletedIds.length, failedCount: failedIds.length, preservedCount,
    });
    res.status(failedIds.length ? 207 : 200).json({
      ok: failedIds.length === 0,
      albumName,
      deletedCount: deletedIds.length,
      failedCount: failedIds.length,
      preservedCount,
      message: failedIds.length
        ? `${deletedIds.length} photo(s) deleted; ${failedIds.length} photo(s) could not be removed from Cloudinary and remain available for retry. Videos/documents were preserved.`
        : `Deleted ${deletedIds.length} photo(s) from album "${albumName}". Videos and documents were preserved.`,
    });
  })
);

router.delete(
  "/:id",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "GALLERY_ADMIN"),
  asyncHandler(async (req, res) => {
    const item = await GalleryItem.findByPk(req.params.id);
    const deleted = await GalleryItem.destroy({ where: { id: req.params.id } });
    if (!deleted) throw new ApiError(404, "Photo not found");
    res.status(204).send();
    // Free the Cloudinary storage too (older items uploaded elsewhere have no publicId).
    if (item?.publicId) await destroyAsset(item.publicId, item.resourceType || "image");
    await logAction(req.auth.userId, "GALLERY_DELETED", "gallery", req.params.id, { caption: item?.caption });
  })
);

module.exports = router;
