// POST /v1/admin/c/:cid/bank-accounts/:bankAccountId/import/preview
// Parseia o extrato (.xls ou .xlsx) enviado e devolve cada linha candidata com flag
// `is_duplicate` (já existe um bank_transaction com o mesmo import_hash).
// Não grava nada. O utilizador confirma depois via endpoint /commit.

import type { Context } from "hono";
import { STATUS_CODE } from "@std/http";
import { Postgres } from "$api/libs/postgres/postgres.ts";
import { schema } from "$api/libs/postgres/schemas/mod.ts";
import { requireCondominiumId } from "$api/libs/shared/require_condominium.ts";
import { requireParam } from "$api/libs/shared/require_param.ts";
import { findEntityOrFail } from "$api/libs/shared/find_entity.ts";
import { byIdInCondo } from "$api/libs/shared/by_id_in_condo.ts";
import { AppError } from "$api/libs/error/app_error.ts";
import { parseNovoBancoXlsx } from "$api/libs/bank_import/novo_banco.ts";
import { previewRows } from "./_preview.ts";

export const importPreview = async (ctx: Context, postgres: Postgres) => {
  const condominiumId = requireCondominiumId(ctx);

  const bankAccountId = requireParam(ctx, "bankAccountId");

  const account = await postgres.query((db) =>
    db.query.bankAccount.findFirst({
      where: byIdInCondo(schema.bankAccount, bankAccountId, condominiumId),
    })
  );
  findEntityOrFail(account, "Conta bancária");

  const form = await ctx.req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) {
    throw new AppError({
      message: "Ficheiro em falta (campo 'file')",
      statusCode: STATUS_CODE.BadRequest,
      code: "VALIDATION_ERROR",
    });
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const parsed = parseNovoBancoXlsx(bytes);

  const { rows, summary } = await previewRows(postgres, condominiumId, bankAccountId, parsed);

  return ctx.json({ data: { rows, summary, filename: file.name } });
};
