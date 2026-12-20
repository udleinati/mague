// GET /v1/admin/condominiums/:cid/reports/budget-execution?year=YYYY
//
// "Do orçamento deste ano, quanto foi cumprido?" - cada orçamento aprovado do
// ano (principal e suplementares) rubrica a rubrica, o que se gastou fora deles
// e o caixa no início e no fim do ano.

import type { Context } from "hono";
import { sql } from "drizzle-orm";
import type { Postgres } from "$api/libs/postgres/postgres.ts";
import { requireCondominiumId } from "$api/libs/shared/require_condominium.ts";
import { buildBudgetExecutions, sum, withOffBudget } from "./_budget_execution.ts";
import {
  loadBudgetLines,
  loadBudgets,
  loadPayables,
  loadPreviousYearExpenses,
} from "./_execution_query.ts";
import { buildCashMovements, loadCashYears } from "./cash_movements.ts";

export const budgetExecutionReport = async (ctx: Context, postgres: Postgres) => {
  const condominiumId = requireCondominiumId(ctx);

  const [budgets, cashYears] = await Promise.all([
    loadBudgets(postgres, condominiumId),
    loadCashYears(postgres, condominiumId),
  ]);
  const approved = budgets.filter((b) => b.status === "approved");
  const availableYears = [...new Set([...approved.map((b) => Number(b.year)), ...cashYears])]
    .sort((a, b) => b - a);

  // O ano corrente ganha ao mais recente: em dezembro já pode haver orçamento para o seguinte.
  const currentYear = new Date().getFullYear();
  const yearParam = ctx.req.query("year");
  const year = yearParam && /^\d{4}$/.test(yearParam)
    ? Number(yearParam)
    : availableYears.includes(currentYear)
    ? currentYear
    : (availableYears[0] ?? currentYear);

  const yearBudgets = approved.filter((b) => Number(b.year) === year);

  const [lines, payables, cash, unlinkedFcr, previousYearExpenses] = await Promise.all([
    loadBudgetLines(postgres, budgets.map((b) => b.id)),
    loadPayables(postgres, condominiumId, yearBudgets.map((b) => b.id), [String(year)]),
    buildCashMovements(postgres, condominiumId, year),
    loadUnlinkedFcr(postgres, condominiumId, year),
    loadPreviousYearExpenses(postgres, condominiumId, year, yearBudgets.map((b) => b.id)),
  ]);
  const { byBudget, offBudget: outside } = buildBudgetExecutions(budgets, lines, payables);
  // Com orçamento principal, o que ficou fora dele lê-se na mesma tabela.
  const principal = yearBudgets.find((b) => b.type === "principal");
  if (principal) {
    byBudget.set(principal.id, withOffBudget(byBudget.get(principal.id)!, outside));
  }
  const offBudget = principal ? [] : outside;

  return ctx.json({
    data: {
      year,
      availableYears,
      isCurrentYear: year === currentYear,
      cash: {
        opening: cash.opening,
        closing: cash.closing,
        inCents: cash.totals.inCents,
        outCents: cash.totals.outCents,
      },
      openPayableCents: sum(payables, (p) => p.nature === "credit" ? 0 : Number(p.open_amount)),
      unlinkedFcr,
      previousYearExpenses,
      budgets: yearBudgets.map((b) => ({
        id: b.id,
        year: b.year,
        type: b.type,
        notes: b.notes,
        ...byBudget.get(b.id)!,
      })),
      offBudget: {
        grossCents: sum(offBudget, (e) => e.grossCents),
        recoveredCents: sum(offBudget, (e) => e.recoveredCents),
        actualCents: sum(offBudget, (e) => e.actualCents),
        expenses: offBudget,
      },
    },
  });
};

/** Saídas do FCR no ano que ainda não dizem que orçamento reforçam. */
async function loadUnlinkedFcr(postgres: Postgres, condominiumId: string, year: number) {
  const [row] = await postgres.query((db) =>
    db.execute<{ count: number; cents: number }>(sql`
      SELECT COUNT(*)::int AS count, COALESCE(SUM(amount_cents), 0)::int AS cents
      FROM finance.fcr_transfer
      WHERE condominium_id = ${condominiumId}
        AND direction = 'to_ordinary'
        AND budget_id IS NULL
        AND transfer_date >= ${`${year}-01-01`}
        AND transfer_date < ${`${year + 1}-01-01`}
    `)
  );
  return { count: Number(row.count), cents: Number(row.cents) };
}
