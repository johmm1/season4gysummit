// Y-Summit Season 4 2026 — judges platform API.
//
//   Judges (role JUDGE)         GET  /performances   performances to mark + their own marks
//                               GET  /criteria       criteria and weights for a category
//                               PUT  /events/:id/score   save / update their marks
//   Admins (SUPER_ADMIN, ADMIN, SPORTS_ADMIN)
//                               GET/POST /judges     list / create judge accounts
//                               PATCH /judges/:id    reset password / activate / deactivate
//                               GET  /events/:id/results  every judge's marks for a performance
//                               GET  /leaderboard    ranked results per category
//
// A judge only ever sees their own marks - never other judges' - so scores
// can't be influenced. Marks lock once a performance is marked COMPLETED.

const { Router } = require("express");
const bcrypt = require("bcryptjs");
const { z } = require("zod");
const { Op } = require("sequelize");
const { SportsEvent, JudgeScore, User, SystemSetting, Parish, ParishCompetitionResult } = require("../models");
const judging = require("../services/judgingService");
const planner = require("../services/fixturePlanner");
const { requireAuth, requireRole } = require("../middleware/auth");
const { asyncHandler, ApiError } = require("../middleware/errorHandler");
const { logAction } = require("../services/auditService");
const { normalizePhone } = require("../services/phoneUtils");

const router = Router();
const ADMINS = ["SUPER_ADMIN", "ADMIN", "SPORTS_ADMIN"];
const SUPER_ADMINS = ["SUPER_ADMIN"];
async function configuredCriteria() { const row = await SystemSetting.findByPk("judgingCriteria"); return row?.value || null; }
async function criteriaFor(category) { return judging.criteriaFor(category, await configuredCriteria()); }
async function assertJudgeAssignment(judge,event) { if (!judge || judge.role !== "JUDGE") throw new ApiError(403,"Judge account required."); if (!judge.judgingCategory || event.category !== judge.judgingCategory) throw new ApiError(403,`This account is assigned to ${judge.judgingCategory || "no category"} only.`); }

const categorySchema = z.enum(judging.JUDGED_CATEGORIES);

// ---------------------------- judge-facing ----------------------------

router.get(
  "/criteria",
  requireAuth,
  requireRole("JUDGE", ...ADMINS),
  asyncHandler(async (req, res) => {
    const category = categorySchema.parse(req.query.category);
    res.json({ category, criteria: await criteriaFor(category), max: judging.MAX_PER_CRITERION });
  })
);

// Judges get their own list (with their marks). Organisers can open the same
// list to check what the judges will see.
router.get(
  "/performances",
  requireAuth,
  requireRole("JUDGE", ...ADMINS),
  asyncHandler(async (req, res) => {
    const where = { category: { [Op.in]: judging.JUDGED_CATEGORIES } };
    if (req.auth.role === "JUDGE") { const judge=req.currentUser; if (!judge.judgingCategory) throw new ApiError(403,"Your competition assignment is incomplete. Contact the organisers."); where.category=judge.judgingCategory; }
    else if (req.query.category) where.category = categorySchema.parse(req.query.category);

    const events = await SportsEvent.findAll({
      where,
      include: [{ model: JudgeScore, as: "judgeScores", required: false, where: { judgeId: req.auth.userId } }],
      order: [["startsAt", "ASC"]],
    });

    const custom = await configuredCriteria();

    const items = events.map((e) => {
      const { date, time } = planner.splitEat(e.startsAt);
      const mine = (e.judgeScores || [])[0] || null;
      return {
        id: e.id,
        category: e.category,
        round: e.round,
        group: e.group,
        bracketSlot: e.bracketSlot,
        team: e.teamHome,
        venue: e.venue,
        date,
        time,
        status: e.status,
        locked: e.status === "COMPLETED",
        ready: Boolean(e.teamHome) && !/TBD/i.test(e.teamHome), // finals only become markable once finalists are known
        myScore: mine ? { scores: mine.scores, total: Number(mine.total), comments: mine.comments } : null,
      };
    });
    const criteria = {};
    for (const c of judging.JUDGED_CATEGORIES) criteria[c] = judging.criteriaFor(c, weights, custom);
    let assignment=null; if(req.auth.role==="JUDGE"){assignment={category:req.currentUser.judgingCategory||null};}
    res.json({ performances: items, criteria, max: judging.MAX_PER_CRITERION, assignment });
  })
);

const scoreSchema = z.object({
  scores: z.record(z.any()),
  comments: z.string().max(500).optional(),
});

router.put(
  "/events/:id/score",
  requireAuth,
  requireRole("JUDGE"),
  asyncHandler(async (req, res) => {
    const event = await SportsEvent.findByPk(req.params.id);
    if (!event || !judging.isJudged(event.category)) throw new ApiError(404, "Performance not found.");
    await assertJudgeAssignment(req.currentUser,event);
    if (event.status === "COMPLETED") throw new ApiError(409, "This performance is closed — marks can no longer be changed.");
    if (!event.teamHome || /TBD/i.test(event.teamHome)) throw new ApiError(409, "This performance doesn't have a team yet.");

    const body = scoreSchema.parse(req.body);
    const criteria = await criteriaFor(event.category);
    const check = judging.validateMarks(criteria, body.scores);
    if (!check.ok) throw new ApiError(400, check.error);
    const total = judging.computeTotal(criteria, check.scores);

    const existing = await JudgeScore.findOne({ where: { sportsEventId: event.id, judgeId: req.auth.userId } });
    if (existing) {
      await existing.update({ scores: check.scores, total, comments: body.comments || null });
    } else {
      await JudgeScore.create({ sportsEventId: event.id, judgeId: req.auth.userId, scores: check.scores, total, comments: body.comments || null });
    }
    await logAction(req.auth.userId, "JUDGE_SCORE_SAVED", "sports", event.id, { category: event.category, team: event.teamHome, total });
    res.json({ saved: true, total, scores: check.scores });
  })
);

// ---------------------------- admin-facing ----------------------------

router.get(
  "/judges",
  requireAuth,
  requireRole(...SUPER_ADMINS),
  asyncHandler(async (_req, res) => {
    const judges = await User.findAll({
      where: { role: "JUDGE" },
      attributes: ["id", "fullName", "email", "phone", "judgingCategory", "isActive", "createdAt"],
      order: [["fullName", "ASC"]],
    });
    const counts = await JudgeScore.findAll({ attributes: ["judgeId"], raw: true });
    const byJudge = {};
    for (const c of counts) byJudge[c.judgeId] = (byJudge[c.judgeId] || 0) + 1;
    res.json({ judges: judges.map((j) => ({ ...j.toJSON(), marked: byJudge[j.id] || 0 })) });
  })
);

const createJudgeSchema = z.object({
  fullName: z.string().min(2).max(120),
  email: z.string().email(),
  phone: z.string().min(9).max(20),
  password: z.string().min(8).max(100),
  category: categorySchema,
});

router.post(
  "/judges",
  requireAuth,
  requireRole(...SUPER_ADMINS),
  asyncHandler(async (req, res) => {
    const body = createJudgeSchema.parse(req.body);
    const email = body.email.toLowerCase();
    const phone = normalizePhone(body.phone);
    if (await User.findOne({ where: { phone } })) throw new ApiError(409, "An account with this phone number already exists.");
    const judge = await User.create({
      fullName: body.fullName,
      email,
      phone,
      passwordHash: await bcrypt.hash(body.password, 12),
      role: "JUDGE", judgingCategory: body.category,
    });
    await logAction(req.auth.userId, "JUDGE_CREATED", "sports", judge.id, { email });
    res.status(201).json({ judge: { id: judge.id, fullName: judge.fullName, email: judge.email, phone: judge.phone } });
  })
);

const patchJudgeSchema = z.object({
  password: z.string().min(8).max(100).optional(),
  isActive: z.boolean().optional(),
  category: categorySchema.optional(),
});

router.patch(
  "/judges/:id",
  requireAuth,
  requireRole(...SUPER_ADMINS),
  asyncHandler(async (req, res) => {
    const judge = await User.findOne({ where: { id: req.params.id, role: "JUDGE" } });
    if (!judge) throw new ApiError(404, "Judge not found.");
    const body = patchJudgeSchema.parse(req.body);
    if (body.password) judge.passwordHash = await bcrypt.hash(body.password, 12);
    if (body.isActive !== undefined) judge.isActive = body.isActive;
    if (body.category !== undefined) judge.judgingCategory=body.category;
    await judge.save();
    await logAction(req.auth.userId, "JUDGE_UPDATED", "sports", judge.id, { passwordReset: Boolean(body.password), isActive: body.isActive });
    res.json({ updated: true });
  })
);

router.get(
  "/events/:id/results",
  requireAuth,
  requireRole(...ADMINS),
  asyncHandler(async (req, res) => {
    const event = await SportsEvent.findByPk(req.params.id, {
      include: [
        { model: JudgeScore, as: "judgeScores", required: false, include: [{ model: User, as: "judge", attributes: ["id", "fullName"] }] },

      ],
    });
    if (!event || !judging.isJudged(event.category)) throw new ApiError(404, "Performance not found.");

    res.json({
      team: event.teamHome,
      category: event.category,
      criteria: await criteriaFor(event.category),
      marks: event.judgeScores.map((s) => ({ judge: s.judge?.fullName || "Judge", scores: s.scores, total: Number(s.total), comments: s.comments })),
      average: judging.eventAverage(event),
    });
  })
);

// Every judge marks on their own and never sees the others. The organisers
// (super admin included) see the AVERAGE of all judges' totals for each
// performance, so one judge's high or low mark cannot decide a result alone:
//   Judge 1: Team A 10, Team B 5  /  Judge 2: Team A 5, Team B 10
//   -> Team A average 7.5, Team B average 7.5 (a tie, shown as a tie).
// The Grand Final ranking decides the overall winner.
router.get(
  "/leaderboard",
  requireAuth,
  requireRole(...ADMINS),
  asyncHandler(async (req, res) => {
    const category = categorySchema.parse(req.query.category || "Folk Song");
    const events = await SportsEvent.findAll({
      where: { category },
      include: [
        { model: JudgeScore, as: "judgeScores", required: false, include: [{ model: User, as: "judge", attributes: ["id", "fullName"] }] },

      ],
      order: [["startsAt", "ASC"]],
    });

    const activeJudges = await User.count({ where: { role: "JUDGE", isActive: true, judgingCategory: category } });

    const rows = events
      .filter((e) => e.teamHome && !/TBD/i.test(e.teamHome))
      .map((e) => ({
        id: e.id,
        team: e.teamHome,
        round: e.round,
        group: e.group,
        judges: judging.judgeCount(e),
        judgesExpected: activeJudges,
        // each judge's own total, so the average can be checked at a glance
        marks: (e.judgeScores || []).map((s) => ({ judge: s.judge?.fullName || "Judge", total: Number(s.total) })),
        average: judging.eventAverage(e),
      }));

    const rank = (list) => {
      const sorted = list.filter((r) => r.average !== null).sort((a, b) => b.average - a.average);
      let last = null;
      let lastRank = 0;
      return sorted.map((r, i) => {
        const tied = last !== null && r.average === last;
        if (!tied) lastRank = i + 1;
        last = r.average;
        return { ...r, rank: lastRank };
      });
    };

    const ranked = rank(rows);
    const unmarked = rows.filter((r) => r.average === null);

    // Overall result = the Grand Final, ranked by the judges' average.
    const finalRows = rows.filter((r) => r.round === "FINAL");
    const finalRanked = rank(finalRows);
    const finalWaiting = finalRows.filter((r) => r.average === null);
    const topScore = finalRanked.length ? finalRanked[0].average : null;
    const leaders = finalRanked.filter((r) => r.average === topScore);
    const allJudged = finalRows.length > 0 && finalWaiting.length === 0
      && finalRows.every((r) => r.judges >= Math.max(1, activeJudges));
    const final = {
      ranked: finalRanked,
      waiting: finalWaiting.map((r) => r.team),
      // "provisional" until every Grand Final performance has marks from every active judge
      complete: allJudged,
      tie: leaders.length > 1,
      winner: leaders.length === 1 ? leaders[0] : null,
      leaders: leaders.map((r) => r.team),
    };
    res.json({ category, ranked, unmarked, final });
  })
);

// One central editable marks matrix for the 11 participating parishes.
const PARISH_MARK_CATEGORIES = ["Football", "Folk Song", "Dance", "Modelling"];
const PARISH_MARK_IDS = [1, 2, 4, 6, 7, 8, 9, 10, 11, 14, 15];
const parishMarksSchema = z.object({
  updates: z.array(z.object({
    parishId: z.number().int().positive(),
    category: z.enum(PARISH_MARK_CATEGORIES),
    mark: z.number().int().min(0).max(11).nullable(),
  })).min(1).max(100),
});

router.get(
  "/parish-marks",
  requireAuth,
  requireRole(...ADMINS),
  asyncHandler(async (_req, res) => {
    const parishes = await Parish.findAll({
      where: { id: { [Op.in]: PARISH_MARK_IDS } },
      attributes: ["id", "name"],
      order: [["name", "ASC"]],
    });
    const results = await ParishCompetitionResult.findAll({
      where: { parishId: { [Op.in]: PARISH_MARK_IDS } },
      attributes: ["parishId", "category", "position", "points"],
      raw: true,
    });
    const byParish = {};
    for (const result of results) {
      byParish[result.parishId] ||= {};
      byParish[result.parishId][result.category] = result.position;
    }
    res.json({
      categories: PARISH_MARK_CATEGORIES,
      parishes: parishes.map((parish) => ({
        id: parish.id,
        name: parish.name,
        marks: byParish[parish.id] || {},
      })),
    });
  })
);

router.put(
  "/parish-marks",
  requireAuth,
  requireRole(...ADMINS),
  asyncHandler(async (req, res) => {
    const body = parishMarksSchema.parse(req.body);
    const allowedIds = new Set(PARISH_MARK_IDS);
    if (body.updates.some((item) => !allowedIds.has(item.parishId))) {
      throw new ApiError(400, "One or more parish IDs are not in the official 11-parish competition list.");
    }
    await ParishCompetitionResult.sequelize.transaction(async (transaction) => {
      for (const item of body.updates) {
        const where = { parishId: item.parishId, category: item.category };
        if (item.mark === null) {
          await ParishCompetitionResult.destroy({ where, transaction });
          continue;
        }
        const position = item.mark;
        await ParishCompetitionResult.upsert({
          ...where,
          position,
          points: position === 0 ? 0 : 12 - position,
        }, { transaction });
      }
    });
    await logAction(req.auth.userId, "PARISH_COMPETITION_RESULTS_UPDATED", "judging", null, {
      updates: body.updates.length,
      categories: [...new Set(body.updates.map((item) => item.category))],
    });
    res.json({ saved: true, updated: body.updates.length });
  })
);

router.get("/config",requireAuth,requireRole("SUPER_ADMIN"),asyncHandler(async(_req,res)=>{const custom=await configuredCriteria(),criteria={};for(const category of judging.JUDGED_CATEGORIES)criteria[category]=judging.criteriaFor(category,custom);res.json({criteria,max:judging.MAX_PER_CRITERION});}));
router.put("/config",requireAuth,requireRole("SUPER_ADMIN"),asyncHandler(async(req,res)=>{const schema=z.object({criteria:z.record(z.array(z.object({key:z.string().min(1).max(40),label:z.string().min(2).max(120),weight:z.number().positive().max(100)})).min(1))});const body=schema.parse(req.body);for(const category of judging.JUDGED_CATEGORIES){const rows=body.criteria[category];if(!rows?.length||Math.abs(rows.reduce((sum,x)=>sum+x.weight,0)-100)>0.0001)throw new ApiError(400,`${category} criteria must add up to exactly 100%.`);if(new Set(rows.map(x=>x.key)).size!==rows.length)throw new ApiError(400,`${category} criteria keys must be unique.`);}await SystemSetting.upsert({key:"judgingCriteria",value:body.criteria});await logAction(req.auth.userId,"JUDGING_CRITERIA_UPDATED","sports",null,{categories:judging.JUDGED_CATEGORIES});res.json({saved:true});}));

/* Participant-facing, read-only parish results.
   Reads the exact rows saved by the admin matrix; never calculates a second
   set of competition scores from judge averages. */
router.get(
  "/tabulation",
  requireAuth,
  asyncHandler(async (_req, res) => {
    const [parishes, results] = await Promise.all([
      Parish.findAll({
        where: { id: { [Op.in]: PARISH_MARK_IDS } },
        attributes: ["id", "name"],
        order: [["name", "ASC"]],
      }),
      ParishCompetitionResult.findAll({
        where: { parishId: { [Op.in]: PARISH_MARK_IDS } },
        attributes: ["parishId", "category", "position", "points"],
        raw: true,
      }),
    ]);
    const byParish = new Map();
    for (const row of results) {
      if (!byParish.has(row.parishId)) byParish.set(row.parishId, {});
      byParish.get(row.parishId)[row.category] = {
        position: Number(row.position),
        points: Number(row.points),
      };
    }
    const categories = PARISH_MARK_CATEGORIES;
    // Publish to participants only after every official parish has an explicit
    // saved entry in all four competitions (including 0 for non-participation).
    const expectedEntries = parishes.length * categories.length;
    const savedEntries = results.filter((row) => categories.includes(row.category)).length;
    const published = parishes.length === PARISH_MARK_IDS.length && savedEntries === expectedEntries;
    if (!published) {
      return res.json({
        published: false,
        categories,
        completeCount: 0,
        totalParishes: parishes.length,
        savedEntries,
        expectedEntries,
        remainingEntries: Math.max(0, expectedEntries - savedEntries),
        parishes: [],
      });
    }
    const rows = parishes.map((parish) => {
      const marks = byParish.get(parish.id) || {};
      const scores = {};
      const positions = {};
      for (const category of categories) {
        scores[category] = marks[category]?.points ?? null;
        positions[category] = marks[category]?.position ?? null;
      }
      const complete = categories.every((category) => scores[category] !== null);
      const total = complete ? categories.reduce((sum, category) => sum + scores[category], 0) : null;
      return { id: parish.id, name: parish.name, positions, scores, total };
    });
    const ranked = rows.filter((row) => row.total !== null).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
    let previousTotal = null;
    let currentRank = 0;
    ranked.forEach((row, index) => {
      if (previousTotal === null || row.total !== previousTotal) currentRank = index + 1;
      row.rank = currentRank;
      previousTotal = row.total;
    });
    const rankById = new Map(ranked.map((row) => [row.id, row.rank]));
    res.json({
      published: true,
      categories,
      parishes: rows.map((row) => ({ ...row, rank: rankById.get(row.id) ?? null })),
      completeCount: ranked.length,
      totalParishes: rows.length,
      savedEntries,
      expectedEntries,
    });
  })
);

module.exports = router;
