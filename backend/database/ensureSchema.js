// Y-Summit Season 4 2026 — schema upgrade run at server start.
//
// Creates the admission-desk / report tables and adds the new
// Registration columns if they are missing, and removes the old UNIQUE rule on
// Users.email. It never deletes data, so
// it is safe on every boot and on a production database that already has
// data. This means a deploy no longer needs a manual `npm run db:sync`.
const { sequelize, Dormitory, GroupBankReference, Report, Registration, User, GalleryItem, FinanceEntry } = require("../models");

async function addColumnIfMissing(model, column, definition) {
  const qi = sequelize.getQueryInterface();
  const table = await qi.describeTable(model.getTableName());
  if (!table[column]) {
    await qi.addColumn(model.getTableName(), column, definition);
    console.log(`[schema] added ${model.name}.${column}`);
  }
}


// Email used to be UNIQUE. It no longer is (several youths may be registered
// under one parent's or chairperson's email — the phone number is the unique
// identity), so drop any uniqueness that is still enforced on Users.email.
// Sequelize can leave several differently-named copies behind, so find every
// single-column unique constraint / index on "email" rather than guessing names.
async function dropEmailUniqueness() {
  if (sequelize.getDialect() !== "postgres") return;
  const table = User.getTableName();
  const tableName = typeof table === "string" ? table : table.tableName;

  const [constraints] = await sequelize.query(
    `SELECT c.conname AS name
       FROM pg_constraint c
       JOIN pg_class t ON t.oid = c.conrelid
       JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY (c.conkey)
      WHERE t.relname = :table AND c.contype = 'u'
        AND array_length(c.conkey, 1) = 1 AND a.attname = 'email'`,
    { replacements: { table: tableName } }
  );
  for (const { name } of constraints) {
    await sequelize.query(`ALTER TABLE "${tableName}" DROP CONSTRAINT IF EXISTS "${name}"`);
    console.log(`[schema] dropped unique constraint ${name} on ${tableName}.email`);
  }

  const [indexes] = await sequelize.query(
    `SELECT i.relname AS name
       FROM pg_index x
       JOIN pg_class i ON i.oid = x.indexrelid
       JOIN pg_class t ON t.oid = x.indrelid
       JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY (x.indkey)
      WHERE t.relname = :table AND x.indisunique AND NOT x.indisprimary
        AND x.indnatts = 1 AND a.attname = 'email'`,
    { replacements: { table: tableName } }
  );
  for (const { name } of indexes) {
    await sequelize.query(`DROP INDEX IF EXISTS "${name}"`);
    console.log(`[schema] dropped unique index ${name} on ${tableName}.email`);
  }

  // Plain (non-unique) index so logging in by email stays fast.
  await sequelize.query(`CREATE INDEX IF NOT EXISTS "users_email_lookup" ON "${tableName}" ("email")`);
}

async function ensureSchema() {
  const { DataTypes } = require("sequelize");
  // Create every table that does not exist yet (judge marks, teams, certificates...).
  // Older databases were set up by hand with `db:sync` before some tables
  // existed, and a missing table makes that whole page fail. This only ever
  // CREATES missing tables; it never alters or drops existing ones. It has its
  // own try/catch so a problem here cannot stop the steps below.
  try {
    await sequelize.sync();
    console.log("[schema] all tables present.");
  } catch (err) {
    console.error("[schema] could not create missing tables:", err.message);
  }

  try {
    // Create-if-missing only; never alters existing tables.
    await Dormitory.sync();
    await GroupBankReference.sync();
    await Report.sync();
    await FinanceEntry.sync();

    await addColumnIfMissing(Registration, "paidAt", { type: DataTypes.DATE, allowNull: true });
    await addColumnIfMissing(Registration, "amountPaid", { type: DataTypes.INTEGER, allowNull: true });
    await addColumnIfMissing(Registration, "paidById", { type: DataTypes.UUID, allowNull: true });
    await addColumnIfMissing(Registration, "bankReferenceId", {
      type: DataTypes.UUID,
      allowNull: true,
      references: { model: GroupBankReference.getTableName(), key: "id" },
      onDelete: "SET NULL",
    });
    await addColumnIfMissing(Registration, "dormitoryId", {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: Dormitory.getTableName(), key: "id" },
      onDelete: "SET NULL",
    });
    await addColumnIfMissing(User, "username", { type: DataTypes.STRING(24), allowNull: true });
    await addColumnIfMissing(User, "judgingCategory", { type: DataTypes.STRING(60), allowNull: true });
    await addColumnIfMissing(User, "otherPresbyteryName", { type: DataTypes.STRING(120), allowNull: true });
    await addColumnIfMissing(User, "otherParishName", { type: DataTypes.STRING(120), allowNull: true });
    await addColumnIfMissing(User, "otherChurchName", { type: DataTypes.STRING(120), allowNull: true });
    await addColumnIfMissing(User, "whatsappStatus", { type: DataTypes.STRING(20), allowNull: false, defaultValue: "UNKNOWN" });
    await addColumnIfMissing(User, "whatsappChannelJoined", { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false });
    await addColumnIfMissing(User, "whatsappJoinedAt", { type: DataTypes.DATE, allowNull: true });
    await addColumnIfMissing(GalleryItem, "publicId", { type: DataTypes.STRING(255), allowNull: true });
    await addColumnIfMissing(GalleryItem, "resourceType", { type: DataTypes.STRING(20), allowNull: true });
    await addColumnIfMissing(GalleryItem, "contentHash", { type: DataTypes.STRING(64), allowNull: true });
    const galleryTable = GalleryItem.getTableName();
    const galleryTableName = typeof galleryTable === "string" ? galleryTable : galleryTable.tableName;
    await sequelize.query(`CREATE INDEX IF NOT EXISTS "gallery_content_hash_lookup" ON "${galleryTableName}" ("contentHash") WHERE "contentHash" IS NOT NULL`);
    // Cover parish dashboard aggregates and dropdown filtering without
    // changing participant records or rebuilding existing tables.
    const userTable = User.getTableName();
    const userTableName = typeof userTable === "string" ? userTable : userTable.tableName;
    const Attendance = require("../models").Attendance;
    const Parish = require("../models").Parish;
    const attendanceTable = Attendance.getTableName();
    const attendanceTableName = typeof attendanceTable === "string" ? attendanceTable : attendanceTable.tableName;
    const parishTable = Parish.getTableName();
    const parishTableName = typeof parishTable === "string" ? parishTable : parishTable.tableName;
    await sequelize.query('CREATE INDEX IF NOT EXISTS "users_role_parish_lookup" ON "' + userTableName + '" ("role", "parishId")');
    await sequelize.query('CREATE INDEX IF NOT EXISTS "attendance_type_user_lookup" ON "' + attendanceTableName + '" ("type", "userId")');
    await sequelize.query('CREATE INDEX IF NOT EXISTS "parishes_presbytery_name_lookup" ON "' + parishTableName + '" ("presbyteryId", "name")');
    await sequelize.query('CREATE UNIQUE INDEX IF NOT EXISTS "users_username_unique" ON "' + userTableName + '" ("username") WHERE "username" IS NOT NULL');
    // Participants may register without an email; phone remains their unique contact/login identity.
    // Older production databases may still have email marked NOT NULL. Relax that
    // column explicitly because sequelize.sync() does not alter existing tables.
    if (sequelize.getDialect() === "postgres") {
      const userTable = User.getTableName();
      const userTableName = typeof userTable === "string" ? userTable : userTable.tableName;
      await sequelize.query(`ALTER TABLE "${userTableName}" ALTER COLUMN "email" DROP NOT NULL`);
    }
    await dropEmailUniqueness();
    console.log("✅ Schema is up to date.");
  } catch (err) {
    // Never stop the API from booting over a migration problem — log it
    // loudly instead so it shows up in the Render logs.
    console.error("❌ Schema upgrade failed:", err.message);
  }
}

module.exports = { ensureSchema };
