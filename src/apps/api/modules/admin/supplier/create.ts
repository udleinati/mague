import type { Context } from "hono";
import { STATUS_CODE } from "@std/http";
import { and, eq, isNull, sql } from "drizzle-orm";
import { Postgres } from "$api/libs/postgres/postgres.ts";
import { schema } from "$api/libs/postgres/schemas/mod.ts";
import { dtoValidator } from "$api/libs/shared/dto_validator.ts";
import { requireCondominiumId } from "$api/libs/shared/require_condominium.ts";
import { supplierCreateSchema } from "$api/libs/model/supplier.ts";
import { assertOwnership } from "$api/libs/shared/assert_ownership.ts";
import { AppError } from "$api/libs/error/app_error.ts";
import { formatSupplierForResponse } from "./_projection.ts";
import { requireActor } from "$api/middleware/api_auth.ts";

export const createSupplier = async (ctx: Context, postgres: Postgres) => {
  const condominiumId = requireCondominiumId(ctx);

  const body = await dtoValidator(supplierCreateSchema, await ctx.req.json());
  await assertOwnership(postgres, body, condominiumId, { account: "accountId" });
  // A key vê o NIF mascarado e não dava pelo fornecedor repetido. Ver ADR 0042.
  if (ctx.get("apiKeyId") && body.nif) await refuseKnownNif(postgres, condominiumId, body.nif);

  const cleanedMatchKeywords = body.matchKeywords !== undefined
    ? [...new Set(body.matchKeywords.map((k) => k.trim()).filter((k) => k.length > 0))]
    : [];

  const insert = await postgres.query((db) =>
    db.insert(schema.supplier).values({
      condominiumId,
      name: body.name,
      legalName: body.legalName ?? null,
      nif: body.nif ?? null,
      contactName: body.contactName ?? null,
      contactEmail: body.contactEmail ?? null,
      contactPhone: body.contactPhone ?? null,
      accountId: body.accountId ?? null,
      notes: body.notes ?? null,
      matchKeywords: cleanedMatchKeywords,
      createdBy: requireActor(ctx),
      updatedBy: requireActor(ctx),
    }).returning()
  );

  const created = insert[0];
  if (!created) {
    throw new AppError({
      message: "Erro ao criar fornecedor",
      statusCode: STATUS_CODE.InternalServerError,
      code: "DB_ERROR",
    });
  }

  return ctx.json({ data: formatSupplierForResponse(created) }, STATUS_CODE.Created);
};

async function refuseKnownNif(postgres: Postgres, condominiumId: string, nif: string) {
  const digits = nif.replace(/[^0-9a-z]/gi, "").toUpperCase();
  if (!digits) return;
  const [known] = await postgres.query((db) =>
    db.select({ id: schema.supplier.id }).from(schema.supplier).where(and(
      eq(schema.supplier.condominiumId, condominiumId),
      isNull(schema.supplier.deletedAt),
      sql`upper(regexp_replace(${schema.supplier.nif}, '[^0-9a-zA-Z]', '', 'g')) = ${digits}`,
    )).limit(1)
  );
  if (known) {
    throw new AppError({
      message: `Já existe um fornecedor com este NIF: ${known.id}.`,
      statusCode: STATUS_CODE.Conflict,
      code: "SUPPLIER_EXISTS",
    });
  }
}
