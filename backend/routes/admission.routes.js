// Y-Summit Season 4 2026 — admission desk
//
// Flow on admission day:
//   1. search the participant by name (typo-tolerant, one or two names)
//   2. "Mark paid"  -> confirms payment in person and uses up one slot on the
//                      parish's bank reference code (refused when none are left)
//   3. assign a dormitory
//   4. "Admit"      -> records the check-in
const { Router } = require("express");
const { z } = require("zod");
const { Op } = require("sequelize");
const {
  sequelize, User, Attendance, Parish, Church, Registration,
  Dormitory, GroupBankReference,
} = require("../models");
const { requireAuth, requireRole, ADMIN_ROLES } = require("../middleware/auth");
const { asyncHandler, ApiError } = require("../middleware/errorHandler");
const { logAction } = require("../services/auditService");
const { getForm } = require("../services/settingsService");
const { rankByName } = require("../services/nameSearch");

const router = Router();
const staff = [requireAuth, requireRole(...ADMIN_ROLES)];
const moneyStaff = [requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "FINANCE_ADMIN")];
const superAdminOnly = [requireAuth, requireRole("SUPER_ADMIN")];
const FALLBACK_PRICE = parseInt(process.env.TICKET_PRICE || "2200", 10);

// ---------------------------------------------------------------------
// Participant's own status (used by the participant dashboard)
// ---------------------------------------------------------------------
router.get("/me", requireAuth, asyncHandler(async (req, res) => {
  const user = await User.findByPk(req.auth.userId, {
    attributes: ["id", "fullName", "email", "phone"],
    include: [
      { model: Parish, attributes: ["name"] },
      { model: Attendance, as: "attendances", where: { type: "CHECK_IN" }, required: false },
      { model: Registration, as: "registration", attributes: ["status", "paidAt"],
        include: [{ model: Dormitory, as: "dormitory", attributes: ["name"] }] },
    ],
  });
  if (!user) throw new ApiError(404, "Participant not found.");
  res.json({
    participant: user,
    admitted: Boolean(user.attendances?.length),
    paid: Boolean(user.registration?.paidAt),
    dormitory: user.registration?.dormitory?.name || null,
  });
}));

// ---------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------

// Participant list cached for a few seconds so typing in the search box
// does not hit the database on every keystroke.
let cache = { at: 0, rows: [] };
function clearCache() { cache = { at: 0, rows: [] }; }

async function allParticipants() {
  if (Date.now() - cache.at < 15_000 && cache.rows.length) return cache.rows;
  const users = await User.findAll({
    where: { role: "PARTICIPANT" },
    attributes: ["id", "fullName", "phone", "gender", "parishId", "churchId"],
    include: [
      { model: Parish, attributes: ["id", "name"] },
      { model: Church, attributes: ["name"] },
      { model: Registration, as: "registration", attributes: ["status", "paidAt"] },
    ],
  });
  cache = { at: Date.now(), rows: users.map((u) => u.get({ plain: true })) };
  return cache.rows;
}

// Bank reference codes carry the slots a parish was awarded. The parish on a
// code is free text, so match it loosely ("Githunguri" == "Githunguri Parish").
const normParish = (name) => String(name || "").toLowerCase().replace(/\bparish\b/g, " ").replace(/[^a-z0-9]/g, "");

async function codesForParish(parishName, transaction, lock = false) {
  const key = normParish(parishName);
  if (!key) return [];
  const rows = await GroupBankReference.findAll({
    where: { isActive: true, code: { [Op.like]: "SYS-PARISH-SLOT-%" } },
    order: [["code", "ASC"]],
    transaction,
    ...(lock && transaction ? { lock: transaction.LOCK.UPDATE } : {}),
  });
  return rows.filter((r) => normParish(r.parish) === key);
}

const codeView = (c) => ({
  id: c.id, code: c.code, total: c.totalSlots, used: c.usedSlots,
  remaining: Math.max(0, c.totalSlots - c.usedSlots),
});

async function parishSlots(parishName, transaction) {
  const rows = await codesForParish(parishName, transaction);
  const total = rows.reduce((n, row) => n + Number(row.totalSlots || 0), 0);
  const parish = await Parish.findOne({ where: sequelize.where(sequelize.fn("lower", sequelize.col("name")), String(parishName || "").toLowerCase()), transaction });
  const used = parish ? await Registration.count({
    where: { paidAt: { [Op.ne]: null } },
    include: [{ model: User, as: "user", where: { role: "PARTICIPANT", parishId: parish.id, isSlotExempt: false }, attributes: [] }],
    transaction,
  }) : 0;
  return {
    configured: rows.length > 0,
    codes: rows.map((row) => ({ id: row.id, code: row.code.startsWith("SYS-PARISH-SLOT-") ? "Parish allocation" : row.code, total: row.totalSlots, used: 0, remaining: row.totalSlots })),
    total: rows.length ? total : null,
    used,
    remaining: rows.length ? Math.max(0, total - used) : null,
  };
}

async function loadParticipant(userId) {
  const user = await User.findOne({
    where: { id: userId, role: "PARTICIPANT" },
    attributes: [
      "id", "fullName", "email", "phone", "gender", "dateOfBirth", "idNumber", "avatarUrl", "parishId",
      "emergencyContactName", "emergencyContactPhone",
      "hasMedicalCondition", "medicalCondition", "medication", "allergies", "disability", "dietaryRequirements",
    ],
    include: [
      { model: Parish, attributes: ["id", "name"] },
      { model: Church, attributes: ["name"] },
      { model: Registration, as: "registration",
        include: [{ model: Dormitory, as: "dormitory", attributes: ["id", "name"] }] },
      { model: Attendance, as: "attendances", where: { type: "CHECK_IN" }, required: false, attributes: ["id", "scannedAt", "label"] },
    ],
  });
  if (!user) throw new ApiError(404, "Participant not found.");
  return user;
}

async function describe(userId) {
  const user = await loadParticipant(userId);
  const reg = user.registration;
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    phone: user.phone,
    gender: user.gender,
    dateOfBirth: user.dateOfBirth,
    idNumber: user.idNumber,
    avatarUrl: user.avatarUrl,
    parish: user.Parish ? { id: user.Parish.id, name: user.Parish.name } : null,
    church: user.Church?.name || null,
    emergencyContactName: user.emergencyContactName,
    emergencyContactPhone: user.emergencyContactPhone,
    medical: {
      hasCondition: user.hasMedicalCondition,
      condition: user.medicalCondition,
      medication: user.medication,
      allergies: user.allergies,
      disability: user.disability,
      diet: user.dietaryRequirements,
    },
    paid: Boolean(reg?.paidAt),
    amountDue: reg?.amountDue || 0,
    amountPaid: reg?.amountPaid ?? null,
    paidAt: reg?.paidAt || null,
    dormitory: reg?.dormitory ? { id: reg.dormitory.id, name: reg.dormitory.name } : null,
    admitted: Boolean(user.attendances?.length),
    admittedAt: user.attendances?.[0]?.scannedAt || null,
    slots: await parishSlots(user.Parish?.name),
    registeredWithCode: reg?.groupCode || null,
    paidWithCode: reg?.bankReferenceId ? (await GroupBankReference.findByPk(reg.bankReferenceId, { attributes: ["code"] }))?.code || null : null,
  };
}

// ---------------------------------------------------------------------
// Search — forgiving: one name or two, any order, misspellings, phone digits
// ---------------------------------------------------------------------
router.get("/search", ...staff, asyncHandler(async (req, res) => {
  const q = String(req.query.q ?? req.query.name ?? "").trim();
  if (q.length < 2) return res.json({ items: [] });

  const people = await allParticipants();
  const ranked = rankByName(q, people, { limit: 12 });

  const ids = ranked.map((r) => r.item.id);
  const admitted = ids.length
    ? await Attendance.findAll({ where: { userId: { [Op.in]: ids }, type: "CHECK_IN" }, attributes: ["userId"], group: ["userId"] })
    : [];
  const admittedSet = new Set(admitted.map((a) => a.userId));

  res.json({
    items: ranked.map(({ item, score, exact }) => ({
      id: item.id,
      fullName: item.fullName,
      phone: item.phone,
      gender: item.gender,
      parish: item.Parish?.name || null,
      church: item.Church?.name || null,
      paid: Boolean(item.registration?.paidAt),
      admitted: admittedSet.has(item.id),
      score: Math.round(score * 100),
      exact,
    })),
  });
}));

router.get("/participant/:userId", ...staff, asyncHandler(async (req, res) => {
  res.json({ participant: await describe(req.params.userId) });
}));

// ---------------------------------------------------------------------
// Mark paid — uses one slot on the parish's bank reference code, atomically
// ---------------------------------------------------------------------
router.post("/:userId/mark-paid", ...staff, asyncHandler(async (req, res) => {
  const body = z.object({
    amount: z.coerce.number().int().min(0).max(1_000_000).optional(),
    codeId: z.string().uuid().optional(),
    allowWithoutCode: z.boolean().optional(),
  }).parse(req.body || {});

  await sequelize.transaction(async (t) => {
    const user = await User.findOne({
      where: { id: req.params.userId, role: "PARTICIPANT" },
      include: [{ model: Parish, attributes: ["id", "name"] }],
      transaction: t,
      lock: { level: t.LOCK.UPDATE, of: User },
    });
    if (!user) throw new ApiError(404, "Participant not found.");
    if (!user.Parish) throw new ApiError(409, "This participant has no parish assigned. Update their parish before marking them as paid.");

    let reg = await Registration.findOne({ where: { userId: user.id }, transaction: t, lock: t.LOCK.UPDATE });
    if (reg?.paidAt) throw new ApiError(409, "This participant is already marked as paid.");

    // Finance allocates slots per parish. Admission staff reserve one when marking a participant paid.
    const allocation = await GroupBankReference.findOne({
      where: { code: "SYS-PARISH-SLOT-" + user.Parish.id, parish: user.Parish.name, isActive: true },
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    if (!allocation) throw new ApiError(409, "Finance has not awarded admission slots to " + user.Parish.name + " yet.");
    // Reconcile the allocation against all existing paid registrations, including
    // payments recorded before slot reservation was introduced.
    const alreadyPaid = await Registration.count({
      where: { paidAt: { [Op.ne]: null } },
      include: [{ model: User, as: "user", where: { role: "PARTICIPANT", parishId: user.Parish.id, isSlotExempt: false }, attributes: [] }],
      transaction: t,
    });
    allocation.usedSlots = alreadyPaid;
    if (!user.isSlotExempt && alreadyPaid >= Number(allocation.totalSlots || 0)) {
      throw new ApiError(409, "All " + allocation.totalSlots + " slots awarded to " + user.Parish.name + " have been used. Ask Finance to award more slots.");
    }

    const general = await getForm("generalSettingsForm");
    const fee = general.registrationFee !== undefined && general.registrationFee !== ""
      ? Number(general.registrationFee) : FALLBACK_PRICE;
    const amount = body.amount ?? (reg?.amountDue || fee);

    if (!reg) reg = await Registration.create({ userId: user.id, amountDue: fee }, { transaction: t });
    reg.status = "CONFIRMED";
    reg.amountPaid = amount;
    reg.paidAt = new Date();
    reg.paidById = req.auth.userId;
    reg.bankReferenceId = allocation.id;
    if (!user.isSlotExempt) allocation.usedSlots = Number(allocation.usedSlots || 0) + 1;
    await allocation.save({ transaction: t });
    await reg.save({ transaction: t });

    await logAction(req.auth.userId, "ADMISSION_MARK_PAID", "registration", reg.id,
      { userId: user.id, amount, allocationId: allocation.id, slotsUsed: allocation.usedSlots, slotsTotal: allocation.totalSlots });
  });

  clearCache();
  res.json({ participant: await describe(req.params.userId) });
}));

// Undo a mistaken "paid" — gives the slot back.
router.post("/:userId/undo-paid", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "FINANCE_ADMIN"), asyncHandler(async (req, res) => {
  const reg = await Registration.findOne({ where: { userId: req.params.userId } });
  if (!reg?.paidAt) throw new ApiError(409, "This participant is not marked as paid.");
  const admitted = await Attendance.count({ where: { userId: req.params.userId, type: "CHECK_IN" } });
  if (admitted) throw new ApiError(409, "This participant is already admitted, so the payment cannot be undone.");
  await sequelize.transaction(async (t) => {
    if (reg.bankReferenceId) {
      const code = await GroupBankReference.findByPk(reg.bankReferenceId, { transaction: t, lock: t.LOCK.UPDATE });
      if (code && code.usedSlots > 0) { code.usedSlots -= 1; await code.save({ transaction: t }); }
    }
    reg.amountPaid = null;
    reg.paidAt = null;
    reg.paidById = null;
    reg.bankReferenceId = null;
    await reg.save({ transaction: t });
  });
  await logAction(req.auth.userId, "ADMISSION_UNDO_PAID", "registration", reg.id, { userId: req.params.userId });
  clearCache();
  res.json({ participant: await describe(req.params.userId) });
}));

// ---------------------------------------------------------------------
// Dormitory assignment
// ---------------------------------------------------------------------
router.post("/:userId/dormitory", ...staff, asyncHandler(async (req, res) => {
  const { dormitoryId } = z.object({ dormitoryId: z.coerce.number().int().nullable() }).parse(req.body || {});
  const user = await User.findOne({ where: { id: req.params.userId, role: "PARTICIPANT" }, attributes: ["id", "gender"] });
  if (!user) throw new ApiError(404, "Participant not found.");
  const reg = await Registration.findOne({ where: { userId: user.id } });
  if (!reg) throw new ApiError(409, "This participant has no registration record yet.");
  // Repeating the current assignment must be idempotent: do not write or count a second bed.
  if (reg.dormitoryId === dormitoryId) {
    return res.json({ participant: await describe(user.id) });
  }

  if (dormitoryId !== null) {
    const dorm = await Dormitory.findByPk(dormitoryId);
    if (!dorm) throw new ApiError(404, "Dormitory not found.");
    if (dorm.gender !== "MIXED" && user.gender && dorm.gender !== user.gender) {
      throw new ApiError(409, `${dorm.name} is a ${dorm.gender.toLowerCase()} dormitory.`);
    }
    if (dorm.capacity) {
      const taken = await Registration.count({ where: { dormitoryId: dorm.id, userId: { [Op.ne]: user.id } } });
      if (taken >= dorm.capacity) throw new ApiError(409, `${dorm.name} is full (${dorm.capacity} beds).`);
    }
  }
  reg.dormitoryId = dormitoryId;
  await reg.save();
  await logAction(req.auth.userId, "ADMISSION_ASSIGN_DORM", "registration", reg.id, { userId: user.id, dormitoryId });
  res.json({ participant: await describe(user.id) });
}));

// ---------------------------------------------------------------------
// Admit (check-in) — only once paid
// ---------------------------------------------------------------------
router.post("/:userId/admit", ...staff, asyncHandler(async (req, res) => {
  await sequelize.transaction(async (t) => {
    const user = await User.findOne({ where: { id: req.params.userId, role: "PARTICIPANT" },
      include: [{ model: Parish, attributes: ["id", "name"] }, { model: Registration, as: "registration", attributes: ["status", "paidAt"] }],
      transaction: t, lock: { level: t.LOCK.UPDATE, of: User } });
    if (!user) throw new ApiError(404, "Participant not found.");
    if (!user.registration?.paidAt) throw new ApiError(409, "Mark this participant as paid before admitting them.");
    const label = String(req.body?.label || "").trim();
    const previous = await Attendance.findOne({ where: { userId: user.id, type: "CHECK_IN" }, transaction: t });
    if (previous && !label.toLowerCase().startsWith("re-entry")) throw new ApiError(409, "This participant has already been admitted.");
    if (!user.Parish) throw new ApiError(409, "This participant has no parish assigned. Update their parish before admission.");
    // The parish slot was reserved atomically when this participant was marked paid.
    await Attendance.create({ userId: user.id, type: "CHECK_IN", label: label || "Admission desk", scannedById: req.auth.userId }, { transaction: t });
    await logAction(req.auth.userId, "ADMISSION_ADMIT", "user", user.id, { parishId: user.Parish.id, slotReservedAtPayment: true });
  });
  clearCache();
  res.status(201).json({ participant: await describe(req.params.userId) });
}));

// ---------------------------------------------------------------------
// Bank reference codes (the slots awarded to each parish)
// ---------------------------------------------------------------------
router.get("/codes", ...staff, asyncHandler(async (_req, res) => {
  const [codes, parishes] = await Promise.all([
    GroupBankReference.findAll({ order: [["parish", "ASC"], ["code", "ASC"]] }),
    Parish.findAll({ attributes: ["id", "name"], order: [["name", "ASC"]] }),
  ]);
  const allocations = codes.filter((c) => c.isActive && c.code.startsWith("SYS-PARISH-SLOT-"));
  const summary = await Promise.all(parishes.map(async (p) => {
    const allocation = allocations.find((c) => c.code === `SYS-PARISH-SLOT-${p.id}`);
    const total = allocation ? Number(allocation.totalSlots || 0) : 0;
    const used = await Registration.count({
      where: { paidAt: { [Op.ne]: null } },
      include: [{ model: User, as: "user", where: { role: "PARTICIPANT", parishId: p.id, isSlotExempt: false }, attributes: [] }],
    });
    return { parishId: p.id, parish: p.name, codes: allocation ? 1 : 0, total, used, remaining: Math.max(0, total - used) };
  }));
  res.json({
    items: allocations.map((c) => {
      const isParishAllocation = c.code.startsWith("SYS-PARISH-SLOT-");
      const parishSummary = isParishAllocation ? summary.find((p) => normParish(p.parish) === normParish(c.parish)) : null;
      return {
        ...codeView(c),
        code: isParishAllocation ? "Parish admission slots" : c.code,
        used: parishSummary ? parishSummary.used : c.usedSlots,
        remaining: parishSummary ? parishSummary.remaining : Math.max(0, c.totalSlots - c.usedSlots),
        parish: c.parish,
        isActive: c.isActive,
        isParishAllocation,
      };
    }),
    parishes: summary,
  });
}));

// Add or update codes in bulk: [{ code, parish, totalSlots }]. A code that
// already exists has its parish and slots updated (used slots are kept).
router.post("/codes", ...superAdminOnly, asyncHandler(async (req, res) => {
  const { items } = z.object({
    items: z.array(z.object({
      code: z.string().trim().min(2).max(40),
      parish: z.string().trim().min(2).max(120),
      totalSlots: z.coerce.number().int().min(0).max(100000),
    })).min(1).max(300),
  }).parse(req.body || {});

  const parishes = await Parish.findAll({ attributes: ["name"] });
  const canonical = new Map(parishes.map((p) => [normParish(p.name), p.name]));
  const unknown = items.filter((i) => !canonical.has(normParish(i.parish)));
  if (unknown.length) {
    throw new ApiError(400, `Unknown parish: ${[...new Set(unknown.map((u) => u.parish))].join(", ")}. Check the spelling against Structure.`);
  }

  let created = 0; let updated = 0;
  await sequelize.transaction(async (t) => {
    for (const i of items) {
      const code = i.code.toUpperCase();
      const parish = canonical.get(normParish(i.parish));
      const existing = await GroupBankReference.findOne({ where: { code }, transaction: t, lock: t.LOCK.UPDATE });
      if (existing) {
        await existing.update({ parish, totalSlots: i.totalSlots, isActive: true }, { transaction: t });
        updated++;
      } else {
        await GroupBankReference.create({ code, parish, totalSlots: i.totalSlots, usedSlots: 0 }, { transaction: t });
        created++;
      }
    }
  });
  await logAction(req.auth.userId, "ADMISSION_SET_CODES", "bankReference", null, { created, updated });
  res.status(201).json({ created, updated });
}));

router.post("/codes/add-capacity", ...superAdminOnly, asyncHandler(async (req, res) => {
  const { parishId, additionalSlots } = z.object({
    parishId: z.coerce.number().int().positive(),
    additionalSlots: z.coerce.number().int().min(1).max(100000),
  }).parse(req.body || {});
  await sequelize.transaction(async (t) => {
    const parish = await Parish.findByPk(parishId, { transaction: t, lock: t.LOCK.UPDATE });
    if (!parish) throw new ApiError(404, "Parish not found.");
    const code = `SYS-PARISH-SLOT-${parish.id}`;
    const allocation = await GroupBankReference.findOne({ where: { code }, transaction: t, lock: t.LOCK.UPDATE });
    if (allocation) {
      await allocation.update({
        totalSlots: Number(allocation.totalSlots || 0) + additionalSlots,
        isActive: true,
        parish: parish.name,
      }, { transaction: t });
    } else {
      await GroupBankReference.create({ code, parish: parish.name, totalSlots: additionalSlots, usedSlots: 0, isActive: true }, { transaction: t });
    }
  });
  await logAction(req.auth.userId, "ADMISSION_ADD_PARISH_CAPACITY", "parish", String(parishId), { additionalSlots });
  res.status(201).json({ ok: true, added: additionalSlots });
}));

router.patch("/codes/:id", ...superAdminOnly, asyncHandler(async (req, res) => {
  const body = z.object({
    totalSlots: z.coerce.number().int().min(0).max(100000).optional(),
    isActive: z.boolean().optional(),
  }).parse(req.body || {});
  const code = await GroupBankReference.findByPk(req.params.id);
  if (!code) throw new ApiError(404, "Code not found.");
  if (body.totalSlots !== undefined) {
    let used = Number(code.usedSlots || 0);
    if (code.code.startsWith("SYS-PARISH-SLOT-")) {
      const parishId = Number(code.code.slice("SYS-PARISH-SLOT-".length));
      used = await Attendance.count({
        where: { type: "CHECK_IN" },
        include: [{ model: User, as: "user", where: { role: "PARTICIPANT", parishId, isSlotExempt: false }, attributes: [] }],
      });
    }
    if (body.totalSlots < used) {
      throw new ApiError(409, `${used} slot(s) are already used on ${code.parish}, so capacity cannot go below that.`);
    }
  }
  await code.update(body);
  await logAction(req.auth.userId, "ADMISSION_UPDATE_CODE", "bankReference", String(code.id), body);
  res.json({ ok: true });
}));

router.delete("/codes/:id", ...superAdminOnly, asyncHandler(async (req, res) => {
  const code = await GroupBankReference.findByPk(req.params.id);
  if (!code) throw new ApiError(404, "Code not found.");
  const inUse = await Registration.count({ where: { bankReferenceId: code.id } });
  if (code.usedSlots > 0 || inUse) throw new ApiError(409, `${code.code} already has payments recorded against it. Set it inactive instead of deleting.`);
  await code.destroy();
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------
// Dormitories
// ---------------------------------------------------------------------
async function dormitoriesWithOccupancy() {
  const dorms = await Dormitory.findAll({ order: [["name", "ASC"]] });
  const regs = await Registration.findAll({ where: { dormitoryId: { [Op.ne]: null } }, attributes: ["dormitoryId"] });
  const count = {};
  for (const r of regs) count[r.dormitoryId] = (count[r.dormitoryId] || 0) + 1;
  return dorms.map((d) => ({
    id: d.id, name: d.name, gender: d.gender, capacity: d.capacity,
    occupied: count[d.id] || 0,
    available: d.capacity ? Math.max(0, d.capacity - (count[d.id] || 0)) : null,
  }));
}

router.get("/dormitories", ...staff, asyncHandler(async (_req, res) => {
  res.json({ items: await dormitoriesWithOccupancy() });
}));

const dormSchema = z.object({
  name: z.string().trim().min(1).max(80),
  gender: z.enum(["MALE", "FEMALE", "MIXED"]).default("MIXED"),
  capacity: z.coerce.number().int().min(1).max(5000).nullable().optional(),
});

// Add one dormitory, or many at once by passing `names` (one per line in the UI).
router.post("/dormitories", ...staff, asyncHandler(async (req, res) => {
  const bulk = z.object({
    names: z.array(z.string().trim().min(1).max(80)).min(1).max(100),
    gender: z.enum(["MALE", "FEMALE", "MIXED"]).default("MIXED"),
    capacity: z.coerce.number().int().min(1).max(5000).nullable().optional(),
  }).safeParse(req.body || {});
  const entries = bulk.success
    ? bulk.data.names.map((name) => ({ name, gender: bulk.data.gender, capacity: bulk.data.capacity ?? null }))
    : [dormSchema.parse(req.body || {})].map((d) => ({ ...d, capacity: d.capacity ?? null }));

  for (const e of entries) {
    const exists = await Dormitory.findOne({ where: sequelize.where(sequelize.fn("lower", sequelize.col("name")), e.name.toLowerCase()) });
    if (!exists) await Dormitory.create(e);
  }
  res.status(201).json({ items: await dormitoriesWithOccupancy() });
}));

router.patch("/dormitories/:id", ...staff, asyncHandler(async (req, res) => {
  const body = dormSchema.partial().parse(req.body || {});
  const dorm = await Dormitory.findByPk(req.params.id);
  if (!dorm) throw new ApiError(404, "Dormitory not found.");
  await dorm.update(body);
  res.json({ items: await dormitoriesWithOccupancy() });
}));

router.delete("/dormitories/:id", ...staff, asyncHandler(async (req, res) => {
  const dorm = await Dormitory.findByPk(req.params.id);
  if (!dorm) throw new ApiError(404, "Dormitory not found.");
  const occupied = await Registration.count({ where: { dormitoryId: dorm.id } });
  if (occupied) throw new ApiError(409, `${dorm.name} still has ${occupied} participant(s) assigned. Move them first.`);
  await dorm.destroy();
  res.json({ items: await dormitoriesWithOccupancy() });
}));

// ---------------------------------------------------------------------
// Desk totals
// ---------------------------------------------------------------------
router.get("/summary", ...staff, asyncHandler(async (_req, res) => {
  const [registered, paid, admitted, collected] = await Promise.all([
    User.count({ where: { role: "PARTICIPANT", isSlotExempt: false } }),
    Registration.count({ where: { paidAt: { [Op.ne]: null } } }),
    Attendance.count({ where: { type: "CHECK_IN" }, include: [{ model: User, as: "user", where: { role: "PARTICIPANT", isSlotExempt: false }, attributes: [] }], distinct: true, col: "userId" }),
    Registration.sum("amountPaid", { where: { paidAt: { [Op.ne]: null } } }),
  ]);
  res.json({ registered, paid, admitted, collected: collected || 0 });
}));

module.exports = router;
