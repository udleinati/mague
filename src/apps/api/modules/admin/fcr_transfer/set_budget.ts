// PATCH /v1/admin/condominiums/:cid/fcr-transfers/:transferId/budget
//
// Diz que orçamento esta saída do FCR reforça (ou retira a ligação). É etiqueta
// de leitura: valor, data e ledger da transferência continuam imutáveis.

import type { Context } from "hono";
import { STATUS_CODE } from "@std/http";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { Postgres } from "$api/libs/postgres/postgres.ts";
import { schema } from "$api/libs/postgres/schemas/mod.ts";
import { dtoValidator } from "$api/libs/shared/dto_validator.ts";
import { requireParam } from "$api/libs/shared/require_param.ts";
import { requireCondominiumId } from "$api/libs/shared/require_condominium.ts";
import { findEntityOrFail } from "$api/libs/shared/find_entity.ts";
import { byIdInCondo } from "$api/libs/shared/by_id_in_condo.ts";
import { AppError } from "$api/libs/error/app_error.ts";
import { requireActor } from "$api/middleware/api_auth.ts";
import { formatFcrTransferForResponse } from "./_projection.ts";

const setBudgetSchema = z.object({
  budgetId: z.string().min(1).nullable(),
});

export const setFcrTransferBudget = async (ctx: Context, postgres: Postgres) => {
  const condominiumId = requireCondominiumId(ctx);
  const transferId = requireParam(ctx, "transferId");
  const body = await dtoValidator(setBudgetSchema, await ctx.req.json());

  const transferWhere = and(
    eq(schema.fcrTransfer.id, transferId),
    eq(schema.fcrTransfer.condominiumId, condominiumId),
  );
  const [existing] = await postgres.query((db) =>
    db.select().from(schema.fcrTransfer).where(transferWhere)
  );
  const current = findEntityOrFail(existing, "Transferência");

  if (body.budgetId) {
    if (current.direction !== "to_ordinary") {
      throw new AppError({
        message: "Só uma saída do FCR para a bolsa ordinária reforça um orçamento.",
        statusCode: STATUS_CODE.UnprocessableEntity,
        code: "FCR_TRANSFER_BUDGET_DIRECTION",
      });
    }
    // Tenant gate da FK, como em charge/set_budget.ts.
    const [budget] = await postgres.query((db) =>
      db.select({ id: schema.budget.id }).from(schema.budget)
        .where(byIdInCondo(schema.budget, body.budgetId!, condominiumId))
    );
    findEntityOrFail(budget, "Orçamento");
  }

  const actor = requireActor(ctx);
  const [updated] = await postgres.query((db) =>
    db.update(schema.fcrTransfer)
      .set({ budgetId: body.budgetId, updatedBy: actor })
      .where(transferWhere)
      .returning()
  );

  return ctx.json({ data: formatFcrTransferForResponse(updated) });
};
