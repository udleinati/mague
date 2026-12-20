// Série mensal de uma despesa recorrente, pronta para o popup de histórico.

import type { Charge } from "$shared/client/mod.ts";

type HistoryCharge = Pick<
  Charge,
  "id" | "status" | "competencePeriod" | "originalAmount" | "recoveredAmount"
>;

export function buildRecurringHistory(charges: HistoryCharge[]) {
  const active = charges
    .filter((c) => c.status !== "cancelled" && c.competencePeriod)
    .sort((a, b) => b.competencePeriod!.localeCompare(a.competencePeriod!));
  const byAmount = [...active].sort((a, b) => a.originalAmount - b.originalAmount);
  const highest = byAmount.at(-1) ?? null;

  const rows = active.map((c) => {
    const netCents = c.originalAmount - (c.recoveredAmount ?? 0);
    return {
      ...c,
      netCents,
      // Strings: o Vento imprime o número 0 como vazio e partia o `width`.
      barPct: pct(c.originalAmount, highest!.originalAmount),
      netPct: pct(netCents, c.originalAmount),
    };
  });

  const years = [...Map.groupBy(rows, (r) => r.competencePeriod!.slice(0, 4))]
    .map(([year, yearRows]) => ({
      year,
      rows: yearRows,
      totalCents: yearRows.reduce((s, r) => s + r.originalAmount, 0),
      netCents: yearRows.reduce((s, r) => s + r.netCents, 0),
    }));

  return {
    count: rows.length,
    averageCents: rows.length
      ? Math.round(rows.reduce((s, r) => s + r.originalAmount, 0) / rows.length)
      : 0,
    lowest: byAmount[0] ?? null,
    highest,
    hasRecovered: rows.some((r) => r.netCents !== r.originalAmount),
    years,
  };
}

const pct = (part: number, whole: number): string =>
  whole > 0 ? (Math.max(0, part) * 100 / whole).toFixed(1) : "0";
