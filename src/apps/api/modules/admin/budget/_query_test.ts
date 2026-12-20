// O portal reutiliza os handlers do admin: sem o `scope`, um condómino lia rascunhos
// de orçamento chamando a API diretamente.

import { assertEquals } from "@std/assert";
import { PgDialect } from "drizzle/pg-core";
import { budgetDetailWhere, budgetListWhere, budgetQuotaMapWhere } from "./_query.ts";

const params = (where: Parameters<PgDialect["sqlToQuery"]>[0]) =>
  new PgDialect().sqlToQuery(where).params;

Deno.test("orçamentos no portal: só aprovados, na lista, no detalhe e no mapa de quotas", () => {
  assertEquals(params(budgetListWhere("co_1", "public")), ["co_1", "approved"]);
  assertEquals(params(budgetDetailWhere("b_1", "co_1", "public")), ["b_1", "co_1", "approved"]);
  assertEquals(params(budgetQuotaMapWhere("b_1", "co_1", "public")), ["b_1", "co_1", "approved"]);
});

Deno.test("orçamentos na administração: todos os estados", () => {
  assertEquals(params(budgetListWhere("co_1", "all")), ["co_1"]);
  assertEquals(params(budgetDetailWhere("b_1", "co_1", "all")), ["b_1", "co_1"]);
  assertEquals(params(budgetQuotaMapWhere("b_1", "co_1", "all")), ["b_1", "co_1"]);
});
