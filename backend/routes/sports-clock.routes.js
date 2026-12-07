// Durable per-fixture football match clock. State is stored in SystemSetting
// so a refresh, browser restart, or second admin device does not reset it.
const { Router } = require("express");
const { z } = require("zod");
const { SportsEvent, SystemSetting } = require("../models");
const { requireAuth, requireRole } = require("../middleware/auth");
const { asyncHandler, ApiError } = require("../middleware/errorHandler");

const router = Router();
const HALF_MS = 25 * 60 * 1000;
const keyFor = (id) => `sports_clock_${id}`;

function snapshot(state) {
  let remainingMs = Math.max(0, Number(state.remainingMs) || 0);
  if (state.runningSince) {
    remainingMs = Math.max(0, remainingMs - (Date.now() - new Date(state.runningSince).getTime()));
  }
  return { ...state, remainingMs, expired: remainingMs === 0 && Boolean(state.runningSince) };
}

async function readState(eventId) {
  const [setting] = await SystemSetting.findOrCreate({
    where: { key: keyFor(eventId) },
    defaults: { value: { period: "FIRST_HALF", remainingMs: HALF_MS, addedMinutes: 0, runningSince: null, phase: "READY" } },
  });
  return { setting, state: setting.value };
}

router.get("/:id", requireAuth, asyncHandler(async (req, res) => {
  const event = await SportsEvent.findByPk(req.params.id);
  if (!event) throw new ApiError(404, "Fixture not found");
  const { state } = await readState(event.id);
  res.json({ clock: snapshot(state), event });
}));

const actionSchema = z.object({
  action: z.enum(["START", "PAUSE", "HALF_TIME", "START_SECOND_HALF", "ADD_TIME", "FULL_TIME", "RESET"]),
  minutes: z.number().int().min(1).max(30).optional(),
});

router.patch("/:id", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "SPORTS_ADMIN"), asyncHandler(async (req, res) => {
  const { action, minutes } = actionSchema.parse(req.body);
  const event = await SportsEvent.findByPk(req.params.id);
  if (!event) throw new ApiError(404, "Fixture not found");
  const { setting, state: saved } = await readState(event.id);
  let state = snapshot(saved);
  const now = new Date().toISOString();

  if (action === "RESET") {
    state = { period: "FIRST_HALF", remainingMs: HALF_MS, addedMinutes: 0, runningSince: null, phase: "READY" };
    await event.update({ status: "SCHEDULED" });
  } else if (action === "START") {
    if (state.period !== "FIRST_HALF" || !["READY", "PAUSED"].includes(state.phase) || state.remainingMs <= 0) throw new ApiError(409, "First half cannot be started in the current match state.");
    state.runningSince = now; state.phase = "RUNNING";
    await event.update({ status: "ONGOING" });
  } else if (action === "PAUSE") {
    state.remainingMs = state.remainingMs; state.runningSince = null; state.phase = "PAUSED";
  } else if (action === "HALF_TIME") {
    if (state.period !== "FIRST_HALF") throw new ApiError(409, "Half-time is only available during the first half.");
    state.remainingMs = 0; state.runningSince = null; state.phase = "HALF_TIME";
  } else if (action === "START_SECOND_HALF") {
    if (state.period !== "FIRST_HALF" || state.phase !== "HALF_TIME") throw new ApiError(409, "End the first half before starting the second half.");
    state.period = "SECOND_HALF"; state.remainingMs = HALF_MS; state.addedMinutes = 0; state.runningSince = now; state.phase = "RUNNING";
    await event.update({ status: "ONGOING" });
  } else if (action === "ADD_TIME") {
    if (!minutes) throw new ApiError(400, "Enter the number of added minutes.");
    if (state.runningSince) throw new ApiError(409, "Pause the clock before adding time.");
    state.remainingMs += minutes * 60 * 1000;
    state.addedMinutes = (Number(state.addedMinutes) || 0) + minutes;
    state.phase = "PAUSED";
  } else if (action === "FULL_TIME") {
    state.remainingMs = 0; state.runningSince = null; state.phase = "FULL_TIME";
    await event.update({ status: "COMPLETED" });
  }

  await setting.update({ value: state });
  res.json({ clock: snapshot(state), event });
}));

module.exports = router;
