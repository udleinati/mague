// Formato da API key. Só o hash é guardado; a key completa existe na resposta da criação.

export const API_KEY_PREFIX = "mague_key_";
export const API_KEY_TTL_DAYS = 90;
export const API_KEY_MAX_ACTIVE = 3;

const toHex = (bytes: Uint8Array) =>
  Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");

export function generateApiKey(): string {
  return API_KEY_PREFIX + toHex(crypto.getRandomValues(new Uint8Array(32)));
}

// SHA-256 simples chega: a key tem 256 bits aleatórios, não há dicionário a tentar.
export async function hashApiKey(key: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return toHex(new Uint8Array(digest));
}

/** Key do header `Authorization`, ou null se for outro tipo de credencial. */
export function apiKeyFromHeader(header: string | undefined): string | null {
  const token = header?.match(/^Bearer\s+(\S+)\s*$/i)?.[1];
  return token?.startsWith(API_KEY_PREFIX) ? token : null;
}
