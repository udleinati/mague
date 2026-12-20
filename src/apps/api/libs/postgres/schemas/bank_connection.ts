// Schema Drizzle para `finance.bank_connection` (ligação ao banco via Enable Banking). Ver ADR 0043.

import { pgSchema, text, timestamp } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { actorColumn } from "./_audit.ts";

const schema = pgSchema("finance");

export const bankConnection = schema.table("bank_connection", {
  id: text("id").default(sql`public.nanoid(10)`).primaryKey(),
  condominiumId: text("condominium_id").notNull(),
  bankAccountId: text("bank_account_id").notNull(),
  sessionId: text("session_id").notNull(),
  accountUid: text("account_uid").notNull(),
  validUntil: timestamp("valid_until", { withTimezone: true }).notNull(),
  createdBy: actorColumn("created_by").notNull().default(sql`'{}'::jsonb`),
  updatedBy: actorColumn("updated_by").notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});
