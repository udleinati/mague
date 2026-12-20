// Ligação de uma conta bancária ao banco via Enable Banking (ADR 0043): ligar, completar o
// regresso do banco, e buscar movimentos para a mesma pré-visualização dos ficheiros.

import type { Context } from "hono";
import { STATUS_CODE } from "@std/http";
import { and, eq, max } from "drizzle-orm";
import { z } from "zod";
import { Postgres } from "$api/libs/postgres/postgres.ts";
import { schema } from "$api/libs/postgres/schemas/mod.ts";
import { AppError } from "$api/libs/error/app_error.ts";
import { dtoValidator } from "$api/libs/shared/dto_validator.ts";
import { requireCondominiumId } from "$api/libs/shared/require_condominium.ts";
import { requireParam } from "$api/libs/shared/require_param.ts";
import { findEntityOrFail } from "$api/libs/shared/find_entity.ts";
import { byIdInCondo } from "$api/libs/shared/by_id_in_condo.ts";
import { requireActor } from "$api/middleware/api_auth.ts";
import {
  createSession,
  fetchBalances,
  fetchTransactions,
  isEnableBankingConfigured,
  startAuthorization,
} from "$api/libs/open_banking/enable_banking.ts";
import { toStatementRows } from "$api/libs/open_banking/rows.ts";
import { signLinkState, verifyLinkState } from "$api/libs/open_banking/state.ts";
import { env } from "$config/env.ts";
import { previewRows } from "./_preview.ts";

// Sem movimentos importados, busca os últimos 90 dias.
const FIRST_SYNC_DAYS = 90;

const completeSchema = z.object({ code: z.string().min(1), state: z.string().min(1) });

async function findBankAccount(postgres: Postgres, bankAccountId: string, condominiumId: string) {
  const account = await postgres.query((db) =>
    db.query.bankAccount.findFirst({
      where: byIdInCondo(schema.bankAccount, bankAccountId, condominiumId),
    })
  );
  findEntityOrFail(account, "Conta bancária");
  return account!;
}

function findConnection(postgres: Postgres, bankAccountId: string, condominiumId: string) {
  return postgres.query((db) =>
    db.query.bankConnection.findFirst({
      where: (e, ops) =>
        ops.and(ops.eq(e.bankAccountId, bankAccountId), ops.eq(e.condominiumId, condominiumId)),
    })
  );
}

function requireConfigured() {
  if (!isEnableBankingConfigured()) {
    throw new AppError({
      message: "A ligação ao banco não está configurada neste servidor.",
      statusCode: STATUS_CODE.Conflict,
      code: "OPEN_BANKING_NOT_CONFIGURED",
    });
  }
}

const normalizeIban = (iban: string | null | undefined) =>
  (iban ?? "").replace(/\s+/g, "").toUpperCase();

/** GET /bank-accounts/:bankAccountId/open-banking - estado da ligação (nunca o session_id). */
export const getOpenBanking = async (ctx: Context, postgres: Postgres) => {
  const condominiumId = requireCondominiumId(ctx);
  const bankAccountId = requireParam(ctx, "bankAccountId");
  await findBankAccount(postgres, bankAccountId, condominiumId);
  const connection = await findConnection(postgres, bankAccountId, condominiumId);
  return ctx.json({
    data: {
      configured: isEnableBankingConfigured(),
      validUntil: connection?.validUntil.toISOString() ?? null,
    },
  });
};

/** POST /bank-accounts/:bankAccountId/open-banking/link - URL de autorização no banco. */
export const startOpenBankingLink = async (ctx: Context, postgres: Postgres) => {
  requireConfigured();
  const condominiumId = requireCondominiumId(ctx);
  const bankAccountId = requireParam(ctx, "bankAccountId");
  const account = await findBankAccount(postgres, bankAccountId, condominiumId);
  if (account.kind !== "bank") {
    throw new AppError({
      message: "Só uma conta bancária pode ser ligada ao banco.",
      statusCode: STATUS_CODE.BadRequest,
      code: "VALIDATION_ERROR",
    });
  }
  const state = await signLinkState({
    condominiumId,
    bankAccountId,
    userId: requireActor(ctx).user_id,
  });
  const url = await startAuthorization(state, `${env.panelBaseUrl}/admin/open-banking/callback`);
  return ctx.json({ data: { url } });
};

/** POST /bank-accounts/open-banking/complete - troca o `code` do regresso por uma sessão. */
export const completeOpenBankingLink = async (ctx: Context, postgres: Postgres) => {
  requireConfigured();
  const condominiumId = requireCondominiumId(ctx);
  const actor = requireActor(ctx);
  const body = await dtoValidator(completeSchema, await ctx.req.json());
  const link = await verifyLinkState(body.state, { condominiumId, userId: actor.user_id });
  if (!link) {
    throw new AppError({
      message: "Pedido de ligação inválido ou expirado. Liga a conta de novo.",
      statusCode: STATUS_CODE.BadRequest,
      code: "OPEN_BANKING_STATE_INVALID",
    });
  }
  const account = await findBankAccount(postgres, link.bankAccountId, condominiumId);
  const session = await createSession(body.code);

  // Com várias contas autorizadas, escolhe a do IBAN registado no Mague.
  const iban = normalizeIban(account.iban);
  const bankAccount = session.accounts.length === 1 && !iban
    ? session.accounts[0]
    : session.accounts.find((a) => iban !== "" && normalizeIban(a.account_id?.iban) === iban);
  if (!bankAccount) {
    throw new AppError({
      message: iban
        ? `O banco não autorizou a conta com o IBAN ${account.iban}. Liga de novo e escolhe essa conta.`
        : `O banco autorizou ${session.accounts.length} contas: indica o IBAN desta conta no Mague para escolher a certa.`,
      statusCode: STATUS_CODE.BadRequest,
      code: "OPEN_BANKING_ACCOUNT_NOT_FOUND",
    });
  }

  const values = {
    sessionId: session.session_id,
    accountUid: bankAccount.uid,
    validUntil: new Date(session.access.valid_until),
    updatedBy: actor,
    updatedAt: new Date(),
  };
  await postgres.query((db) =>
    db.insert(schema.bankConnection)
      .values({ condominiumId, bankAccountId: account.id, createdBy: actor, ...values })
      .onConflictDoUpdate({ target: schema.bankConnection.bankAccountId, set: values })
  );

  return ctx.json({
    data: { bankAccountId: account.id, validUntil: values.validUntil.toISOString() },
  });
};

/** POST /bank-accounts/:bankAccountId/open-banking/preview - movimentos do banco por importar. */
export const openBankingPreview = async (ctx: Context, postgres: Postgres) => {
  requireConfigured();
  const condominiumId = requireCondominiumId(ctx);
  const bankAccountId = requireParam(ctx, "bankAccountId");
  await findBankAccount(postgres, bankAccountId, condominiumId);
  const connection = await findConnection(postgres, bankAccountId, condominiumId);
  if (!connection || connection.validUntil.getTime() <= Date.now()) {
    throw new AppError({
      message: connection
        ? "A ligação ao banco expirou. Liga a conta de novo."
        : "Esta conta ainda não está ligada ao banco.",
      statusCode: STATUS_CODE.Conflict,
      code: "OPEN_BANKING_NOT_LINKED",
    });
  }

  // Desde o último movimento importado (inclusive: o que já existe sai como duplicado).
  const [last] = await postgres.query((db) =>
    db.select({ date: max(schema.bankTransaction.transactionDate) })
      .from(schema.bankTransaction)
      .where(and(
        eq(schema.bankTransaction.condominiumId, condominiumId),
        eq(schema.bankTransaction.bankAccountId, bankAccountId),
      ))
  );
  const dateFrom = last?.date ??
    new Date(Date.now() - FIRST_SYNC_DAYS * 86400000).toISOString().slice(0, 10);

  const [transactions, balances] = await Promise.all([
    fetchTransactions(connection.accountUid, dateFrom),
    fetchBalances(connection.accountUid),
  ]);
  const { rows, summary } = await previewRows(
    postgres,
    condominiumId,
    bankAccountId,
    toStatementRows(transactions, balances),
  );

  const today = new Date().toISOString().slice(0, 10);
  return ctx.json({
    data: { rows, summary, filename: `Ligação ao banco ${dateFrom} a ${today}` },
  });
};
