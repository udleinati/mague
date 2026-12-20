// PATCH /v1/admin/condominiums/:cid/charges/:chargeId/classification
//
// Muda a rubrica e o fornecedor de uma despesa, mesmo já paga: não mexe em valor
// nem estado. O lançamento da troca de rubrica vem do trigger
// trg_charge_account_change_ledger. Ver docs/flows/02-fluxo-despesas.md.

import type { Context } from "hono";
import { and, eq, inArray } from "drizzle-orm";
import { STATUS_CODE } from "@std/http";
import { z } from "zod";
import { Postgres } from "$api/libs/postgres/postgres.ts";
import { schema } from "$api/libs/postgres/schemas/mod.ts";
import { dtoValidator } from "$api/libs/shared/dto_validator.ts";
import { requireParam } from "$api/libs/shared/require_param.ts";
import { requireCondominiumId } from "$api/libs/shared/require_condominium.ts";
import { findEntityOrFail } from "$api/libs/shared/find_entity.ts";
import { assertOwnership } from "$api/libs/shared/assert_ownership.ts";
import { AppError } from "$api/libs/error/app_error.ts";
import { requireActor } from "$api/middleware/api_auth.ts";
import { formatChargeForResponse } from "./_projection.ts";
import { inferChargeType } from "./defaults.ts";

const setClassificationSchema = z.object({
  accountId: z.string().min(1).nullable(),
  supplierId: z.string().min(1).nullable(),
});

export const setChargeClassification = async (ctx: Context, postgres: Postgres) => {
  const condominiumId = requireCondominiumId(ctx);
  const chargeId = requireParam(ctx, "chargeId");
  const { accountId, supplierId } = await dtoValidator(
    setClassificationSchema,
    await ctx.req.json(),
  );
  await assertOwnership(postgres, { accountId, supplierId }, condominiumId, {
    account: "accountId",
    supplier: "supplierId",
  });
  const actor = requireActor(ctx);

  const updated = await postgres.transaction(async (tx) => {
    const [row] = await tx.select().from(schema.charge)
      .where(and(eq(schema.charge.id, chargeId), eq(schema.charge.condominiumId, condominiumId)))
      .for("update");
    const current = findEntityOrFail(row, "Despesa");

    if (current.kind !== "payable" || current.nature !== "debit") {
      throw new AppError({
        message: "Só se classificam faturas a pagar. Refaturações e devoluções seguem a despesa.",
        statusCode: STATUS_CODE.UnprocessableEntity,
        code: "CHARGE_CLASSIFICATION_KIND",
      });
    }
    if (current.status === "cancelled") {
      throw new AppError({
        message: "Uma despesa cancelada não muda de rubrica nem de fornecedor.",
        statusCode: STATUS_CODE.Conflict,
        code: "CHARGE_CANCELLED",
      });
    }

    const audit = { updatedAt: new Date(), updatedBy: actor };
    const [saved] = await tx.update(schema.charge)
      .set({
        accountId,
        supplierId,
        chargeType: inferChargeType({ kind: "payable", supplierId }),
        ...audit,
      })
      .where(eq(schema.charge.id, chargeId))
      .returning();

    // Refaturações e devoluções abatem na rubrica da despesa de origem.
    const derivedFrom = (types: string[]) =>
      and(
        eq(schema.charge.condominiumId, condominiumId),
        eq(schema.charge.sourceId, chargeId),
        inArray(schema.charge.sourceType, types),
      );
    await tx.update(schema.charge).set({ accountId, ...audit })
      .where(derivedFrom(["refacturation", "supplier_refund"]));
    await tx.update(schema.charge).set({ supplierId, ...audit })
      .where(derivedFrom(["supplier_refund"]));

    return saved;
  });

  return ctx.json({ data: formatChargeForResponse(updated) });
};
