// Y-Summit Season 4 2026 — Sequelize models and associations
const { DataTypes } = require("sequelize");
const { sequelize } = require("../config/database");

const ROLES = ["SUPER_ADMIN", "ADMIN", "FINANCE_ADMIN", "ADMISSIONS_ADMIN", "SPORTS_ADMIN", "GALLERY_ADMIN", "JUDGE", "PARTICIPANT"];
// JUDGE is deliberately NOT an admin role: judges can only reach the judging
// routes (routes/judging.routes.js), never the rest of the admin API.
const ADMIN_ROLES = ROLES.filter((r) => r !== "PARTICIPANT" && r !== "JUDGE");

// ---- Church structure (dynamic dropdowns on register.html) ----

const Presbytery = sequelize.define("Presbytery", {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING(120), allowNull: false, unique: true },
});

const Parish = sequelize.define("Parish", {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING(120), allowNull: false },
});

const ParishCompetitionResult = sequelize.define("ParishCompetitionResult", {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  parishId: { type: DataTypes.INTEGER, allowNull: false },
  category: { type: DataTypes.STRING(40), allowNull: false },
  position: { type: DataTypes.INTEGER, allowNull: false, validate: { min: 0, max: 11 } },
  points: { type: DataTypes.INTEGER, allowNull: false, validate: { min: 0, max: 11 } },
}, {
  indexes: [{ unique: true, fields: ["parishId", "category"] }, { fields: ["category", "position"] }],
});

const Church = sequelize.define("Church", {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING(120), allowNull: false },
});

// ---- Core ----

const User = sequelize.define("User", {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  fullName: { type: DataTypes.STRING(120), allowNull: false },
  // Optional for legacy accounts; new participant registrations require a unique username.
  // Usernames support Unicode, emojis and symbols; uniqueness is enforced by the database index.
  username: { type: DataTypes.STRING(24), allowNull: true, unique: true },
  // Email is NOT unique: a chairperson or parent may register several youths
  // under one address. The phone number is the unique identity.
  email: { type: DataTypes.STRING(160), allowNull: true, validate: { isEmail: true } },
  phone: { type: DataTypes.STRING(20), allowNull: false, unique: true },
  whatsappStatus: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "UNKNOWN" },
  whatsappChannelJoined: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  whatsappJoinedAt: { type: DataTypes.DATE, allowNull: true },
  passwordHash: { type: DataTypes.STRING(100), allowNull: false },
  // Legacy flag from the removed OTP flow. Nothing reads it any more; it stays
  // only so the existing database column keeps its default.
  isVerified: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  resetTokenHash: { type: DataTypes.STRING(64), allowNull: true },
  resetTokenExpiresAt: { type: DataTypes.DATE, allowNull: true },
  role: { type: DataTypes.ENUM(...ROLES), allowNull: false, defaultValue: "PARTICIPANT" },
  presbyteryId: { type: DataTypes.INTEGER, allowNull: true },
  parishId: { type: DataTypes.INTEGER, allowNull: true },
  judgingCategory: { type: DataTypes.STRING(60), allowNull: true },
  churchId: { type: DataTypes.INTEGER, allowNull: true },
  // Free-text church structure for participants registering from another presbytery.
  otherPresbyteryName: { type: DataTypes.STRING(120), allowNull: true },
  otherParishName: { type: DataTypes.STRING(120), allowNull: true },
  otherChurchName: { type: DataTypes.STRING(120), allowNull: true },
  dateOfBirth: { type: DataTypes.DATEONLY, allowNull: true },
  gender: { type: DataTypes.ENUM("MALE", "FEMALE"), allowNull: true },
  idNumber: { type: DataTypes.STRING(20), allowNull: true },
  occupation: { type: DataTypes.STRING(120), allowNull: true },
  institution: { type: DataTypes.STRING(120), allowNull: true },
  emergencyContactName: { type: DataTypes.STRING(120), allowNull: true },
  emergencyContactPhone: { type: DataTypes.STRING(20), allowNull: true },
  hasMedicalCondition: { type: DataTypes.BOOLEAN, defaultValue: false },
  medicalCondition: { type: DataTypes.STRING(500), allowNull: true },
  medication: { type: DataTypes.STRING(500), allowNull: true },
  allergies: { type: DataTypes.STRING(500), allowNull: true },
  medicalNotes: { type: DataTypes.STRING(1000), allowNull: true },
  dietaryRequirements: { type: DataTypes.STRING(60), allowNull: true },
  disability: { type: DataTypes.STRING(500), allowNull: true },
  avatarUrl: { type: DataTypes.STRING(500), allowNull: true },
  isActive: { type: DataTypes.BOOLEAN, defaultValue: true },
  // Developer/test accounts can remain paid and admitted without consuming parish admission slots.
  isSlotExempt: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  lastLoginAt: { type: DataTypes.DATE, allowNull: true },
}, {
  indexes: [{ fields: ["role"] }, { fields: ["presbyteryId"] }, { fields: ["role", "parishId"] }],
});

// Never serialize credential material into API responses. User instances are
// returned by several auth/admin endpoints, so redact secrets centrally.
User.prototype.toJSON = function toJSON() {
  const values = { ...this.get() };
  delete values.passwordHash;
  delete values.resetTokenHash;
  delete values.resetTokenExpiresAt;
  return values;
};

const GroupBankReference = sequelize.define("GroupBankReference", {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  code: { type: DataTypes.STRING(40), allowNull: false, unique: true },
  parish: { type: DataTypes.STRING(120), allowNull: false },
  totalSlots: { type: DataTypes.INTEGER, allowNull: false },
  usedSlots: { type: DataTypes.INTEGER, defaultValue: 0 },
  isActive: { type: DataTypes.BOOLEAN, defaultValue: true },
});

const Registration = sequelize.define("Registration", {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  ticketType: { type: DataTypes.ENUM("STANDARD", "GROUP"), defaultValue: "STANDARD" },
  amountDue: { type: DataTypes.INTEGER, defaultValue: 0 },
  status: {
    type: DataTypes.ENUM("PENDING_PAYMENT", "CONFIRMED", "CANCELLED", "REFUNDED"),
    defaultValue: "PENDING_PAYMENT",
  },
  groupCode: { type: DataTypes.STRING(40), allowNull: true },
  notes: { type: DataTypes.STRING(500), allowNull: true },
  // Payment is confirmed in person at the admission desk (no online
  // verification at registration). These record who took the money and when.
  paidAt: { type: DataTypes.DATE, allowNull: true },
  amountPaid: { type: DataTypes.INTEGER, allowNull: true },
  paidById: { type: DataTypes.UUID, allowNull: true },
}, {
  indexes: [{ fields: ["status"] }],
});

// ---- Admission desk: dormitories and reports (parish slots live on GroupBankReference) ----

const Dormitory = sequelize.define("Dormitory", {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING(80), allowNull: false, unique: true },
  gender: { type: DataTypes.ENUM("MALE", "FEMALE", "MIXED"), allowNull: false, defaultValue: "MIXED" },
  capacity: { type: DataTypes.INTEGER, allowNull: true }, // null = no limit
});

// A department report (PDF) sent to the super admin.
const Report = sequelize.define("Report", {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  title: { type: DataTypes.STRING(160), allowNull: false },
  department: { type: DataTypes.STRING(80), allowNull: false },
  summary: { type: DataTypes.TEXT, allowNull: true },
  fileName: { type: DataTypes.STRING(200), allowNull: false },
  fileSize: { type: DataTypes.INTEGER, allowNull: false },
  fileData: { type: DataTypes.BLOB("long"), allowNull: false },
  status: { type: DataTypes.ENUM("SUBMITTED", "REVIEWED"), allowNull: false, defaultValue: "SUBMITTED" },
  reviewNote: { type: DataTypes.TEXT, allowNull: true },
  reviewedAt: { type: DataTypes.DATE, allowNull: true },
}, {
  indexes: [{ fields: ["department"] }, { fields: ["status"] }],
});

const Payment = sequelize.define("Payment", {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  amount: { type: DataTypes.INTEGER, allowNull: false },
  phone: { type: DataTypes.STRING(20), allowNull: false },
  status: {
    type: DataTypes.ENUM("PENDING", "SUCCESS", "FAILED", "CANCELLED", "TIMEOUT"),
    defaultValue: "PENDING",
  },
  merchantRequestId: { type: DataTypes.STRING(80), allowNull: true, unique: true },
  checkoutRequestId: { type: DataTypes.STRING(80), allowNull: true, unique: true },
  mpesaReceiptNumber: { type: DataTypes.STRING(40), allowNull: true, unique: true },
  resultCode: { type: DataTypes.INTEGER, allowNull: true },
  resultDesc: { type: DataTypes.STRING(255), allowNull: true },
  rawCallback: { type: DataTypes.JSON, allowNull: true },
}, {
  indexes: [{ fields: ["status"] }],
});

const AdmissionCard = sequelize.define("AdmissionCard", {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  qrCode: { type: DataTypes.STRING(255), allowNull: false, unique: true },
  cardNumber: { type: DataTypes.STRING(20), allowNull: false, unique: true },
  issuedAt: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
  isRevoked: { type: DataTypes.BOOLEAN, defaultValue: false },
});

const Attendance = sequelize.define("Attendance", {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  type: { type: DataTypes.ENUM("CHECK_IN", "SESSION", "MEAL", "SPORTS"), defaultValue: "CHECK_IN" },
  label: { type: DataTypes.STRING(120), allowNull: true },
  scannedAt: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
}, {
  indexes: [{ fields: ["type"] }, { fields: ["scannedAt"] }, { fields: ["type", "userId"] }],
});

const Announcement = sequelize.define("Announcement", {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  title: { type: DataTypes.STRING(150), allowNull: false },
  body: { type: DataTypes.TEXT, allowNull: false },
  audience: { type: DataTypes.JSON, allowNull: false, defaultValue: ["PARTICIPANT"] },
  // Narrows delivery further within the role(s) above — recorded here too
  // (not just used transiently at send time) so the admin list can show
  // who an announcement actually went to.
  parishId: { type: DataTypes.INTEGER, allowNull: true },
  sportsOnly: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  isPinned: { type: DataTypes.BOOLEAN, defaultValue: false },
  isPublished: { type: DataTypes.BOOLEAN, defaultValue: true },
  publishAt: { type: DataTypes.DATE, allowNull: true },
}, {
  indexes: [{ fields: ["isPublished"] }],
});

const GalleryItem = sequelize.define("GalleryItem", {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  url: { type: DataTypes.STRING(500), allowNull: false },
  caption: { type: DataTypes.STRING(200), allowNull: true },
  albumName: { type: DataTypes.STRING(80), defaultValue: "General" },
  isApproved: { type: DataTypes.BOOLEAN, defaultValue: true },
  mediaType: { type: DataTypes.ENUM("photo", "video", "document"), defaultValue: "photo" },
  visibility: {
    type: DataTypes.ENUM("public", "participants", "committee", "private"),
    defaultValue: "public",
  },
  downloadable: { type: DataTypes.BOOLEAN, defaultValue: true },
  bytes: { type: DataTypes.BIGINT, allowNull: true },
  // Cloudinary identifiers, kept so the file can be deleted when the item is.
  publicId: { type: DataTypes.STRING(255), allowNull: true },
  resourceType: { type: DataTypes.STRING(20), allowNull: true },
  // SHA-256 of original image bytes, used to skip duplicate folder re-uploads.
  contentHash: { type: DataTypes.STRING(64), allowNull: true },
});

const SportsEvent = sequelize.define("SportsEvent", {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  name: { type: DataTypes.STRING(120), allowNull: false },
  category: { type: DataTypes.STRING(60), allowNull: false },
  gender: { type: DataTypes.ENUM("MALE", "FEMALE", "MIXED"), defaultValue: "MIXED" },
  startsAt: { type: DataTypes.DATE, allowNull: false },
  venue: { type: DataTypes.STRING(120), allowNull: false },
  status: { type: DataTypes.ENUM("SCHEDULED", "ONGOING", "COMPLETED", "CANCELLED"), defaultValue: "SCHEDULED" },
  scoreHome: { type: DataTypes.INTEGER, allowNull: true },
  scoreAway: { type: DataTypes.INTEGER, allowNull: true },
  teamHome: { type: DataTypes.STRING(80), allowNull: true },
  teamAway: { type: DataTypes.STRING(80), allowNull: true },
  round: { type: DataTypes.ENUM("GROUP", "QUARTER", "SEMI", "FINAL"), allowNull: true },
  group: { type: DataTypes.STRING(1), allowNull: true },
  bracketSlot: { type: DataTypes.STRING(10), allowNull: true },
}, {
  indexes: [{ fields: ["category"] }, { fields: ["startsAt"] }],
});

const SportsEntry = sequelize.define("SportsEntry", {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  teamName: { type: DataTypes.STRING(80), allowNull: true },
}, {
  indexes: [{ unique: true, fields: ["sportsEventId", "userId"] }],
});

// A judge's scorecard for one dance performance (a SportsEvent with
// category="Dance"). Criteria weights are read live from
// danceScoringForm (Sports > Dance Scoring) when computing totals, rather
// than baked in here, so changing the weights in the admin UI re-scores
// every existing card automatically.
const DanceScore = sequelize.define("DanceScore", {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  judgeName: { type: DataTypes.STRING(120), allowNull: false },
  themeScore: { type: DataTypes.DECIMAL(5, 2), allowNull: false },
  creativityScore: { type: DataTypes.DECIMAL(5, 2), allowNull: false },
  syncScore: { type: DataTypes.DECIMAL(5, 2), allowNull: false },
  presenceScore: { type: DataTypes.DECIMAL(5, 2), allowNull: false },
  costumeScore: { type: DataTypes.DECIMAL(5, 2), allowNull: false },
  comments: { type: DataTypes.TEXT, allowNull: true },
}, {
  indexes: [{ unique: true, fields: ["sportsEventId", "judgeName"] }],
});

// One row per judge per performance (Dance, Folk Song). Marks live in a JSON
// object keyed by criterion (see services/judgingService.js) so each
// competition can have its own criteria without a schema change.
const JudgeScore = sequelize.define("JudgeScore", {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  scores: { type: DataTypes.JSONB, allowNull: false },
  total: { type: DataTypes.DECIMAL(6, 2), allowNull: false }, // out of 100
  comments: { type: DataTypes.TEXT, allowNull: true },
}, {
  indexes: [{ unique: true, fields: ["sportsEventId", "judgeId"] }],
});

const SportsTeam = sequelize.define("SportsTeam", {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  name: { type: DataTypes.STRING(120), allowNull: false },
  category: { type: DataTypes.STRING(60), allowNull: false },
  gender: { type: DataTypes.ENUM("MALE", "FEMALE", "MIXED"), defaultValue: "MIXED" },
  coachName: { type: DataTypes.STRING(120), allowNull: true },
  chairpersonName: { type: DataTypes.STRING(120), allowNull: true },
  chairpersonPhone: { type: DataTypes.STRING(20), allowNull: true },
}, {
  indexes: [{ fields: ["category"] }, { unique: true, fields: ["parishId", "category"] }],
});

const SportsTeamMember = sequelize.define("SportsTeamMember", {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  position: { type: DataTypes.STRING(60), allowNull: true },
  jerseyNumber: { type: DataTypes.INTEGER, allowNull: true },
  isCaptain: { type: DataTypes.BOOLEAN, defaultValue: false },
  isEligible: { type: DataTypes.BOOLEAN, defaultValue: true },
}, {
  indexes: [{ unique: true, fields: ["sportsTeamId", "userId"] }],
});

const Certificate = sequelize.define("Certificate", {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  serial: { type: DataTypes.INTEGER, autoIncrement: true, unique: true },
  type: { type: DataTypes.ENUM("PARTICIPATION", "SPORTS_WINNER"), allowNull: false },
  category: { type: DataTypes.STRING(60), allowNull: true },
}, {
  indexes: [{ unique: true, fields: ["userId", "type", "category"] }],
});

const AuditLog = sequelize.define("AuditLog", {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  action: { type: DataTypes.STRING(80), allowNull: false },
  entityType: { type: DataTypes.STRING(60), allowNull: false },
  entityId: { type: DataTypes.STRING(80), allowNull: true },
  metadata: { type: DataTypes.JSON, allowNull: true },
}, {
  indexes: [{ fields: ["entityType", "entityId"] }],
});

const FinanceEntry = sequelize.define("FinanceEntry", {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  entryType: { type: DataTypes.ENUM("INCOME", "EXPENDITURE"), allowNull: false },
  amount: { type: DataTypes.INTEGER, allowNull: false, validate: { min: 1 } },
  description: { type: DataTypes.STRING(240), allowNull: false },
  category: { type: DataTypes.STRING(80), allowNull: true },
  entryDate: { type: DataTypes.DATEONLY, allowNull: false },
  recordedById: { type: DataTypes.UUID, allowNull: true },
}, { indexes: [{ fields: ["entryType", "entryDate"] }] });

const SystemSetting = sequelize.define("SystemSetting", {
  key: { type: DataTypes.STRING(80), primaryKey: true },
  value: { type: DataTypes.JSON, allowNull: false },
}, { timestamps: true });

// A private, low-noise inbox for direct admin<->participant messages
// (covers the "messages" table from the project brief).
const Message = sequelize.define("Message", {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  subject: { type: DataTypes.STRING(150), allowNull: false },
  body: { type: DataTypes.TEXT, allowNull: false },
  isRead: { type: DataTypes.BOOLEAN, defaultValue: false },
});

// ---- Associations ----

Presbytery.hasMany(Parish, { foreignKey: "presbyteryId" });
Parish.belongsTo(Presbytery, { foreignKey: "presbyteryId" });

Parish.hasMany(Church, { foreignKey: "parishId" });
Parish.hasMany(ParishCompetitionResult, { foreignKey: "parishId", as: "competitionResults", onDelete: "CASCADE" });
ParishCompetitionResult.belongsTo(Parish, { foreignKey: "parishId", as: "parish" });
Church.belongsTo(Parish, { foreignKey: "parishId" });

User.belongsTo(Presbytery, { foreignKey: "presbyteryId" });
User.belongsTo(Parish, { foreignKey: "parishId" });
User.belongsTo(Church, { foreignKey: "churchId" });

User.hasOne(Registration, { foreignKey: "userId", as: "registration", onDelete: "CASCADE" });
Registration.belongsTo(User, { foreignKey: "userId", as: "user" });

GroupBankReference.hasMany(Registration, { foreignKey: "bankReferenceId", as: "registrations" });
Registration.belongsTo(GroupBankReference, { foreignKey: "bankReferenceId", as: "bankReference" });

Registration.hasMany(Payment, { foreignKey: "registrationId", as: "payments", onDelete: "CASCADE" });
Payment.belongsTo(Registration, { foreignKey: "registrationId", as: "registration" });

User.hasOne(AdmissionCard, { foreignKey: "userId", as: "admissionCard", onDelete: "CASCADE" });
AdmissionCard.belongsTo(User, { foreignKey: "userId", as: "user" });

User.hasMany(Attendance, { foreignKey: "userId", as: "attendances", onDelete: "CASCADE" });
Attendance.belongsTo(User, { foreignKey: "userId", as: "user" });
AdmissionCard.hasMany(Attendance, { foreignKey: "admissionCardId", as: "attendances", onDelete: "CASCADE" });
Attendance.belongsTo(AdmissionCard, { foreignKey: "admissionCardId", as: "admissionCard" });
User.hasMany(Attendance, { foreignKey: "scannedById", as: "ScannedAttendances" });
Attendance.belongsTo(User, { foreignKey: "scannedById", as: "ScannedBy" });

User.hasMany(Announcement, { foreignKey: "authorId" });
Announcement.belongsTo(User, { foreignKey: "authorId", as: "author" });

User.hasMany(GalleryItem, { foreignKey: "uploadedById" });
GalleryItem.belongsTo(User, { foreignKey: "uploadedById", as: "uploadedBy" });

SportsEvent.hasMany(SportsEntry, { foreignKey: "sportsEventId", onDelete: "CASCADE" });
SportsEntry.belongsTo(SportsEvent, { foreignKey: "sportsEventId" });

SportsEvent.hasMany(DanceScore, { foreignKey: "sportsEventId", as: "danceScores", onDelete: "CASCADE" });
DanceScore.belongsTo(SportsEvent, { foreignKey: "sportsEventId" });
SportsEvent.hasMany(JudgeScore, { foreignKey: "sportsEventId", as: "judgeScores", onDelete: "CASCADE" });
JudgeScore.belongsTo(SportsEvent, { foreignKey: "sportsEventId" });
User.hasMany(JudgeScore, { foreignKey: "judgeId", as: "judgeScores", onDelete: "CASCADE" });
JudgeScore.belongsTo(User, { foreignKey: "judgeId", as: "judge" });
User.hasMany(SportsEntry, { foreignKey: "userId", onDelete: "CASCADE" });
SportsEntry.belongsTo(User, { foreignKey: "userId" });

Parish.hasMany(SportsTeam, { foreignKey: "parishId" });
SportsTeam.belongsTo(Parish, { foreignKey: "parishId" });
SportsTeam.hasMany(SportsTeamMember, { foreignKey: "sportsTeamId", as: "members", onDelete: "CASCADE" });
SportsTeamMember.belongsTo(SportsTeam, { foreignKey: "sportsTeamId" });
User.hasMany(SportsTeamMember, { foreignKey: "userId", onDelete: "CASCADE" });
SportsTeamMember.belongsTo(User, { foreignKey: "userId", as: "user" });

User.hasMany(Certificate, { foreignKey: "userId", onDelete: "CASCADE" });
Certificate.belongsTo(User, { foreignKey: "userId" });

Dormitory.hasMany(Registration, { foreignKey: "dormitoryId", as: "occupants" });
Registration.belongsTo(Dormitory, { foreignKey: "dormitoryId", as: "dormitory" });


User.hasMany(Report, { foreignKey: "submittedById", as: "reports" });
Report.belongsTo(User, { foreignKey: "submittedById", as: "submittedBy" });
Report.belongsTo(User, { foreignKey: "reviewedById", as: "reviewedBy" });

User.hasMany(AuditLog, { foreignKey: "actorId" });
AuditLog.belongsTo(User, { foreignKey: "actorId", as: "actor" });

User.hasMany(Message, { foreignKey: "recipientId", as: "InboxMessages" });
Message.belongsTo(User, { foreignKey: "recipientId", as: "recipient" });
User.hasMany(Message, { foreignKey: "senderId", as: "SentMessages" });
Message.belongsTo(User, { foreignKey: "senderId", as: "sender" });

module.exports = {
  sequelize,
  ROLES,
  ADMIN_ROLES,
  Presbytery,
  Parish,
  ParishCompetitionResult,
  Church,
  User,
  GroupBankReference,
  Registration,
  Dormitory,
  Report,
  Payment,
  AdmissionCard,
  Attendance,
  Announcement,
  GalleryItem,
  SportsEvent,
  SportsEntry,
  SportsTeam,
  SportsTeamMember,
  DanceScore,
  JudgeScore,
  Certificate,
  AuditLog,
  SystemSetting,
  FinanceEntry,
  Message,
};
