// Cliente da API Enable Banking (ADR 0043): cada pedido leva um JWT RS256 assinado com a
// chave privada da aplicação (kid = app id).

import { create, getNumericDate } from "djwt";
import { STATUS_CODE } from "@std/http";
import { env } from "$config/env.ts";
import { AppError } from "$api/libs/error/app_error.ts";

const BASE_URL = "https://api.enablebanking.com";

// Só o Novo Banco: é o banco do extrato que o Mague lê. A conta do condomínio é de empresa.
const ASPSP = { name: "novobanco", country: "PT" };
const PSU_TYPE = "business";
// Máximo do Novo Banco (maximum_consent_validity = 180 dias), com 1h de folga.
const CONSENT_SECONDS = 180 * 86400 - 3600;

export interface EbAmount {
  amount: string;
  currency: string;
}

export interface EbTransaction {
  entry_reference: string | null;
  transaction_amount: EbAmount;
  credit_debit_indicator: "CRDT" | "DBIT";
  status: string;
  booking_date: string | null;
  value_date: string | null;
  remittance_information: string[] | null;
}

export interface EbBalance {
  balance_type: string;
  balance_amount: EbAmount;
}

export interface EbSession {
  session_id: string;
  access: { valid_until: string };
  accounts: Array<{ uid: string; account_id?: { iban?: string | null } | null }>;
}

export function isEnableBankingConfigured(): boolean {
  return env.enableBanking.appId !== "" && env.enableBanking.privateKey !== "";
}

let keyPromise: Promise<CryptoKey> | null = null;
function signingKey(): Promise<CryptoKey> {
  if (!keyPromise) {
    const b64 = env.enableBanking.privateKey.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
    const der = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    keyPromise = crypto.subtle.importKey(
      "pkcs8",
      der,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["sign"],
    );
  }
  return keyPromise;
}

async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const token = await create(
    { alg: "RS256", typ: "JWT", kid: env.enableBanking.appId },
    {
      iss: "enablebanking.com",
      aud: "api.enablebanking.com",
      iat: getNumericDate(0),
      exp: getNumericDate(3600),
    },
    await signingKey(),
  );
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    throw new AppError({
      message: `O banco recusou o pedido (${res.status}): ${
        json?.message ?? json?.error ?? "sem detalhe"
      }. Se a ligação expirou, liga a conta de novo.`,
      statusCode: STATUS_CODE.BadGateway,
      code: "OPEN_BANKING_ERROR",
      detail: { status: res.status, error: json?.error ?? null },
    });
  }
  return json as T;
}

/** Pede a autorização ao banco; devolve o URL para onde o utilizador vai. */
export async function startAuthorization(state: string, redirectUrl: string): Promise<string> {
  const res = await call<{ url: string }>("POST", "/auth", {
    access: { valid_until: new Date(Date.now() + CONSENT_SECONDS * 1000).toISOString() },
    aspsp: ASPSP,
    state,
    redirect_url: redirectUrl,
    psu_type: PSU_TYPE,
    language: "pt",
  });
  return res.url;
}

export function createSession(code: string): Promise<EbSession> {
  return call<EbSession>("POST", "/sessions", { code });
}

/** Todos os movimentos desde `dateFrom` (inclusive), mais recente primeiro, como o banco os dá. */
export async function fetchTransactions(
  accountUid: string,
  dateFrom: string,
): Promise<EbTransaction[]> {
  const all: EbTransaction[] = [];
  let continuationKey: string | null = null;
  for (let page = 0; page < 50; page++) {
    const qs = new URLSearchParams({ date_from: dateFrom });
    if (continuationKey) qs.set("continuation_key", continuationKey);
    const res = await call<{ transactions: EbTransaction[]; continuation_key?: string | null }>(
      "GET",
      `/accounts/${accountUid}/transactions?${qs}`,
    );
    all.push(...res.transactions);
    continuationKey = res.continuation_key ?? null;
    if (!continuationKey) return all;
  }
  throw new AppError({
    message: "O banco devolveu demasiadas páginas de movimentos.",
    statusCode: STATUS_CODE.BadGateway,
    code: "OPEN_BANKING_ERROR",
  });
}

export async function fetchBalances(accountUid: string): Promise<EbBalance[]> {
  const res = await call<{ balances: EbBalance[] }>("GET", `/accounts/${accountUid}/balances`);
  return res.balances;
}
