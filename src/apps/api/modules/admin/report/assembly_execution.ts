// GET /v1/admin/condominiums/:cid/reports/assembly-execution
// GET /v1/admin/condominiums/:cid/reports/assembly-execution/:assemblyId
//
// "A Ata 11 previu quanto? Já se gastou quanto? As quotas dessa Ata já
// entraram?" - lista com os agregados por Ata, detalhe com as despesas linha
// a linha e a cobrança fração a fração. O cálculo da execução é o mesmo do
// relatório anual (`_budget_execution.ts`).

import type { Context } from "hono";
import { STATUS_CODE } from "@std/http";
import type { Postgres } from "$api/libs/postgres/postgres.ts";
import { requireCondominiumId } from "$api/libs/shared/require_condominium.ts";
import { AppError } from "$api/libs/error/app_error.ts";
import {
  type AgendaRefRow,
  loadAgendaRefs,
  loadBudgetLines,
  loadBudgets,
  loadPayables,
  loadQuotaUnits,
} from "./_execution_query.ts";
import { buildBudgetExecutions, sum } from "./_budget_execution.ts";

export const assemblyExecutionReport = async (ctx: Context, postgres: Postgres) => {
  const condominiumId = requireCondominiumId(ctx);
  const assemblies = await buildAssemblies(postgres, condominiumId);
  return ctx.json({ data: { assemblies: assemblies.map(stripDetail) } });
};

export const assemblyExecutionDetail = async (ctx: Context, postgres: Postgres) => {
  const condominiumId = requireCondominiumId(ctx);
  const assemblyId = ctx.req.param("assemblyId");
  const assemblies = await buildAssemblies(postgres, condominiumId);
  const found = assemblies.find((a) => a.id === assemblyId);
  if (!found) {
    throw new AppError({
      message: "Assembleia sem orçamento aprovado (nada a executar).",
      statusCode: STATUS_CODE.NotFound,
      code: "ASSEMBLY_EXECUTION_NOT_FOUND",
    });
  }
  return ctx.json({ data: found });
};

async function buildAssemblies(postgres: Postgres, condominiumId: string) {
  const refs = await loadAgendaRefs(postgres, condominiumId);
  const budgetIds = [...new Set(refs.map((r) => r.budget_id))];
  if (budgetIds.length === 0) return [];

  const budgets = await loadBudgets(postgres, condominiumId);
  const budgetById = new Map(budgets.map((b) => [b.id, b]));
  const years = [...new Set(budgetIds.map((id) => budgetById.get(id)!.year))];

  const [lines, payables, quotaUnits] = await Promise.all([
    loadBudgetLines(postgres, budgets.map((b) => b.id)),
    loadPayables(postgres, condominiumId, budgetIds, years),
    loadQuotaUnits(postgres, condominiumId, budgetIds),
  ]);
  const { byBudget } = buildBudgetExecutions(budgets, lines, payables);

  const quotasByBudget = new Map<string, typeof quotaUnits>();
  for (const q of quotaUnits) {
    const list = quotasByBudget.get(q.budget_id) ?? [];
    list.push(q);
    quotasByBudget.set(q.budget_id, list);
  }

  const byAssembly = new Map<string, AgendaRefRow[]>();
  for (const r of refs) {
    const list = byAssembly.get(r.assembly_id) ?? [];
    list.push(r);
    byAssembly.set(r.assembly_id, list);
  }

  return [...byAssembly.values()].map((group) => {
    const head = group[0];
    const budgets = group.map((ref) => {
      const budget = budgetById.get(ref.budget_id)!;
      const units = quotasByBudget.get(ref.budget_id) ?? [];

      const issuedCents = sum(units, (u) => Number(u.issued_cents));
      const settledCents = sum(units, (u) => Number(u.settled_cents));
      const openCents = sum(units, (u) => Number(u.open_cents));

      return {
        id: budget.id,
        year: budget.year,
        type: budget.type,
        status: budget.status,
        installments: budget.installments,
        approvedAt: budget.approved_at,
        agendaItem: {
          id: ref.agenda_item_id,
          sequence: Number(ref.sequence),
          subject: ref.subject,
          approved: ref.approved,
        },
        ...byBudget.get(budget.id)!,
        quotas: {
          issuedCents,
          settledCents,
          openCents,
          collectionPct: issuedCents > 0 ? Math.round((settledCents / issuedCents) * 100) : 0,
          chargeCount: sum(units, (u) => Number(u.charge_count)),
          unitsTotal: units.length,
          unitsSettled: units.filter((u) => Number(u.open_cents) === 0).length,
          unitsPending: units.filter((u) => Number(u.open_cents) > 0).length,
          byUnit: units.map((u) => ({
            unitId: u.unit_id,
            designation: u.designation,
            chargeCount: Number(u.charge_count),
            issuedCents: Number(u.issued_cents),
            settledCents: Number(u.settled_cents),
            openCents: Number(u.open_cents),
          })),
        },
      };
    });

    return {
      id: head.assembly_id,
      type: head.assembly_type,
      minutesNumber: head.minutes_number,
      scheduledAt: head.scheduled_at,
      heldAt: head.held_at,
      status: head.assembly_status,
      budgets,
      totals: {
        budgetedCents: sum(budgets, (b) => b.budgetedCents),
        actualCents: sum(budgets, (b) => b.actualCents),
        issuedCents: sum(budgets, (b) => b.quotas.issuedCents),
        settledCents: sum(budgets, (b) => b.quotas.settledCents),
        openCents: sum(budgets, (b) => b.quotas.openCents),
        ambiguousCount: sum(budgets, (b) => b.ambiguousCount),
      },
    };
  });
}

type AssemblyExecution = Awaited<ReturnType<typeof buildAssemblies>>[number];

/** A lista não carrega o detalhe linha a linha - só os agregados. */
function stripDetail(a: AssemblyExecution) {
  return {
    ...a,
    budgets: a.budgets.map((b) => {
      const { expenses: _expenses, lines: _lines, quotas, ...rest } = b;
      const { byUnit: _byUnit, ...quotaRest } = quotas;
      return { ...rest, quotas: quotaRest };
    }),
  };
}
