// Y-Summit Season 4 2026 — Express app
require("dotenv").config();
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const rateLimit = require("express-rate-limit");
const { sequelize } = require("./models");
const { errorHandler, notFoundHandler } = require("./middleware/errorHandler");
const { requestCounter } = require("./middleware/requestCounter");

const authRoutes = require("./routes/auth.routes");
const activityRoutes = require("./routes/activity.routes");
const structureRoutes = require("./routes/structure.routes");
const registrationRoutes = require("./routes/registration.routes");
const admissionRoutes = require("./routes/admission.routes");
const attendanceRoutes = require("./routes/attendance.routes");
const announcementsRoutes = require("./routes/announcements.routes");
const galleryRoutes = require("./routes/gallery.routes");
const sportsRoutes = require("./routes/sports.routes");
const sportsClockRoutes = require("./routes/sports-clock.routes");
const judgingRoutes = require("./routes/judging.routes");
const adminRoutes = require("./routes/admin.routes");
const financeRoutes = require("./routes/finance.routes");
const uploadsRoutes = require("./routes/uploads.routes");
const certificatesRoutes = require("./routes/certificates.routes");
const publicRoutes = require("./routes/public.routes");
const exportsRoutes = require("./routes/exports.routes");
const reportsRoutes = require("./routes/reports.routes");

const app = express();

app.set("trust proxy", 1);
app.use(helmet());
// Keep the production website origins allowed even if FRONTEND_URL is
// missing or contains only a preview URL in the hosting environment.
const allowedFrontendOrigins = [
  "https://githunguripresbytaryyouthsummit.co.ke",
  "https://www.githunguripresbytaryyouthsummit.co.ke",
  ...(process.env.FRONTEND_URL || "").split(",").map((s) => s.trim()).filter(Boolean),
];
app.use(
  cors({
    origin: [...new Set(allowedFrontendOrigins)],
    credentials: true,
  })
);
app.use(morgan(process.env.NODE_ENV === "production" ? "combined" : "dev"));
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true }));

const globalLimiter = rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: true, legacyHeaders: false });
app.use(globalLimiter);
app.use(requestCounter);

// Readiness check: report healthy only when the API can reach its database.
// Do not expose connection details or credentials in the response.
app.get("/health", async (_req, res) => {
  try {
    await sequelize.authenticate();
    return res.status(200).json({ ok: true, service: "gy-summit-2026-api", database: "connected" });
  } catch (_err) {
    return res.status(503).json({ ok: false, service: "gy-summit-2026-api", database: "unavailable" });
  }
});

app.use("/api/auth", authRoutes);
app.use("/api/activity", activityRoutes);
app.use("/api/structure", structureRoutes);
app.use("/api/registration", registrationRoutes);
app.use("/api/admission", admissionRoutes);
app.use("/api/attendance", attendanceRoutes);
app.use("/api/announcements", announcementsRoutes);
app.use("/api/gallery", galleryRoutes);
app.use("/api/sports", sportsRoutes);
app.use("/api/sports-clock", sportsClockRoutes);
app.use("/api/judging", judgingRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/finance", financeRoutes);
app.use("/api/uploads", uploadsRoutes);
app.use("/api/certificates", certificatesRoutes);
app.use("/api/public", publicRoutes);
app.use("/api/exports", exportsRoutes);
app.use("/api/reports", reportsRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
