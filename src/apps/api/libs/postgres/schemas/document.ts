import { boolean, date, pgSchema, text, timestamp } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { actorColumn } from "./_audit.ts";

const schema = pgSchema("core");

// ═══ document_folder ════════════════════════════════════════════════════════
// Pasta de documentos ("Atas", "Plantas"). A visibilidade no portal é da pasta.
export const documentFolder = schema.table("document_folder", {
  id: text("id").default(sql`public.nanoid(10)`).primaryKey(),
  condominiumId: text("condominium_id").notNull(),

  name: text("name").notNull(),
  note: text("note"),

  // true = a pasta e os seus documentos aparecem no portal do condómino.
  isPublic: boolean("is_public").default(false).notNull(),

  createdBy: actorColumn("created_by").notNull(),
  updatedBy: actorColumn("updated_by"),
  deletedBy: actorColumn("deleted_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
});

export type DocumentFolderSelect = typeof documentFolder.$inferSelect;

// ═══ document ═══════════════════════════════════════════════════════════════
// Um ficheiro numa pasta. O ficheiro em si é o único core.attachment (entity_type='document').
export const document = schema.table("document", {
  id: text("id").default(sql`public.nanoid(10)`).primaryKey(),
  condominiumId: text("condominium_id").notNull(),
  folderId: text("folder_id").notNull(),

  name: text("name").notNull(),
  note: text("note"),
  // Opcional: plantas e regulamentos não têm data.
  documentDate: date("document_date"),

  createdBy: actorColumn("created_by").notNull(),
  updatedBy: actorColumn("updated_by"),
  deletedBy: actorColumn("deleted_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
});

export type DocumentSelect = typeof document.$inferSelect;
export type DocumentInsert = typeof document.$inferInsert;
