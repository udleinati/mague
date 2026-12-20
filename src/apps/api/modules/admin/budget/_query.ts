// Where dos orçamentos, puro (ADR 0003). `scope: "public"` (portal) só vê os aprovados:
// rascunhos e não aprovados são trabalho interno da administração.

import { and, eq, type SQL } from "drizzle-orm";
import { schema } from "$api/libs/postgres/schemas/mod.ts";
import { byIdInCondo } from "$api/libs/shared/by_id_in_condo.ts";
import { listWhere } from "$api/libs/shared/list_query.ts";

export type BudgetScope = "all" | "public";

const approvedIfPublic = (scope: BudgetScope) =>
  scope === "public" ? eq(schema.budget.status, "approved") : undefined;

export const budgetListWhere = (condominiumId: string, scope: BudgetScope): SQL =>
  listWhere(schema.budget, condominiumId, approvedIfPublic(scope));

export const budgetDetailWhere = (
  budgetId: string,
  condominiumId: string,
  scope: BudgetScope,
): SQL => and(byIdInCondo(schema.budget, budgetId, condominiumId), approvedIfPublic(scope))!;

export const budgetQuotaMapWhere = (
  budgetId: string,
  condominiumId: string,
  scope: BudgetScope,
): SQL =>
  and(
    eq(schema.budgetQuotaMap.budgetId, budgetId),
    eq(schema.budgetQuotaMap.condominiumId, condominiumId),
    scope === "public" ? eq(schema.budgetQuotaMap.budgetStatus, "approved") : undefined,
  )!;
