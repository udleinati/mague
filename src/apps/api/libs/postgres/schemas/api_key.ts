// Schema Drizzle para `core.api_key` (key de um administrador para uma IA). Ver ADR 0042.

import { pgSchema, text, timestamp, varchar } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { actorColumn } from "./_audit.ts";

const schema = pgSchema("core");

export const API_KEY_ACCESSES = ["read", "write"] as const;
export type ApiKeyAccess = (typeof API_KEY_ACCESSES)[number];

export const apiKey = schema.table("api_key", {
  id: text("id").default(sql`public.nanoid(10)`).primaryKey(),
  condominiumId: text("condominium_id").notNull(),
  userId: text("user_id").notNull(),
  name: varchar("name", { length: 60 }).notNull(),
  keyHash: text("key_hash").notNull(),
  last4: varchar("last4", { length: 4 }).notNull(),
  access: varchar("access", { length: 10 }).default("read").notNull().$type<ApiKeyAccess>(),
  passwordChangedAt: timestamp("password_changed_at", { withTimezone: true }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdBy: actorColumn("created_by").notNull().default(sql`'{}'::jsonb`),
  updatedBy: actorColumn("updated_by").notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type ApiKeySelect = typeof apiKey.$inferSelect;
