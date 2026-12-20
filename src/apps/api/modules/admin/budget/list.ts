import type { Context } from "hono";
import { Postgres } from "$api/libs/postgres/postgres.ts";
import { requireCondominiumId } from "$api/libs/shared/require_condominium.ts";
import { BUDGET_PROJECTION, formatBudgetForResponse } from "./_projection.ts";
import { budgetListWhere, type BudgetScope } from "./_query.ts";
import { schema } from "$api/libs/postgres/schemas/mod.ts";
import { desc } from "drizzle-orm";

// `scope` é injetado pelo caller, nunca da query string (ADR 0003).
export const listBudgets = async (
  ctx: Context,
  postgres: Postgres,
  opts: { scope?: BudgetScope } = {},
) => {
  const condominiumId = requireCondominiumId(ctx);

  const rows = await postgres.query((db) =>
    db.query.budget.findMany({
      where: budgetListWhere(condominiumId, opts.scope ?? "all"),
      ...BUDGET_PROJECTION,
      orderBy: [desc(schema.budget.year)],
    })
  );

  const data = rows.map(formatBudgetForResponse);

  return ctx.json({ data });
};
