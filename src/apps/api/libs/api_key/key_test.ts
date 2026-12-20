import { assertEquals, assertMatch, assertNotEquals } from "@std/assert";
import { apiKeyFromHeader, generateApiKey, hashApiKey } from "./key.ts";

Deno.test("generateApiKey: prefixo reconhecível e 256 bits aleatórios", () => {
  const key = generateApiKey();
  assertMatch(key, /^mague_key_[0-9a-f]{64}$/);
  assertNotEquals(key, generateApiKey());
});

Deno.test("hashApiKey: estável, para se encontrar a key pelo hash", async () => {
  const key = generateApiKey();
  const hash = await hashApiKey(key);
  assertEquals(hash, await hashApiKey(key));
  assertMatch(hash, /^[0-9a-f]{64}$/);
});

Deno.test("apiKeyFromHeader: só reconhece a key no cabeçalho Bearer", () => {
  assertEquals(apiKeyFromHeader("Bearer mague_key_x"), "mague_key_x");
  assertEquals(apiKeyFromHeader("bearer  mague_key_x "), "mague_key_x");
  for (const h of [undefined, "", "mague_key_x", "Basic mague_key_x", "Bearer eyJhbGciOi"]) {
    assertEquals(apiKeyFromHeader(h), null);
  }
});
