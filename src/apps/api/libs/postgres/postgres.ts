import { drizzle } from "drizzle-orm/postgres-js";
import type { Logger as DrizzleLogger } from "drizzle-orm";
import postgresjs from "postgresjs";
import { AppError } from "$api/libs/error/app_error.ts";
import { schema } from "$api/libs/postgres/schemas/mod.ts";

export type DbClient = ReturnType<typeof drizzle<typeof schema>>;
export type TxClient = Parameters<Parameters<DbClient["transaction"]>[0]>[0];

// ── Debug instrumentation ────────────────────────────────────────────────
// Ativado via `DEBUG_SQL=1`: imprime SQL + params + tempo/rows no stderr. O
// `#N` correlaciona a linha do SQL com a do resultado em queries concorrentes.
// Ignorado em produção: os params são dados reais.

const DEBUG_SQL = Deno.env.get("ENVIRONMENT") !== "production" &&
  ["1", "true"].includes(Deno.env.get("DEBUG_SQL") ?? "");

let queryCounter = 0;

function nextQueryId(): number {
  queryCounter += 1;
  return queryCounter;
}

/**
 * Hook "before" do Drizzle: imprime SQL + params com um id incremental. O
 * tempo final (rows + ms) é medido no wrapper de `query()` - o Drizzle não
 * expõe hook "after". O wrapper agrega se o caller correr várias queries.
 */
class DebugSqlLogger implements DrizzleLogger {
  private readonly enabled: boolean;
  // Último id atribuído, para o wrapper `query()` referenciar no log de "after".
  public lastQueryId = 0;

  constructor(enabled: boolean) {
    this.enabled = enabled;
  }

  logQuery(query: string, params: unknown[]): void {
    if (!this.enabled) return;
    this.lastQueryId = nextQueryId();
    console.error(`[sql #${this.lastQueryId}] ${query}`);
    if (params.length > 0) {
      console.error(`           params: ${JSON.stringify(params)}`);
    }
  }
}

const debugLogger = new DebugSqlLogger(DEBUG_SQL);

// Conta rows best-effort: array -> length; objeto com data/value/rows array ->
// length desse; resto -> "1". Só para o log de debug.
function inferRowCount(value: unknown): string {
  if (value === null || value === undefined) return "0";
  if (Array.isArray(value)) return String(value.length);
  if (typeof value === "object") {
    const v = value as Record<string, unknown>;
    if (Array.isArray(v.data)) return String((v.data as unknown[]).length);
    if (Array.isArray(v.value)) return String((v.value as unknown[]).length);
    if (Array.isArray(v.rows)) return String((v.rows as unknown[]).length);
    return "1";
  }
  return "1";
}

function logQueryCompleted(idLabel: string, value: unknown, ms: number) {
  if (!DEBUG_SQL) return;
  const rows = inferRowCount(value);
  const ms_fmt = ms < 10 ? ms.toFixed(2) : ms.toFixed(1);
  console.error(`           ✓ ${rows} rows in ${ms_fmt}ms ${idLabel}`);
}

export class Postgres {
  private sql;
  private db: DbClient;

  constructor() {
    const env = Deno.env.toObject();
    const databaseUrl = env.DATABASE_URL || "postgres://mague:mague@localhost:5432/mague";
    this.sql = postgresjs(databaseUrl, { max: 10 });
    // `logger` injecta `DebugSqlLogger` quando DEBUG_SQL=1 (no-op caso
    // contrário). Drizzle aceita boolean OR objeto; passar sempre o
    // logger é OK porque ele self-checks `enabled`.
    this.db = drizzle(this.sql, { schema, logger: debugLogger });
  }

  async query<T>(fn: (db: DbClient) => Promise<T>): Promise<T> {
    if (!DEBUG_SQL) {
      try {
        return await fn(this.db);
      } catch (e) {
        throw toAppError(e);
      }
    }
    const startMs = performance.now();
    try {
      const result = await fn(this.db);
      const elapsed = performance.now() - startMs;
      logQueryCompleted(`(#${debugLogger.lastQueryId})`, result, elapsed);
      return result;
    } catch (e) {
      const elapsed = performance.now() - startMs;
      const ms_fmt = elapsed < 10 ? elapsed.toFixed(2) : elapsed.toFixed(1);
      console.error(
        `           ✗ ERROR after ${ms_fmt}ms (#${debugLogger.lastQueryId}): ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
      throw toAppError(e);
    }
  }

  async transaction<T>(fn: (tx: TxClient) => Promise<T>): Promise<T> {
    if (!DEBUG_SQL) {
      try {
        return await this.db.transaction(async (tx) => await fn(tx as TxClient));
      } catch (e) {
        throw toAppError(e);
      }
    }
    const startMs = performance.now();
    try {
      const result = await this.db.transaction(async (tx) => await fn(tx as TxClient));
      const elapsed = performance.now() - startMs;
      logQueryCompleted(`(tx #${debugLogger.lastQueryId})`, result, elapsed);
      return result;
    } catch (e) {
      const elapsed = performance.now() - startMs;
      const ms_fmt = elapsed < 10 ? elapsed.toFixed(2) : elapsed.toFixed(1);
      console.error(
        `           ✗ TX ERROR after ${ms_fmt}ms (#${debugLogger.lastQueryId}): ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
      throw toAppError(e);
    }
  }
}

// Mapeia SQLSTATE Postgres -> {statusCode, code, message} semântico, em vez de cair
// sempre em 500 (violações de constraint são input inválido, não bug nosso).
// Ref: https://www.postgresql.org/docs/current/errcodes-appendix.html
function classifySqlState(
  sqlState: string,
): { statusCode: number; code: string; message: string } {
  switch (sqlState) {
    case "23505":
      return {
        statusCode: 409,
        code: "UNIQUE_VIOLATION",
        message: "Já existe um registo com estes dados.",
      };
    case "23503":
      return {
        statusCode: 400,
        code: "FOREIGN_KEY_VIOLATION",
        message: "Um dos registos indicados não existe ou está em uso.",
      };
    case "23502":
      return {
        statusCode: 400,
        code: "NOT_NULL_VIOLATION",
        message: "Falta preencher um campo obrigatório.",
      };
    case "23514":
      return {
        statusCode: 400,
        code: "CHECK_VIOLATION",
        message: "Os dados não cumprem uma regra do sistema.",
      };
    case "23P01":
      return {
        statusCode: 409,
        code: "EXCLUSION_VIOLATION",
        message: "Os dados entram em conflito com um registo existente.",
      };
    case "40001":
      return { statusCode: 409, code: "SERIALIZATION_FAILURE", message: CONCURRENT_MESSAGE };
    case "40P01":
      return { statusCode: 409, code: "DEADLOCK", message: CONCURRENT_MESSAGE };
    case "P0001":
      return {
        statusCode: 500,
        code: "DB_ERROR",
        message: "A operação foi recusada por uma regra do sistema.",
      };
  }
  // Classes (2 primeiros caracteres do SQLSTATE).
  const cls = sqlState.slice(0, 2);
  switch (cls) {
    case "22":
      return {
        statusCode: 400,
        code: "DATA_EXCEPTION",
        message: "Um dos valores tem um formato inválido.",
      };
    case "08":
      return {
        statusCode: 503,
        code: "DB_UNAVAILABLE",
        message: "Serviço temporariamente indisponível.",
      };
    case "42":
      return { statusCode: 500, code: "DB_QUERY_ERROR", message: GENERIC_MESSAGE };
  }
  return { statusCode: 500, code: "DB_ERROR", message: GENERIC_MESSAGE };
}

const GENERIC_MESSAGE = "Erro interno ao processar os dados.";
const CONCURRENT_MESSAGE = "Os dados foram alterados ao mesmo tempo. Tenta de novo.";

// O SQL, os parâmetros e a mensagem do Postgres trazem valores: nunca saem daqui,
// nem para a resposta nem para o log. Ver ADR 0042.
function toAppError(e: unknown): AppError {
  if (e instanceof AppError) return e;

  // O Drizzle embrulha o erro do postgres-js em `cause`.
  const source = (e instanceof Error && e.cause ? e.cause : e) as Record<string, unknown> | null;
  const sqlState = String(source?.code ?? "");
  const isSqlState = /^[0-9A-Z]{5}$/.test(sqlState);

  const detail: Record<string, unknown> = isSqlState
    ? { sqlState }
    : { error: e instanceof Error ? e.name : typeof e };
  if (isSqlState && source?.constraint_name) detail.constraint = source.constraint_name;
  if (isSqlState && source?.table_name) detail.table = source.table_name;
  // Só o nome da função: o resto do `where` pode trazer SQL.
  const fn = String(source?.where ?? "").match(/PL\/pgSQL function ([\w.]+)/)?.[1];
  if (fn) detail.function = fn;

  const classified = isSqlState
    ? classifySqlState(sqlState)
    : { statusCode: 500, code: "DB_ERROR", message: GENERIC_MESSAGE };
  const appError = new AppError({ ...classified, detail });
  appError.stack = `${appError.name}: ${appError.message}${stackFrames(e)}`;
  return appError;
}

// Frames do erro original sem a mensagem (que tem SQL e parâmetros).
function stackFrames(e: unknown): string {
  if (!(e instanceof Error) || !e.stack) return "";
  const at = e.stack.indexOf(e.message);
  return at === -1 ? "" : e.stack.slice(at + e.message.length);
}

// Singleton partilhado por todos os routers - um único pool de 10 conexões
export const postgres = new Postgres();
