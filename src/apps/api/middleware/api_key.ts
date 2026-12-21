// Porta das API keys (ADR 0042). Corre antes de tudo: um pedido com key só passa se a
// rota estiver na lista, e a resposta só leva os campos descritos. Em caso de falha, recusa.

import type { Context, MiddlewareHandler } from "hono";
import { matchedRoutes } from "hono/route";
import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import { AppError } from "$api/libs/error/app_error.ts";
import { apiKeyFromHeader, hashApiKey } from "$api/libs/api_key/key.ts";
import { type ApiKeyRoute, findApiKeyRoute, responseShape } from "$api/libs/api_key/routes.ts";
import {
  applyShape,
  bankTextMasker,
  MASK,
  type Maskers,
  textMasker,
} from "$api/libs/api_key/filter.ts";
import { loadUserMembership } from "$api/libs/membership/mod.ts";
import { postgres } from "$api/libs/postgres/postgres.ts";
import { schema } from "$api/libs/postgres/schemas/mod.ts";
import { apiKeyDownload } from "$api/libs/postgres/schemas/_audit.ts";
import { countApiKeyCall } from "$api/libs/rate_limit/api_key.ts";
import { env } from "$config/env.ts";
import { type ApiEnv, requestActor } from "./api_auth.ts";
import { HttpError } from "./error.ts";

interface Call {
  keyId: string | null;
  /** Padrões do router que batem no pedido; o primeiro é o que o trata. */
  patterns: string[];
}

const refuse = (statusCode: number, code: string, message: string) =>
  new AppError({ statusCode, code, message });

export function apiKeyGate(): MiddlewareHandler<ApiEnv> {
  return async (c, next) => {
    const token = apiKeyFromHeader(c.req.header("authorization"));
    if (!token) return await next();

    const patterns = [
      ...new Set(matchedRoutes(c).filter((r) => r.method !== "ALL").map((r) => r.path)),
    ];
    const call: Call = { keyId: null, patterns };
    try {
      const route = await authorize(c, token, call);
      const mask = await loadMaskers(c.get("condominiumId")!);
      await next();
      await filterResponse(c, route, mask, call);
      logCall(c, call, c.res.status);
    } catch (e) {
      const error = e instanceof AppError || e instanceof HttpError
        ? e
        : refuse(503, "UNAVAILABLE", "Serviço temporariamente indisponível.");
      logCall(c, call, error instanceof AppError ? error.statusCode : error.status);
      throw error;
    }
  };
}

async function authorize(
  c: Context<ApiEnv>,
  token: string,
  call: Call,
): Promise<ApiKeyRoute> {
  // Sempre a mesma resposta: não diz se a key existiu, expirou ou foi revogada.
  const invalid = () => refuse(401, "INVALID_API_KEY", "Key inválida.");
  if (!env.apiKeysEnabled) throw invalid();

  const key = await findUsableKey(await hashApiKey(token));
  if (!key) throw invalid();
  call.keyId = key.id;

  const membership = await loadUserMembership(postgres, key.userId);
  if (!membership?.activeManagerCondoIds.includes(key.condominiumId)) throw invalid();

  const wait = await countApiKeyCall(key.id);
  if (wait !== null) {
    c.header("Retry-After", String(wait));
    throw refuse(429, "RATE_LIMITED", `Limite de chamadas por minuto. Espera ${wait} s.`);
  }

  // Um endereço pode bater em duas rotas (`/tickets/count` e `/tickets/:ticketId`): têm
  // de estar todas na lista.
  const routes = call.patterns.map((p) => findApiKeyRoute(c.req.method, p));
  const route = routes[0];
  if (!route || routes.includes(undefined)) {
    throw refuse(403, "ROUTE_NOT_ALLOWED", "Esta key não dá acesso a este endereço.");
  }
  if (route.method !== "GET" && key.access !== "write") {
    throw refuse(403, "READ_ONLY_KEY", "Esta key é só de leitura.");
  }
  // Outro condomínio responde como um que não existe.
  if (c.req.path.split("/")[4] !== key.condominiumId) {
    throw refuse(404, "NOT_FOUND", "Recurso não encontrado.");
  }
  await checkInput(c, route);

  await postgres.query((db) =>
    db.update(schema.apiKey).set({ lastUsedAt: sql`now()` }).where(and(
      eq(schema.apiKey.id, key.id),
      // No máximo uma escrita por hora: cada uma deixa uma linha na auditoria.
      or(
        isNull(schema.apiKey.lastUsedAt),
        sql`${schema.apiKey.lastUsedAt} < now() - interval '1 hour'`,
      ),
    ))
  );

  // Nunca `super`, mesmo que o dono seja: a key vale só neste condomínio.
  c.set("role", null);
  c.set("condominiumId", key.condominiumId);
  c.set("managedCondominiumIds", [key.condominiumId]);
  c.set("membership", membership);
  c.set("actor", { ...requestActor(c, membership.user), api_key_id: key.id });
  c.set("apiKeyId", key.id);
  return route;
}

async function findUsableKey(keyHash: string) {
  const [key] = await postgres.query((db) =>
    db.select({
      id: schema.apiKey.id,
      userId: schema.apiKey.userId,
      condominiumId: schema.apiKey.condominiumId,
      access: schema.apiKey.access,
    })
      .from(schema.apiKey)
      .innerJoin(schema.user, eq(schema.user.id, schema.apiKey.userId))
      .where(and(
        eq(schema.apiKey.keyHash, keyHash),
        isNull(schema.apiKey.revokedAt),
        gt(schema.apiKey.expiresAt, sql`now()`),
        sql`${schema.apiKey.passwordChangedAt} IS NOT DISTINCT FROM ${schema.user.passwordChangedAt}`,
      ))
  );
  return key;
}

/** Recusa parâmetros e campos fora da lista, e textos mascarados a voltar para trás. */
async function checkInput(c: Context<ApiEnv>, route: ApiKeyRoute): Promise<void> {
  const unknownQuery = Object.keys(c.req.queries()).find((k) =>
    !Object.hasOwn(route.query ?? {}, k)
  );
  if (unknownQuery !== undefined) {
    throw refuse(400, "PARAM_NOT_ALLOWED", "Há um parâmetro que esta key não pode usar.");
  }
  if (route.method === "GET") return;
  if (route.upload) return await checkUpload(c, route);

  if (!(c.req.header("content-type") ?? "").includes("application/json")) {
    throw refuse(415, "JSON_REQUIRED", "O corpo do pedido tem de ser JSON.");
  }
  const body = await c.req.json().catch(() => null);
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw refuse(400, "INVALID_JSON", "O corpo do pedido tem de ser um objeto JSON.");
  }
  const allowed = Object.entries(body).every(([key, value]) => {
    if (!Object.hasOwn(route.body ?? {}, key)) return false;
    const { fixed, example } = route.body![key];
    return !fixed || value === example;
  });
  if (!allowed) {
    throw refuse(400, "FIELD_NOT_ALLOWED", "Há um campo que esta key não pode escrever.");
  }
  // Gravar um texto lido com `***` apagava o original.
  if (JSON.stringify(body).includes(MASK)) {
    throw refuse(400, "MASKED_VALUE", "O texto tem `***`: gravá-lo apagava o valor original.");
  }
}

async function checkUpload(c: Context<ApiEnv>, route: ApiKeyRoute): Promise<void> {
  if (!(c.req.header("content-type") ?? "").includes("multipart/form-data")) {
    throw refuse(415, "FILE_REQUIRED", "O pedido tem de levar um ficheiro (multipart/form-data).");
  }
  const form = await c.req.formData().catch(() => null);
  if (form === null) throw refuse(400, "INVALID_FORM", "O ficheiro não chegou inteiro.");
  if (![...form.keys()].every((k) => Object.hasOwn(route.body ?? {}, k))) {
    throw refuse(400, "FIELD_NOT_ALLOWED", "Há um campo que esta key não pode escrever.");
  }
}

async function loadMaskers(condominiumId: string): Promise<Maskers> {
  const [people, suppliers] = await postgres.query((db) =>
    Promise.all([
      db.query.occupant.findMany({
        where: (o, ops) => ops.eq(o.condominiumId, condominiumId),
        columns: { name: true, email: true, phone: true, nif: true },
      }),
      db.query.supplier.findMany({
        where: (s, ops) => ops.eq(s.condominiumId, condominiumId),
        columns: {
          name: true,
          contactName: true,
          contactEmail: true,
          contactPhone: true,
          nif: true,
        },
      }),
    ])
  );
  const names = [...people.map((p) => p.name), ...suppliers.map((s) => s.contactName)];
  return {
    text: textMasker({
      names,
      emails: [...people.map((p) => p.email), ...suppliers.map((s) => s.contactEmail)],
      phones: [...people.map((p) => p.phone), ...suppliers.map((s) => s.contactPhone)],
      nifs: [...people.map((p) => p.nif), ...suppliers.map((s) => s.nif)],
    }),
    bank: bankTextMasker({ suppliers: suppliers.map((s) => s.name), people: names }),
  };
}

async function filterResponse(
  c: Context<ApiEnv>,
  route: ApiKeyRoute,
  mask: Maskers,
  call: Call,
): Promise<void> {
  // O ficheiro sai tal como a aplicação o serve; só os erros passam pelo filtro.
  if (route.download && c.res.ok) return await recordDownload(c, route, call.patterns[0]);
  const body = await c.res.json();
  const status = c.res.status as 200;
  if (!c.res.ok) {
    const { code, message, detail } = body.error ?? {};
    const errors = Array.isArray(detail?.errors) ? detail.errors : undefined;
    c.res = c.json({
      error: {
        code,
        message: mask.text(String(message ?? "")),
        ...(errors && { detail: { errors } }),
      },
    }, status);
    return;
  }
  c.res = c.json({
    data: applyShape(body.data, responseShape(route), mask),
    ...(body.pagination && { pagination: body.pagination }),
  }, status);
}

// Antes de o ficheiro sair: se o registo falhar, a descarga é recusada.
async function recordDownload(
  c: Context<ApiEnv>,
  route: ApiKeyRoute,
  pattern: string,
): Promise<void> {
  const values = c.req.path.split("/");
  const params = Object.fromEntries(
    pattern.split("/").flatMap((part, i) =>
      part.startsWith(":") ? [[part.slice(1), values[i]]] : []
    ),
  );
  const { cid: _, attachmentId, ...parent } = params;
  await postgres.query((db) =>
    db.insert(apiKeyDownload).values({
      condominiumId: c.get("condominiumId")!,
      actor: c.get("actor")!,
      entityType: route.download!,
      entityId: Object.values(parent)[0],
      attachmentId,
    })
  );
}

// Uma linha por chamada: id da key, rota e resultado. Nunca a key, o endereço completo nem valores.
function logCall(c: Context<ApiEnv>, call: Call, status: number): void {
  console.log(
    `[api.key] ${new Date().toISOString()} key=${call.keyId ?? "-"} ` +
      `${c.req.method} ${call.patterns[0] ?? "-"} ${status}`,
  );
}
