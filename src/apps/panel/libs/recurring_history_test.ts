// O histórico serve para comparar faturas mês a mês: canceladas fora, e o que foi
// refaturado a separar a fatura do que ficou no condomínio.

import { assertEquals } from "@std/assert";
import { render } from "../render.ts";
import { buildRecurringHistory } from "./recurring_history.ts";

const month = (competencePeriod: string, originalAmount: number, over = {}) => ({
  id: `ch_${competencePeriod}`,
  status: "paid" as const,
  competencePeriod,
  originalAmount,
  recoveredAmount: 0,
  ...over,
});

Deno.test("histórico: mais recente primeiro, por ano, e a cancelada não conta", () => {
  const h = buildRecurringHistory([
    month("2025-12", 10000),
    month("2026-02", 30000, { recoveredAmount: 10000 }),
    month("2026-01", 20000),
    { ...month("2026-03", 90000), status: "cancelled" },
  ]);
  assertEquals(h.count, 3);
  assertEquals(h.averageCents, 20000);
  assertEquals(h.lowest?.competencePeriod, "2025-12");
  assertEquals(h.highest?.competencePeriod, "2026-02");
  assertEquals(h.years.map((y) => [y.year, y.totalCents, y.netCents]), [
    ["2026", 50000, 40000],
    ["2025", 10000, 10000],
  ]);
  assertEquals(h.years[0].rows.map((r) => [r.competencePeriod, r.barPct, r.netPct]), [
    ["2026-02", "100.0", "66.7"],
    ["2026-01", "66.7", "100.0"],
  ]);
});

const renderHistory = (charges: ReturnType<typeof month>[]) =>
  render("pages/recurring/_history.vto", {
    currentCondominiumId: "c1",
    name: "Eletricidade",
    currentChargeId: "ch_2026-01",
    history: buildRecurringHistory(charges),
  });

Deno.test("histórico: cada mês abre a sua despesa e o mês de partida vem destacado", async () => {
  const html = await renderHistory([month("2026-01", 20000), month("2026-02", 30000)]);
  assertEquals(html.includes("/admin/c/c1/charges/ch_2026-02"), true);
  const current = html.slice(html.indexOf('aria-current="true"'));
  assertEquals(current.indexOf("ch_2026-01") > 0, true);
  // Sem nada refaturado, a segunda coluna só repetia a primeira.
  assertEquals(html.includes("do condomínio"), false);
});

Deno.test("histórico: template que ainda não gerou nada diz isso", async () => {
  assertEquals((await renderHistory([])).includes("Ainda não foi gerado nenhum mês"), true);
});
