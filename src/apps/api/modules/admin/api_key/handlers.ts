// API keys que um administrador cria para dar a uma IA (ADR 0042). Só por sessão: a
// `apiKeyGate` recusa estas rotas a qualquer key. Cada um vê e revoga só as suas.

import type { Context } from "hono";
import { STATUS_CODE } from "@std/http";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import bcrypt from "npm:bcryptjs@2.4.3";
import { Postgres } from "$api/libs/postgres/postgres.ts";
import { schema } from "$api/libs/postgres/schemas/mod.ts";
import { AppError } from "$api/libs/error/app_error.ts";
import { dtoValidator } from "$api/libs/shared/dto_validator.ts";
import { requireCondominiumId } from "$api/libs/shared/require_condominium.ts";
import { requireParam } from "$api/libs/shared/require_param.ts";
import { apiKeyCreateSchema } from "$api/libs/model/api_key.ts";
import {
  API_KEY_MAX_ACTIVE,
  API_KEY_TTL_DAYS,
  generateApiKey,
  hashApiKey,
} from "$api/libs/api_key/key.ts";
import { clearLoginAttempts, recordFailedAttempt } from "$api/libs/rate_limit/login.ts";
import { type ApiVariables, requireActor } from "$api/middleware/api_auth.ts";
import { env } from "$config/env.ts";
import { apiKeyStatus, formatApiKeyForResponse } from "./_projection.ts";

/** Conta com sessão que administra este condomínio. Um Super sem esse papel não entra. */
function requireOwner(ctx: Context) {
  const condominiumId = requireCondominiumId(ctx);
  const membership = ctx.get("membership") as ApiVariables["membership"];
  if (!membership?.activeManagerCondoIds.includes(condominiumId)) {
    throw new AppError({
      message: "Só um administrador ativo deste condomínio pode ter keys.",
      statusCode: STATUS_CODE.Forbidden,
      code: "FORBIDDEN",
    });
  }
  return {
    condominiumId,
    user: membership.user,
    managed: membership.activeManagerCondoIds,
    actor: requireActor(ctx),
  };
}

export const listApiKeys = async (ctx: Context, postgres: Postgres) => {
  const { condominiumId, user } = requireOwner(ctx);
  const rows = await postgres.query((db) =>
    db.select().from(schema.apiKey)
      .where(and(
        eq(schema.apiKey.userId, user.id),
        eq(schema.apiKey.condominiumId, condominiumId),
      ))
      .orderBy(desc(schema.apiKey.createdAt))
  );
  return ctx.json({
    data: {
      enabled: env.apiKeysEnabled,
      baseUrl: `${env.apiBaseUrl}/v1/admin/condominiums/${condominiumId}`,
      docsUrl: `${env.apiBaseUrl}/ai.md`,
      keys: rows.map((r) => formatApiKeyForResponse(r, user.passwordChangedAt)),
    },
  });
};

export const createApiKey = async (ctx: Context, postgres: Postgres) => {
  const { condominiumId, user, managed, actor } = requireOwner(ctx);
  if (!env.apiKeysEnabled) {
    throw new AppError({
      message: "As keys estão desligadas.",
      statusCode: STATUS_CODE.Forbidden,
      code: "API_KEYS_DISABLED",
    });
  }
  const body = await dtoValidator(apiKeyCreateSchema, await ctx.req.json());
  await confirmPassword(user, body.password, actor.ip);

  const key = generateApiKey();
  const keyHash = await hashApiKey(key);
  const created = await postgres.transaction(async (tx) => {
    // Trava a conta: dois pedidos ao mesmo tempo não passam do máximo de keys.
    const [owner] = await tx.select({
      passwordHash: schema.user.passwordHash,
      passwordChangedAt: schema.user.passwordChangedAt,
    }).from(schema.user).where(eq(schema.user.id, user.id)).for("update");
    // A password mudou enquanto era confirmada.
    if (owner.passwordHash !== user.passwordHash) throw wrongPassword();
    const keys = await tx.select().from(schema.apiKey)
      .where(and(eq(schema.apiKey.userId, user.id), isNull(schema.apiKey.revokedAt)));
    // As de um condomínio que já não administra não funcionam nem se podem revogar: não contam.
    const active = keys.filter((k) =>
      managed.includes(k.condominiumId) && apiKeyStatus(k, owner.passwordChangedAt) === "active"
    );
    if (active.length >= API_KEY_MAX_ACTIVE) {
      throw new AppError({
        message:
          `Já tens ${API_KEY_MAX_ACTIVE} keys ativas, contando todos os teus condomínios. Revoga uma para criar outra.`,
        statusCode: STATUS_CODE.Conflict,
        code: "API_KEY_LIMIT",
      });
    }
    const [row] = await tx.insert(schema.apiKey).values({
      condominiumId,
      userId: user.id,
      name: body.name,
      access: body.access,
      keyHash,
      last4: key.slice(-4),
      // Copiada na BD: em JS perdia os microssegundos e a key nascia recusada.
      passwordChangedAt: sql`(SELECT password_changed_at FROM core."user" WHERE id = ${user.id})`,
      expiresAt: new Date(Date.now() + API_KEY_TTL_DAYS * 86_400_000),
      createdBy: actor,
      updatedBy: actor,
    }).returning();
    return row;
  });

  // Única vez em que a key completa sai do servidor.
  ctx.header("Cache-Control", "no-store");
  return ctx.json(
    { data: { ...formatApiKeyForResponse(created, user.passwordChangedAt), key } },
    STATUS_CODE.Created,
  );
};

export const revokeApiKey = async (ctx: Context, postgres: Postgres) => {
  const { condominiumId, user, actor } = requireOwner(ctx);
  const [row] = await postgres.query((db) =>
    db.update(schema.apiKey)
      .set({ revokedAt: new Date(), updatedAt: new Date(), updatedBy: actor })
      .where(and(
        eq(schema.apiKey.id, requireParam(ctx, "keyId")),
        eq(schema.apiKey.userId, user.id),
        eq(schema.apiKey.condominiumId, condominiumId),
        isNull(schema.apiKey.revokedAt),
      ))
      .returning()
  );
  if (!row) {
    throw new AppError({
      message: "Key não encontrada ou já revogada.",
      statusCode: STATUS_CODE.NotFound,
      code: "NOT_FOUND",
    });
  }
  return ctx.json({ data: formatApiKeyForResponse(row, user.passwordChangedAt) });
};

const wrongPassword = () =>
  new AppError({
    message: "Senha incorreta.",
    statusCode: STATUS_CODE.Forbidden,
    code: "INVALID_PASSWORD",
  });

// Mesmo contador do login: adivinhar a password aqui gasta as mesmas tentativas.
async function confirmPassword(
  user: { id: string; email: string | null; passwordHash: string | null },
  password: string,
  ip: string | null | undefined,
): Promise<void> {
  const identifier = user.email ?? user.id;
  // Conta antes de comparar: em paralelo, todas passavam numa verificação prévia.
  const { idIpAttempts, ipAttempts } = await recordFailedAttempt(identifier, ip);
  const { maxPerIdentifierIp, maxPerIpGlobal } = env.loginRateLimit;
  if (idIpAttempts > maxPerIdentifierIp || ipAttempts > maxPerIpGlobal) {
    throw new AppError({
      message: "Demasiadas tentativas. Aguarda uns minutos.",
      statusCode: STATUS_CODE.TooManyRequests,
      code: "RATE_LIMITED",
    });
  }
  if (!user.passwordHash || !(await bcrypt.compare(password, user.passwordHash))) {
    throw wrongPassword();
  }
  await clearLoginAttempts(identifier, ip);
}
