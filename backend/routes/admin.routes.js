// Y-Summit Season 4 2026 — admin: dashboard, participants, settings and admin accounts
const { Router } = require("express");
const PDFDocument = require("pdfkit");
const { Op, fn, col } = require("sequelize");
const { z } = require("zod");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const {
  sequelize, User, Registration, Attendance, AdmissionCard, GroupBankReference, SystemSetting, Presbytery, Parish, Church, AuditLog,
} = require("../models");
const { requireAuth, requireRole, ADMIN_ROLES } = require("../middleware/auth");
const { asyncHandler, ApiError } = require("../middleware/errorHandler");
const { getRequestCount } = require("../middleware/requestCounter");
const { logAction } = require("../services/auditService");
const { runBackup, listBackups, getBackupPath } = require("../services/backupService");
const { normalizePhone } = require("../services/phoneUtils");
const { invalidateSettingsCache, getForm } = require("../services/settingsService");
const { notify, emailStatus, sendTransactionalEmail } = require("../services/notificationService");

const router = Router();
router.use(requireAuth, requireRole(...ADMIN_ROLES));

// Email diagnostics — answers "why aren't my emails sending?" without
// digging through server logs.
router.get(
  "/email/status",
  requireRole("SUPER_ADMIN", "ADMIN"),
  asyncHandler(async (_req, res) => {
    res.json(await emailStatus());
  })
);

router.post(
  "/email/test",
  requireRole("SUPER_ADMIN", "ADMIN"),
  asyncHandler(async (req, res) => {
    const { to } = z.object({ to: z.string().email() }).parse(req.body);
    try {
      await sendTransactionalEmail(to, "Y-Summit Season 4 2026 — test email", "If you can read this, email sending works.\n\nSent from the Y-Summit admin panel.");
      res.json({ sent: true, status: await emailStatus() });
    } catch (err) {
      const detail = err.response?.data ? JSON.stringify(err.response.data) : err.message;
      res.status(502).json({ sent: false, error: detail, status: await emailStatus() });
    }
  })
);

router.get(
  "/dashboard/stats",
  asyncHandler(async (_req, res) => {
    const [totalUsers, maleParticipants, femaleParticipants, confirmedRegistrations, totalCongregations, totalCheckIns, byParish] =
      await Promise.all([
        User.count({ where: { role: "PARTICIPANT", isSlotExempt: false } }),
        User.count({ where: { role: "PARTICIPANT", gender: "MALE", isSlotExempt: false } }),
        User.count({ where: { role: "PARTICIPANT", gender: "FEMALE", isSlotExempt: false } }),
        Registration.count({ where: { status: "CONFIRMED" }, include: [{ model: User, as: "user", where: { role: "PARTICIPANT", isSlotExempt: false }, attributes: [] }] }),
        Church.count(),
        Attendance.count({ where: { type: "CHECK_IN" }, include: [{ model: User, as: "user", where: { role: "PARTICIPANT", isSlotExempt: false }, attributes: [] }], distinct: true, col: "userId" }),
        User.findAll({
          attributes: ["parishId", [fn("COUNT", col("User.id")), "count"]],
          where: { role: "PARTICIPANT", isSlotExempt: false, parishId: { [Op.ne]: null } },
          include: [{ model: Parish, attributes: ["name"] }],
          group: ["parishId", "Parish.id"],
          order: [[fn("COUNT", col("User.id")), "DESC"]],
          limit: 15,
        }),
      ]);

    res.json({
      totalUsers,
      maleParticipants,
      femaleParticipants,
      confirmedRegistrations,
      totalCongregations,
      totalCheckIns,
      pendingAdmissions: Math.max(0, totalUsers - totalCheckIns),
      topPresbyteries: byParish.map((r) => ({
        presbytery: r.Parish?.name || "Unassigned",
        count: Number(r.get("count")),
      })),
    });
  })
);


// Live medical alerts for the admin dashboard. Include records with any
// declared medical detail, even if an older registration did not set the
// hasMedicalCondition flag consistently.
router.get(
  "/medical-alerts",
  requireRole("SUPER_ADMIN", "ADMIN", "ADMISSIONS_ADMIN"),
  asyncHandler(async (_req, res) => {
    const alerts = await User.findAll({
      where: {
        role: "PARTICIPANT",
        [Op.or]: [
          { hasMedicalCondition: true },
          { medicalCondition: { [Op.ne]: null } },
          { medication: { [Op.ne]: null } },
          { allergies: { [Op.ne]: null } },
          { medicalNotes: { [Op.ne]: null } },
          { disability: { [Op.ne]: null } },
        ],
      },
      attributes: [
        "id", "fullName", "phone", "emergencyContactName",
        "emergencyContactPhone", "hasMedicalCondition", "medicalCondition",
        "medication", "allergies", "medicalNotes", "disability", "createdAt",
      ],
      order: [["updatedAt", "DESC"]],
      limit: 100,
    });
    const relevantAlerts = alerts.filter((user) =>
      user.hasMedicalCondition ||
      [user.medicalCondition, user.medication, user.allergies, user.medicalNotes, user.disability]
        .some((value) => String(value || "").trim().length > 0)
    );
    res.json({ alerts: relevantAlerts });
  })
);

router.get(
  "/participants",
  asyncHandler(async (req, res) => {
    const page = Math.max(1, parseInt(req.query.page || "1", 10));
    const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize || "25", 10)));
    const search = (req.query.search || "").trim();

    const where = { role: "PARTICIPANT" };
    if (req.query.parishId) where.parishId = req.query.parishId;
    if (req.query.presbyteryId) where.presbyteryId = req.query.presbyteryId;
    if (req.query.churchId) where.churchId = req.query.churchId;
    if (req.query.gender) where.gender = req.query.gender;
    if (req.query.age) {
      const ageRanges = {
        age15: [0, 15],
        "age16-18": [16, 18],
        "age19-23": [19, 23],
        age24plus: [24, null],
      };
      const range = ageRanges[String(req.query.age)];
      if (range) {
        const today = new Date();
        const dateAtAge = (years) => {
          const d = new Date(today);
          d.setHours(0, 0, 0, 0);
          d.setFullYear(d.getFullYear() - years);
          return d;
        };
        where.dateOfBirth = { [Op.lte]: dateAtAge(range[0]) };
        if (range[1] !== null) where.dateOfBirth[Op.gt] = dateAtAge(range[1] + 1);
      }
    }
    if (req.query.attendance === "checked_in" || req.query.attendance === "not_checked_in") {
      const checkedInRows = await Attendance.findAll({
        where: { type: "CHECK_IN" },
        attributes: ["userId"],
        group: ["userId"],
        raw: true,
      });
      const checkedInIds = checkedInRows.map((row) => row.userId);
      where[Op.and] = where[Op.and] || [];
      where[Op.and].push({
        id: req.query.attendance === "checked_in"
          ? { [Op.in]: checkedInIds.length ? checkedInIds : ["00000000-0000-0000-0000-000000000000"] }
          : { [Op.notIn]: checkedInIds },
      });
    }
    if (["issued", "not_issued", "revoked"].includes(req.query.admission)) {
      const cardWhere = req.query.admission === "revoked" ? { isRevoked: true }
        : req.query.admission === "issued" ? { isRevoked: false } : undefined;
      const cards = await AdmissionCard.findAll({
        where: cardWhere,
        attributes: ["userId"],
        raw: true,
      });
      const cardUserIds = cards.map((card) => card.userId);
      where[Op.and] = where[Op.and] || [];
      where[Op.and].push({
        id: req.query.admission === "not_issued"
          ? { [Op.notIn]: cardUserIds }
          : { [Op.in]: cardUserIds.length ? cardUserIds : ["00000000-0000-0000-0000-000000000000"] },
      });
    }
    if (req.query.medical === "yes") where.hasMedicalCondition = true;
    if (req.query.medical === "no") where.hasMedicalCondition = false;
    if (req.query.createdFrom || req.query.createdTo) {
      where.createdAt = {};
      if (req.query.createdFrom) where.createdAt[Op.gte] = new Date(`${req.query.createdFrom}T00:00:00.000Z`);
      if (req.query.createdTo) where.createdAt[Op.lte] = new Date(`${req.query.createdTo}T23:59:59.999Z`);
    }
    if (search) {
      where[Op.or] = [
        { fullName: { [Op.iLike]: `%${search}%` } },
        { username: { [Op.iLike]: `%${search}%` } },
        { email: { [Op.iLike]: `%${search}%` } },
        { phone: { [Op.iLike]: `%${search}%` } },
        { idNumber: { [Op.iLike]: `%${search}%` } },
      ];
    }

    const include = [
      { model: Registration, as: "registration", where: req.query.status ? { status: req.query.status } : undefined, required: Boolean(req.query.status) },
      { model: Attendance, as: "attendances", where: { type: "CHECK_IN" }, required: false },
      { model: AdmissionCard, as: "admissionCard", required: false },
      { model: Presbytery },
      { model: Parish },
      { model: Church },
    ];

    const { rows, count } = await User.findAndCountAll({
      where,
      include,
      order: [["fullName", "ASC"], ["id", "ASC"]],
      offset: (page - 1) * pageSize,
      limit: pageSize,
      distinct: true,
    });

    res.json({ items: rows, total: count, page, pageSize, totalPages: Math.ceil(count / pageSize) });
  })
);

router.get(
  "/participants/:id",
  asyncHandler(async (req, res) => {
    const user = await User.findByPk(req.params.id, {
      include: [
        { model: Registration, as: "registration" },
        { model: Attendance, as: "attendances" },
        { model: Presbytery },
        { model: Parish },
        { model: Church },
      ],
    });
    if (!user) throw new ApiError(404, "Participant not found");
    res.json({ user });
  })
);

router.delete(
  "/participants/:id",
  requireRole("SUPER_ADMIN", "ADMIN"),
  asyncHandler(async (req, res) => {
    if (req.params.id === req.auth.userId) throw new ApiError(400, "You cannot delete your own account.");
    const deletedParticipant = await sequelize.transaction(async (t) => {
      const user = await User.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
      if (!user || user.role !== "PARTICIPANT") throw new ApiError(404, "Participant not found");
      const snapshot = {
        id: user.id, fullName: user.fullName, parishId: user.parishId,
        username: user.username, wasPaid: false, slotReleased: false,
      };
      const reg = await Registration.findOne({ where: { userId: user.id }, transaction: t, lock: t.LOCK.UPDATE });
      snapshot.wasPaid = Boolean(reg?.paidAt && !user.isSlotExempt);
      // Delete dependent records before the account: Registration has no
      // database-level CASCADE in older deployments.
      await Registration.destroy({ where: { userId: user.id }, transaction: t });
      await Attendance.destroy({ where: { userId: user.id }, transaction: t });
      await AdmissionCard.destroy({ where: { userId: user.id }, transaction: t });
      await AuditLog.update({ actorId: null }, { where: { actorId: user.id }, transaction: t });
      await user.destroy({ transaction: t });
      if (snapshot.wasPaid && user.parishId) {
        const allocation = await GroupBankReference.findOne({
          where: { code: "SYS-PARISH-SLOT-" + user.parishId },
          transaction: t, lock: t.LOCK.UPDATE,
        });
        if (allocation) {
          const stillPaid = await Registration.count({
            where: { paidAt: { [Op.ne]: null } },
            include: [{ model: User, as: "user", where: { role: "PARTICIPANT", parishId: user.parishId, isSlotExempt: false }, attributes: [] }],
            transaction: t,
          });
          allocation.usedSlots = stillPaid;
          await allocation.save({ transaction: t });
          snapshot.slotReleased = true;
        }
      }
      return snapshot;
    });
    await logAction(req.auth.userId, "PARTICIPANT_DELETED", "participant", deletedParticipant.id, deletedParticipant);
    res.json({ deleted: true, participant: deletedParticipant, slotReleased: deletedParticipant.slotReleased });
  })
);

router.patch(
  "/participants/:id",
  requireRole(...ADMIN_ROLES),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        fullName: z.string().min(2).max(120).optional(),
        isActive: z.boolean().optional(),
        role: z.enum(["SUPER_ADMIN", "ADMIN", "FINANCE_ADMIN", "ADMISSIONS_ADMIN", "SPORTS_ADMIN", "GALLERY_ADMIN", "PARTICIPANT"]).optional(),
        whatsappStatus: z.enum(["UNKNOWN", "HAS_WHATSAPP", "NO_WHATSAPP"]).optional(),
        whatsappChannelJoined: z.boolean().optional(),
      })
      .parse(req.body);
    const user = await User.findByPk(req.params.id);
    if (!user) throw new ApiError(404, "Participant not found");
    const update = { ...body };
    if (typeof body.whatsappChannelJoined === "boolean") {
      update.whatsappJoinedAt = body.whatsappChannelJoined ? new Date() : null;
    }
    await user.update(update);
    res.json({ user });
  })
);

// ---- Admin accounts ----

router.get(
  "/admins",
  requireRole("SUPER_ADMIN", "ADMIN"),
  asyncHandler(async (_req, res) => {
    const admins = await User.findAll({ where: { role: { [Op.ne]: "PARTICIPANT" } }, order: [["createdAt", "DESC"]] });
    res.json({ admins });
  })
);

router.post(
  "/admins",
  requireRole("SUPER_ADMIN"),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        email: z.string().email(),
        fullName: z.string().min(2).max(120),
        phone: z.string().min(9).default("0700000000"),
        role: z.enum(["SUPER_ADMIN", "ADMIN", "FINANCE_ADMIN", "ADMISSIONS_ADMIN", "SPORTS_ADMIN", "GALLERY_ADMIN"]),
        temporaryPassword: z.string().min(8),
      })
      .parse(req.body);

    const phone = normalizePhone(body.phone);
    if (await User.findOne({ where: { phone } })) throw new ApiError(409, "An account with this phone number already exists.");

    const passwordHash = await bcrypt.hash(body.temporaryPassword, 12);
    const admin = await User.create({
      email: body.email.toLowerCase(),
      phone,
      fullName: body.fullName,
      passwordHash,
      role: body.role,
    });
    res.status(201).json({ admin });
    await logAction(req.auth.userId, "ADMIN_CREATED", "admin_account", admin.id, { email: admin.email, role: admin.role });
  })
);

// ---- System settings ----

router.get(
  "/settings",
  asyncHandler(async (_req, res) => {
    const rows = await SystemSetting.findAll();
    res.json({ settings: Object.fromEntries(rows.map((r) => [r.key, r.value])) });
  })
);

router.put(
  "/settings",
  requireRole("SUPER_ADMIN", "ADMIN"),
  asyncHandler(async (req, res) => {
    const body = z.record(z.any()).parse(req.body);
    for (const [key, value] of Object.entries(body)) {
      await SystemSetting.upsert({ key, value });
    }
    invalidateSettingsCache();
    res.json({ ok: true });
    await logAction(req.auth.userId, "SETTINGS_UPDATED", "settings", null, { forms: Object.keys(body) });
  })
);

// ---- System health ----

router.get(
  "/system-health",
  asyncHandler(async (_req, res) => {
    const os = require("os");
    const { sequelize, GalleryItem } = require("../models");

    let dbStatus = "offline";
    let dbPingMs = null;
    try {
      const start = Date.now();
      await sequelize.authenticate();
      dbPingMs = Date.now() - start;
      dbStatus = "online";
    } catch {
      dbStatus = "offline";
    }

    let databaseBytes = null;
    try {
      const [rows] = await sequelize.query("SELECT pg_database_size(current_database()) AS bytes");
      databaseBytes = Number(rows?.[0]?.bytes) || 0;
    } catch {
      databaseBytes = null;
    }

    const galleryBytes = (await GalleryItem.sum("bytes")) || 0;
    const participantCount = await User.count({ where: { role: "PARTICIPANT", isSlotExempt: false } });

    const mem = process.memoryUsage();
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const memPercent = Math.round(((totalMem - freeMem) / totalMem) * 100);
    const loadAvg = os.loadavg()[0];
    const cpuPercent = Math.min(100, Math.round((loadAvg / os.cpus().length) * 100));

    res.json({
      version: "1.0.0",
      environment: process.env.NODE_ENV || "development",
      deployment: "Node.js / Express",
      nodeVersion: process.version,
      uptimeSeconds: Math.round(process.uptime()),
      db: { status: dbStatus, pingMs: dbPingMs, sizeBytes: databaseBytes },
      storageConfigured: require("../services/cloudinaryService").isConfigured(),
      storage: { galleryBytes },
      participantCount,
      memory: { usedMb: Math.round(mem.rss / 1024 / 1024), percent: memPercent },
      cpuPercent,
      requestCount24h: getRequestCount(),
    });
  })
);

// ---- Backups (real pg_dump files, listed/streamed from disk) ----

router.post(
  "/backups",
  requireRole("SUPER_ADMIN", "ADMIN"),
  asyncHandler(async (req, res) => {
    try {
      const filename = await runBackup();
      const backups = listBackups();
      const created = backups.find((b) => b.filename === filename);
      res.status(201).json({ backup: created });
      await logAction(req.auth.userId, "BACKUP_CREATED", "backup", filename, { bytes: created?.bytes });
    } catch (err) {
      throw new ApiError(500, `Backup failed: ${err.message}`);
    }
  })
);

router.get(
  "/backups",
  requireRole("SUPER_ADMIN", "ADMIN"),
  asyncHandler(async (_req, res) => {
    res.json({ backups: listBackups() });
  })
);

router.get(
  "/backups/:filename/download",
  requireRole("SUPER_ADMIN", "ADMIN"),
  asyncHandler(async (req, res) => {
    const filepath = getBackupPath(req.params.filename);
    if (!filepath) throw new ApiError(404, "Backup file not found");
    res.download(filepath);
  })
);

// ---- Audit logs ----

function auditLogFilters(query) {
  const where = {};
  if (query.entityType) where.entityType = String(query.entityType).slice(0, 60);
  if (query.action) where.action = String(query.action).slice(0, 80);
  if (query.actorId) where.actorId = String(query.actorId).slice(0, 80);
  const dates = {};
  if (query.dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(query.dateFrom)) dates[Op.gte] = new Date(`${query.dateFrom}T00:00:00.000Z`);
  if (query.dateTo && /^\d{4}-\d{2}-\d{2}$/.test(query.dateTo)) dates[Op.lte] = new Date(`${query.dateTo}T23:59:59.999Z`);
  if (Object.keys(dates).length) where.createdAt = dates;
  return where;
}

router.get(
  "/audit-logs/export.pdf",
  requireRole("SUPER_ADMIN", "ADMIN"),
  asyncHandler(async (req, res) => {
    const where = auditLogFilters(req.query);
    const logs = await AuditLog.findAll({
      where,
      include: [{ model: User, as: "actor", attributes: ["id", "fullName", "email"] }],
      order: [["createdAt", "DESC"]],
      limit: 5000,
    });

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="gy-summit-activity-log-${new Date().toISOString().slice(0, 10)}.pdf"`);
    const doc = new PDFDocument({ size: "A4", margin: 42, bufferPages: true });
    doc.pipe(res);
    doc.fontSize(18).font("Helvetica-Bold").text("GY Summit - Activity & Audit Report");
    doc.moveDown(0.3).fontSize(9).font("Helvetica")
      .text(`Generated: ${new Date().toLocaleString("en-KE", { timeZone: "Africa/Nairobi" })} EAT`)
      .text(`Records included: ${logs.length}`)
      .text("Scope: authenticated account activity. Page views are recorded when a signed-in user opens a portal page.");
    doc.moveDown();
    doc.fontSize(9).font("Helvetica-Bold").text("DATE / TIME     USER     EVENT     PAGE / DETAILS");
    doc.moveTo(42, doc.y + 4).lineTo(553, doc.y + 4).stroke();
    doc.moveDown(0.6);

    for (const log of logs) {
      const meta = typeof log.metadata === "string" ? (() => { try { return JSON.parse(log.metadata); } catch { return {}; } })() : (log.metadata || {});
      const date = new Date(log.createdAt).toLocaleString("en-KE", { timeZone: "Africa/Nairobi" });
      const user = log.actor?.fullName || meta.identifier || "Unknown / system";
      const detail = [meta.path || log.entityId || "", meta.title || "", meta.ip ? `IP ${meta.ip}` : ""].filter(Boolean).join(" | ");
      const line = `${date} | ${user} | ${log.action} | ${log.entityType} | ${detail}`;
      if (doc.y > 755) doc.addPage();
      doc.font("Helvetica").fontSize(7.5).text(line, { width: 510, lineGap: 2 });
    }

    if (!logs.length) doc.fontSize(10).text("No activity matched the selected filters.");
    doc.end();
  })
);

router.get(
  "/audit-logs",
  requireRole("SUPER_ADMIN", "ADMIN"),
  asyncHandler(async (req, res) => {
    const page = Math.max(1, parseInt(req.query.page || "1", 10));
    const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize || "50", 10)));
    const where = auditLogFilters(req.query);

    const { rows, count } = await AuditLog.findAndCountAll({
      where,
      include: [{ model: User, as: "actor", attributes: ["id", "fullName", "email"] }],
      order: [["createdAt", "DESC"]],
      limit: pageSize,
      offset: (page - 1) * pageSize,
    });

    const securityActions = ["LOGIN", "LOGIN_FAILED", "ADMIN_CREATED"];
    const securityCount = await AuditLog.count({ where: { action: securityActions } });
    const totalCount = await AuditLog.count();

    res.json({
      logs: rows,
      total: count,
      page,
      pageSize,
      stats: { total: totalCount, security: securityCount },
    });
  })
);

router.delete(
  "/audit-logs",
  requireRole("SUPER_ADMIN", "ADMIN"),
  asyncHandler(async (req, res) => {
    const days = Math.max(1, parseInt(req.query.olderThanDays || "365", 10));
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const { Op } = require("sequelize");
    const deleted = await AuditLog.destroy({ where: { createdAt: { [Op.lt]: cutoff } } });
    res.json({ deleted });
    await logAction(req.auth.userId, "AUDIT_LOGS_PURGED", "settings", null, { deleted, olderThanDays: days });
  })
);

module.exports = router;
