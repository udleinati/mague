// `state` do pedido ao banco (ADR 0043): "<cid>.<JWT HS256>". O cid vai em claro para o Panel
// encaminhar o regresso para /admin/c/<cid>/...; o JWT prova conta, condomínio e utilizador.

import { create, getNumericDate, verify } from "djwt";
import { env } from "$config/env.ts";

const PURPOSE = "open_banking_link";
const TTL_SECONDS = 30 * 60;

let keyPromise: Promise<CryptoKey> | null = null;
function key(): Promise<CryptoKey> {
  if (!keyPromise) {
    keyPromise = crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(env.sessionSecret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign", "verify"],
    );
  }
  return keyPromise;
}

export async function signLinkState(input: {
  condominiumId: string;
  bankAccountId: string;
  userId: string;
}): Promise<string> {
  const token = await create(
    { alg: "HS256", typ: "JWT" },
    {
      purpose: PURPOSE,
      cid: input.condominiumId,
      bankAccountId: input.bankAccountId,
      userId: input.userId,
      exp: getNumericDate(TTL_SECONDS),
    },
    await key(),
  );
  return `${input.condominiumId}.${token}`;
}

/** Conta a ligar, ou null se o state não é deste condomínio e utilizador, ou expirou. */
export async function verifyLinkState(
  state: string,
  expected: { condominiumId: string; userId: string },
): Promise<{ bankAccountId: string } | null> {
  const dot = state.indexOf(".");
  if (dot < 0 || state.slice(0, dot) !== expected.condominiumId) return null;
  try {
    const p = await verify(state.slice(dot + 1), await key()) as Record<string, unknown>;
    if (
      p.purpose !== PURPOSE || p.cid !== expected.condominiumId ||
      p.userId !== expected.userId || typeof p.bankAccountId !== "string"
    ) return null;
    return { bankAccountId: p.bankAccountId };
  } catch {
    return null;
  }
}
