import type { Context } from "hono";
import { STATUS_CODE } from "@std/http";
import { Postgres } from "$api/libs/postgres/postgres.ts";
import { requireCondominiumId } from "$api/libs/shared/require_condominium.ts";
import { requireParam } from "$api/libs/shared/require_param.ts";
import { AppError } from "$api/libs/error/app_error.ts";
import { BUDGET_PROJECTION, formatBudgetForResponse } from "./_projection.ts";
import { budgetDetailWhere, type BudgetScope } from "./_query.ts";

// `scope` é injetado pelo caller, nunca da query string (ADR 0003).
export const getBudget = async (
  ctx: Context,
  postgres: Postgres,
  opts: { scope?: BudgetScope } = {},
) => {
  const condominiumId = requireCondominiumId(ctx);

  const budgetId = requireParam(ctx, "budgetId");

  const result = await postgres.query((db) =>
    db.query.budget.findFirst({
      where: budgetDetailWhere(budgetId, condominiumId, opts.scope ?? "all"),
      ...BUDGET_PROJECTION,
    })
  );

  if (!result) {
    throw new AppError({
      message: "Orçamento não encontrado",
      statusCode: STATUS_CODE.NotFound,
      code: "NOT_FOUND",
    });
  }

  return ctx.json({ data: formatBudgetForResponse(result) });
};
