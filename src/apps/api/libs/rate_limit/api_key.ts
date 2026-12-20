// deno-lint-ignore-file no-explicit-any
//
// Limite por minuto de cada API key, em Valkey para valer em todas as réplicas.

import Valkey from "npm:iovalkey@0.3.3";
import { env } from "$config/env.ts";

export const API_KEY_MAX_PER_MINUTE = 60;

let client: any = null;
function valkey(): any {
  // Sem Valkey falha logo, em vez de deixar o pedido pendurado: sem limite não há acesso.
  if (!client) client = new (Valkey as any)(env.valkeyUrl, { maxRetriesPerRequest: 1 });
  return client;
}

/** Conta a chamada; devolve os segundos a esperar se passou do limite, ou null. */
export async function countApiKeyCall(keyId: string): Promise<number | null> {
  const now = Math.floor(Date.now() / 1000);
  const name = `api_key_calls:${keyId}:${Math.floor(now / 60)}`;
  const results = await valkey().multi().incr(name).expire(name, 120).exec();
  const [error, calls] = results[0];
  if (error) throw error;
  return calls > API_KEY_MAX_PER_MINUTE ? 60 - (now % 60) : null;
}
