// GET /v1/admin/condominiums/:cid/reports/annual-accounts?year=YYYY
//
// Dados do "Relatório de contas" que vai à assembleia ordinária: contas do ano
// e propostas de orçamento para o seguinte. Reaproveita o cálculo da execução
// (ADR 0041), o caixa de "Movimentos do ano" e o mapa de quotas do PDF do
// orçamento, para o documento dizer o mesmo que o resto do sistema.

import type { Context } from "hono";
import { sql } from "drizzle-orm";
import type { Postgres } from "$api/libs/postgres/postgres.ts";
import { requireCondominiumId } from "$api/libs/shared/require_condominium.ts";
import { type BudgetPdfPayload, loadBudgetPdfPayload } from "../budget/_pdf_payload.ts";
import { buildBudgetExecutions, type PayableRow, sum, withOffBudget } from "./_budget_execution.ts";
import {
  loadBudgetLines,
  loadBudgets,
  loadPayables,
  loadPreviousYearExpenses,
  loadQuotaUnits,
} from "./_execution_query.ts";
import { buildCashMovements, loadCashYears } from "./cash_movements.ts";

export const annualAccountsReport = async (ctx: Context, postgres: Postgres) => {
  const condominiumId = requireCondominiumId(ctx);
  const today = new Date().toISOString().slice(0, 10);
  const currentYear = Number(today.slice(0, 4));

  const [budgets, cashYears] = await Promise.all([
    loadBudgets(postgres, condominiumId),
    loadCashYears(postgres, condominiumId),
  ]);
  const approved = budgets.filter((b) => b.status === "approved");
  const availableYears = [...new Set([...approved.map((b) => Number(b.year)), ...cashYears])]
    .filter((y) => y <= currentYear)
    .sort((a, b) => b - a);

  // Prestam-se contas do último ano fechado; sem nenhum, mostra-se o corrente.
  const yearParam = ctx.req.query("year");
  const year = yearParam && /^\d{4}$/.test(yearParam)
    ? Number(yearParam)
    : (availableYears.find((y) => y < currentYear) ?? currentYear);
  const yearEnd = `${year}-12-31`;
  const asOf = yearEnd < today ? yearEnd : today;

  const years = availableYears.filter((y) => y <= year);
  const pastBudgets = approved.filter((b) => Number(b.year) <= year);
  const yearBudgets = approved.filter((b) => Number(b.year) === year);
  const principal = yearBudgets.find((b) => b.type === "principal");
  const works = yearBudgets.filter((b) => b.type === "suplementar");
  const proposed = budgets.filter((b) => Number(b.year) === year + 1 && b.type === "principal");

  const [
    lines,
    payables,
    cash,
    transfers,
    quotas,
    openPayableCents,
    debts,
    units,
    assemblyDate,
    previousYearExpenses,
  ] = await Promise.all([
    loadBudgetLines(postgres, budgets.map((b) => b.id)),
    loadPayables(postgres, condominiumId, pastBudgets.map((b) => b.id), years.map(String)),
    buildCashMovements(postgres, condominiumId, year),
    loadFcrTransfers(postgres, condominiumId, year),
    loadQuotaUnits(postgres, condominiumId, works.map((b) => b.id)),
    loadOpenPayables(postgres, condominiumId, yearEnd, asOf),
    loadDebtsByBlock(postgres, condominiumId, year, asOf),
    loadUnits(postgres, condominiumId),
    loadAssemblyDate(postgres, condominiumId, year + 1),
    loadPreviousYearExpenses(postgres, condominiumId, year, yearBudgets.map((b) => b.id)),
  ]);
  const { byBudget, offBudget } = buildBudgetExecutions(budgets, lines, payables);

  const [current, proposals] = await Promise.all([
    principal ? loadBudgetPdfPayload(postgres, condominiumId, principal.id) : null,
    Promise.all(proposed.map((b) => loadBudgetPdfPayload(postgres, condominiumId, b.id))),
  ]);

  const offBudgetOf = (y: number) =>
    offBudget.filter((e) => e.competencePeriod.startsWith(String(y)));
  const fcrOf = (cents: number, pct: number) => Math.round((cents * Number(pct)) / 100);

  const toFcr = sum(transfers.filter((t) => t.direction === "to_fcr"), (t) => t.amountCents);
  const toOrdinary = sum(
    transfers.filter((t) => t.direction === "to_ordinary"),
    (t) => t.amountCents,
  );

  return ctx.json({
    data: {
      year,
      availableYears,
      asOf,
      isClosed: yearEnd < today,
      assemblyDate,
      // Só despesa corrente: uma obra num ano tornava os anos incomparáveis.
      history: [...years].reverse().map((y) => {
        const principals = approved.filter((b) => Number(b.year) === y && b.type === "principal");
        return {
          year: y,
          spentCents: sum(principals, (b) => byBudget.get(b.id)!.actualCents) +
            sum(offBudgetOf(y), (e) => e.actualCents),
          budgetedCents: sum(principals, (b) => byBudget.get(b.id)!.budgetedCents),
          budgetTotalCents: sum(principals, (b) => {
            const { approvedCents } = byBudget.get(b.id)!;
            return approvedCents + fcrOf(approvedCents, b.fcr_percentage);
          }),
        };
      }),
      principal: principal
        ? {
          id: principal.id,
          ...withOffBudget(byBudget.get(principal.id)!, offBudgetOf(year)),
          fcrBudgetedCents: fcrOf(
            byBudget.get(principal.id)!.approvedCents,
            principal.fcr_percentage,
          ),
        }
        : null,
      // Com orçamento principal já vem nas linhas dele.
      offBudgetCents: principal ? 0 : sum(offBudgetOf(year), (e) => e.actualCents),
      ambiguousCount: sum(yearBudgets, (b) => byBudget.get(b.id)!.ambiguousCount),
      works: works.map((b) => {
        const mine = quotas.filter((q) => q.budget_id === b.id);
        const { approvedCents, fcrReinforcementCents, budgetedCents, actualCents } = byBudget
          .get(b.id)!;
        return {
          id: b.id,
          notes: b.notes,
          approvedCents,
          fcrReinforcementCents,
          budgetedCents,
          actualCents,
          issuedCents: sum(mine, (q) => Number(q.issued_cents)),
          settledCents: sum(mine, (q) => Number(q.settled_cents)),
        };
      }),
      cash: {
        opening: cash.opening,
        closing: cash.closing,
        inCents: cash.totals.inCents,
        outCents: cash.totals.outCents,
      },
      fcr: {
        openingCents: cash.opening.fcrCents,
        receivedCents: cash.totals.fcrInCents - toFcr,
        paidCents: cash.totals.fcrOutCents - toOrdinary,
        transfers,
        closingCents: cash.closing.fcrCents,
      },
      openPayableCents,
      previousYearExpenses,
      debts,
      proposals: proposals.filter((p) => p !== null).map((p) => toProposal(p, current, units)),
      suppliers: suppliersOf(payables.filter((p) => p.competence_period.startsWith(String(year)))),
    },
  });
};

interface UnitRow extends Record<string, unknown> {
  id: string;
  block: string | null;
  floor: string | null;
  door: string | null;
  unit_type: string | null;
}

/** Uma proposta, com a quota de cada fração ao lado da que paga este ano. */
function toProposal(
  { budget, quotaMap }: BudgetPdfPayload,
  current: BudgetPdfPayload | null,
  units: UnitRow[],
) {
  const currentByUnit = new Map(
    current?.quotaMap?.units.map((u) => [u.unitId, u.monthlyTotalCents]),
  );
  const proposedByUnit = new Map(quotaMap?.units.map((u) => [u.unitId, u]));
  return {
    id: budget.id,
    notes: budget.notes,
    status: budget.status,
    fcrPercentage: Number(budget.fcrPercentage),
    ordinaryCents: budget.totalAmount,
    fcrCents: budget.fcrAmount,
    lines: budget.lines.map((l) => ({
      accountCode: l.categoryCode,
      accountName: l.categoryName,
      amountCents: l.annualAmount,
    })),
    units: units.filter((u) => proposedByUnit.has(u.id)).map((u) => ({
      unitId: u.id,
      block: u.block,
      floor: u.floor,
      door: u.door,
      isCommercial: u.unit_type === "commercial",
      permillage: proposedByUnit.get(u.id)!.unitPermillage,
      currentMonthlyCents: currentByUnit.get(u.id) ?? null,
      monthlyCents: proposedByUnit.get(u.id)!.monthlyTotalCents,
      annualCents: proposedByUnit.get(u.id)!.annualTotalCents,
    })),
  };
}

function suppliersOf(payables: PayableRow[]) {
  const accounts = new Map<string, Set<string>>();
  for (const p of payables) {
    if (!p.supplier_name || p.nature === "credit") continue;
    const names = accounts.get(p.supplier_name) ?? new Set();
    if (p.account_name) names.add(p.account_name);
    accounts.set(p.supplier_name, names);
  }
  return [...accounts]
    .map(([name, names]) => ({ name, accountNames: [...names] }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt"));
}

async function loadFcrTransfers(postgres: Postgres, condominiumId: string, year: number) {
  const rows = await postgres.query((db) =>
    db.execute<
      { date: string; direction: string; amount_cents: number; budget_notes: string | null }
    >(sql`
      SELECT t.transfer_date::text AS date, t.direction, t.amount_cents, b.notes AS budget_notes
      FROM finance.fcr_transfer t
      LEFT JOIN core.budget b ON b.id = t.budget_id
      WHERE t.condominium_id = ${condominiumId}
        AND t.transfer_date >= ${`${year}-01-01`}
        AND t.transfer_date < ${`${year + 1}-01-01`}
      ORDER BY t.transfer_date, t.id
    `)
  );
  return rows.map((r) => ({
    date: r.date,
    direction: r.direction,
    amountCents: Number(r.amount_cents),
    budgetNotes: r.budget_notes,
  }));
}

/** Em aberto numa data passada: o `open_amount` gravado é o de hoje. */
const openAt = (date: string) =>
  sql`c.original_amount - COALESCE((
    SELECT SUM(s.amount) FROM finance.settlement s
    WHERE s.debit_charge_id = c.id AND s.status = 'active' AND s.settlement_date <= ${date}
  ), 0)`;

/** Faturas até ao fim do ano: uma datada para a semana já conta como despesa do ano. */
async function loadOpenPayables(
  postgres: Postgres,
  condominiumId: string,
  yearEnd: string,
  asOf: string,
) {
  const [row] = await postgres.query((db) =>
    db.execute<{ cents: number }>(sql`
      SELECT COALESCE(SUM(${openAt(asOf)}), 0)::int AS cents
      FROM finance.charge c
      WHERE c.condominium_id = ${condominiumId}
        AND c.kind = 'payable' AND c.nature = 'debit' AND c.status <> 'cancelled'
        AND c.issue_date <= ${yearEnd}
    `)
  );
  return Number(row.cents);
}

/** Quotas vencidas por bloco, nunca por fração (RGPD). Vencida = regra do ADR 0037. */
async function loadDebtsByBlock(
  postgres: Postgres,
  condominiumId: string,
  year: number,
  asOf: string,
) {
  const [condo] = await postgres.query((db) =>
    db.execute<{ cutoff: string | null }>(sql`
      SELECT LEAST(reconciled_through_date, ${asOf}::date)::text AS cutoff
      FROM core.condominium
      WHERE id = ${condominiumId} AND reconciled_through_date IS NOT NULL
    `)
  );
  if (!condo?.cutoff) return { cutoff: null, blocks: [] };
  const { cutoff } = condo;
  const rows = await postgres.query((db) =>
    db.execute<{ block: string | null; year_cents: number; previous_cents: number }>(sql`
      SELECT d.block,
             COALESCE(SUM(d.open_cents) FILTER (WHERE NOT d.is_previous), 0)::int AS year_cents,
             COALESCE(SUM(d.open_cents) FILTER (WHERE d.is_previous), 0)::int     AS previous_cents
      FROM (
        SELECT NULLIF(u.block, '') AS block,
               c.charge_type = 'opening_balance_debit'
                 OR c.competence_period < ${`${year}-01-01`} AS is_previous,
               ${openAt(cutoff)} AS open_cents
        FROM finance.charge c
        JOIN core.unit u ON u.id = c.unit_id
        WHERE c.condominium_id = ${condominiumId}
          AND c.kind = 'receivable' AND c.nature = 'debit' AND c.status <> 'cancelled'
          AND c.due_date <= ${cutoff}
      ) d
      WHERE d.open_cents > 0
      GROUP BY d.block
      ORDER BY d.block
    `)
  );
  return {
    cutoff,
    blocks: rows.map((r) => ({
      block: r.block,
      yearCents: Number(r.year_cents),
      previousCents: Number(r.previous_cents),
    })),
  };
}

function loadUnits(postgres: Postgres, condominiumId: string) {
  return postgres.query((db) =>
    db.execute<UnitRow>(sql`
      SELECT id, NULLIF(block, '') AS block, NULLIF(floor, '') AS floor,
             NULLIF(door, '') AS door, unit_type
      FROM core.unit
      WHERE condominium_id = ${condominiumId} AND deleted_at IS NULL
      ORDER BY unit_type = 'commercial', LENGTH(block), block, LENGTH(floor), floor, door,
               LENGTH(designation), designation
    `)
  );
}

async function loadAssemblyDate(postgres: Postgres, condominiumId: string, year: number) {
  const [row] = await postgres.query((db) =>
    db.execute<{ date: string }>(sql`
      SELECT (scheduled_at AT TIME ZONE 'Europe/Lisbon')::date::text AS date
      FROM core.assembly
      WHERE condominium_id = ${condominiumId}
        AND type = 'ordinary' AND deleted_at IS NULL AND status <> 'cancelled'
        AND EXTRACT(YEAR FROM scheduled_at) = ${year}
      ORDER BY scheduled_at
      LIMIT 1
    `)
  );
  return row?.date ?? null;
}
