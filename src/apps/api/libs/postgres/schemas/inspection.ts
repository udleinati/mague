import { boolean, date, integer, pgSchema, text, timestamp, varchar } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { actorColumn } from "./_audit.ts";

const schema = pgSchema("core");

/** O que se inspeciona ("Extintores"). As inspeções feitas vivem em `inspection`. */
export const inspectionItem = schema.table("inspection_item", {
  id: text("id").default(sql`public.nanoid(10)`).primaryKey(),
  condominiumId: text("condominium_id").notNull(),

  // Identificador humano per-condomínio (ADR 0023/0044). Atribuído pelo trigger
  // BEFORE INSERT do component 019. Formato: `I` + 3 dígitos base-36.
  code: varchar("code", { length: 10 }),

  name: text("name").notNull(),

  /** Periodicidade por omissão, pré-preenchida em cada inspeção nova. */
  validityMonths: integer("validity_months").notNull(),
  notifyDaysBefore: integer("notify_days_before").default(30).notNull(),
  notes: text("notes"),

  /** false = não conta para alertas nem aparece no portal. Independente de deletedAt. */
  isActive: boolean("is_active").default(true).notNull(),

  createdBy: actorColumn("created_by").notNull(),
  updatedBy: actorColumn("updated_by"),
  deletedBy: actorColumn("deleted_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
});

export const inspection = schema.table("inspection", {
  id: text("id").default(sql`public.nanoid(10)`).primaryKey(),
  condominiumId: text("condominium_id").notNull(),
  inspectionItemId: text("inspection_item_id").notNull(),
  doneDate: date("done_date").notNull(),
  validityMonths: integer("validity_months").notNull(),
  /** done_date + validity_months, calculada pela BD. */
  validUntil: date("valid_until").generatedAlwaysAs(
    sql`((done_date + make_interval(months => validity_months))::date)`,
  ),

  notes: text("notes"),

  /** Empresa que fez a inspeção (FK opcional, ON DELETE SET NULL). */
  supplierId: text("supplier_id"),

  createdBy: actorColumn("created_by").notNull(),
  updatedBy: actorColumn("updated_by"),
  deletedBy: actorColumn("deleted_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
});

export type InspectionItemSelect = typeof inspectionItem.$inferSelect;
export type InspectionItemInsert = typeof inspectionItem.$inferInsert;
export type InspectionItemUpdate = Partial<InspectionItemInsert>;

export type InspectionSelect = typeof inspection.$inferSelect;
export type InspectionInsert = typeof inspection.$inferInsert;
export type InspectionUpdate = Partial<InspectionInsert>;
