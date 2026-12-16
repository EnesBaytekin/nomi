import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

/** All timestamps are UTC milliseconds (integer). Money is integer kuruş. */

export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    // The generated migration adds COLLATE NOCASE to this column by hand (drizzle cannot express it),
    // so both the UNIQUE index and `WHERE username = ?` are case-insensitive.
    username: text("username").notNull(),
    passwordHash: text("password_hash").notNull(),
    timezone: text("timezone").notNull().default("Europe/Istanbul"),
    currency: text("currency").notNull().default("TRY"),
    createdAt: integer("created_at").notNull(),
    disabledAt: integer("disabled_at"),
  },
  (t) => [uniqueIndex("users_username_unique").on(t.username)],
);

export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    gen: integer("gen").notNull(),
    genConfirmedAt: integer("gen_confirmed_at"),
    expiresAt: integer("expires_at").notNull(),
    revokedAt: integer("revoked_at"),
    createdAt: integer("created_at").notNull(),
    lastSeenAt: integer("last_seen_at").notNull(),
    userAgent: text("user_agent"),
  },
  (t) => [index("sessions_user_id_idx").on(t.userId)],
);

export const categories = sqliteTable(
  "categories",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    id: text("id").notNull(),
    name: text("name").notNull(),
    color: text("color").notNull(),
    sortOrder: integer("sort_order").notNull(),
    kind: text("kind", { enum: ["spending", "investment", "income"] }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.id] }),
    uniqueIndex("categories_user_name_unique").on(t.userId, t.name),
    check("categories_kind_check", sql`${t.kind} IN ('spending','investment','income')`),
  ],
);

export const expenseTypes = sqliteTable(
  "expense_types",
  {
    userId: text("user_id").notNull(),
    id: text("id").notNull(),
    categoryId: text("category_id").notNull(),
    name: text("name").notNull(),
    icon: text("icon").notNull(),
    sortOrder: integer("sort_order").notNull(),
    archivedAt: integer("archived_at"),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.id] }),
    uniqueIndex("expense_types_user_name_unique").on(t.userId, t.name),
    foreignKey({
      columns: [t.userId, t.categoryId],
      foreignColumns: [categories.userId, categories.id],
      name: "expense_types_category_fk",
    }).onDelete("restrict"),
  ],
);

export const expenses = sqliteTable(
  "expenses",
  {
    userId: text("user_id").notNull(),
    id: text("id").notNull(),
    typeId: text("type_id").notNull(),
    amountMinor: integer("amount_minor").notNull(),
    direction: text("direction", { enum: ["expense", "income"] }).notNull().default("expense"),
    occurredAt: integer("occurred_at").notNull(),
    localDate: text("local_date").notNull(),
    note: text("note"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.id] }),
    check("expenses_amount_positive", sql`${t.amountMinor} > 0`),
    check("expenses_direction_check", sql`${t.direction} IN ('expense','income')`),
    foreignKey({
      columns: [t.userId, t.typeId],
      foreignColumns: [expenseTypes.userId, expenseTypes.id],
      name: "expenses_type_fk",
    }).onDelete("restrict"),
    index("expenses_user_local_date_idx").on(t.userId, t.localDate),
    index("expenses_user_type_local_date_idx").on(t.userId, t.typeId, t.localDate),
    index("expenses_user_occurred_idx").on(t.userId, sql`${t.occurredAt} DESC`, t.id),
  ],
);

export const monthlyIncomes = sqliteTable(
  "monthly_incomes",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    month: text("month").notNull(),
    amountMinor: integer("amount_minor").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.month] }),
    check("monthly_incomes_amount_nonneg", sql`${t.amountMinor} >= 0`),
  ],
);

export const schema = { users, sessions, categories, expenseTypes, expenses, monthlyIncomes };
