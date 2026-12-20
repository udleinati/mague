// `window.normalizeSearch` (layouts/admin.vto) serve todas as pesquisas do painel.
// Corre-se a função real do template, para o teste falhar se ela mudar.

import { assert, assertEquals } from "@std/assert";
import { walk } from "@std/fs";

const TEMPLATES = new URL("./templates/", import.meta.url);
const layout = await Deno.readTextFile(new URL("layouts/admin.vto", TEMPLATES));
const source = layout.match(/window\.normalizeSearch = (function[\s\S]*?\n {4}\});/)![1];
const normalizeSearch = new Function(`return ${source}`)() as (s: unknown) => string;

const finds = (query: string, text: string) =>
  normalizeSearch(text).includes(normalizeSearch(query));

Deno.test("pesquisa: a fração encontra-se com ou sem '-' e 'º'", () => {
  const unit = "AD\n  - Bloco 2 - 1º B";
  for (const q of ["Bloco 2 1 B", "Bloco 2 - 1º B", "bloco 2 1ºb", "2 - 1", " 1° b "]) {
    assert(finds(q, unit), q);
  }
  assert(!finds("Bloco 2 1 B", "AE - Bloco 2 - 1º C"));
  assert(!finds("Bloco 2 1 B", "AZ - Bloco 2 - 11º B"));
});

Deno.test("pesquisa: o que já se encontrava continua a encontrar-se", () => {
  assert(finds("joao", "João Silva"));
  assert(finds("2026-10", "Eletricidade 2026-10-02"));
  assert(finds("1.234,56", "1.234,56 €"));
  assertEquals(normalizeSearch(null), "");
});

Deno.test("pesquisa: nenhum template traz a sua própria normalização", async () => {
  // Duas cópias tinham ficado para trás e não encontravam o mesmo que as outras.
  const own: string[] = [];
  for await (const f of walk(TEMPLATES, { exts: [".vto"] })) {
    if ((await Deno.readTextFile(f.path)).includes('.normalize("NFD")')) own.push(f.name);
  }
  assertEquals(own, ["admin.vto"]);
});
