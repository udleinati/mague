// Render da página "Keys para IA" com dados mock. Sem BD/API.

import { assert, assertStringIncludes } from "@std/assert";
import { render } from "./render.ts";
import { testAdminNav } from "./_admin_nav_fixture.ts";

const KEY = "mague_key_" + "a".repeat(64);
const base = {
  currentCondominiumId: "c1",
  adminNav: testAdminNav,
  enabled: true,
  keys: [],
  createdText: null,
};
const row = (id: string, status: string) => ({
  id,
  name: `Key ${id}`,
  last4: "1a2b",
  access: "read",
  status,
  badge: { label: status, tone: "muted" },
  expiresAt: "2026-12-31T00:00:00Z",
  lastUsedAt: null,
  createdAt: "2026-10-01T00:00:00Z",
});

Deno.test("keys: quem cria é avisado, antes, de que a IA lê textos livres e ficheiros", async () => {
  const html = await render("pages/api_keys/list.vto", base);
  const form = html.slice(html.indexOf('id="modal_api_key"'));
  assert(form.indexOf("textos livres") < form.indexOf('name="password"'));
  const files = form.indexOf("<strong>ficheiros</strong> (atas, faturas,");
  assert(files >= 0 && files < form.indexOf('name="password"'));
  assertStringIncludes(form, 'action="/admin/c/c1/api-keys"');
});

Deno.test("keys: o nível escolhido por omissão é só leitura", async () => {
  const html = await render("pages/api_keys/list.vto", base);
  const checked = html.match(/<input type="radio" name="access"[^>]*checked[^>]*>/g) ?? [];
  assert(checked.length === 1 && checked[0].includes('value="read"'));
});

Deno.test("keys: a key só aparece na página que responde à criação", async () => {
  const created = await render("pages/api_keys/list.vto", { ...base, createdText: `Key: ${KEY}` });
  assertStringIncludes(created, KEY);
  const later = await render("pages/api_keys/list.vto", { ...base, keys: [row("k1", "active")] });
  assert(!later.includes("mague_key_"));
});

Deno.test("keys: só as ativas se podem revogar, e com confirmação", async () => {
  const html = await render("pages/api_keys/list.vto", {
    ...base,
    keys: [row("k1", "active"), row("k2", "revoked"), row("k3", "expired")],
  });
  assertStringIncludes(html, 'action="/admin/c/c1/api-keys/k1/revoke"');
  assertStringIncludes(html, "data-confirm-title");
  assert(!html.includes("/k2/revoke") && !html.includes("/k3/revoke"));
});

Deno.test("keys: com o interruptor desligado não se oferece criar", async () => {
  const html = await render("pages/api_keys/list.vto", { ...base, enabled: false });
  assert(!html.includes("modal_api_key"));
  assertStringIncludes(html, "As keys estão desligadas");
});
