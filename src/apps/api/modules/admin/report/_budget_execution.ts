// Execução de um orçamento: previsto, gasto e desvio por rubrica. Pura (sem BD)
// e partilhada por "Execução do orçamento" e "Execução por Ata", para as duas
// páginas darem sempre o mesmo número. Regras no ADR 0041.

import {
  buildAccountClaims,
  type ExpenseSource,
  imputePayable,
  isAmbiguousAccount,
} from "./_impute.ts";

export interface BudgetRow extends Record<string, unknown> {
  id: string;
  year: string;
  type: string;
  status: string;
  notes: string | null;
  installments: number | null;
  fcr_percentage: number;
  approved_at: string | null;
  /** Soma das transferências FCR -> ordinária ligadas a este orçamento. */
  fcr_reinforcement_cents: number;
}

export interface BudgetLineRow extends Record<string, unknown> {
  budget_id: string;
  account_id: string;
  account_code: string;
  account_name: string;
  annual_amount: number;
}

export interface PayableRow extends Record<string, unknown> {
  id: string;
  code: string | null;
  description: string;
  invoice_number: string | null;
  nature: string;
  account_id: string | null;
  account_code: string | null;
  account_name: string | null;
  budget_id: string | null;
  competence_period: string;
  due_date: string | null;
  status: string;
  original_amount: number;
  settled_amount: number;
  open_amount: number;
  /** Refaturado a frações (não cancelado). */
  refactured_cents: number;
  /** Devolvido pelo fornecedor e ligado a esta despesa. */
  refunded_cents: number;
  supplier_name: string | null;
}

/** `account` = rubrica aprovada; `fcr` = reforço por repartir; `tagged` = etiquetadas noutra
 *  rubrica; `unplanned` = gasto numa rubrica que o orçamento não prevê. */
export type LineKind = "account" | "fcr" | "tagged" | "unplanned";

const FCR_LINE = "fcr";
const TAGGED_LINE = "tagged";

export function formatExpense(p: PayableRow, source: ExpenseSource | null, lineKey: string | null) {
  const original = Number(p.original_amount);
  const isCredit = p.nature === "credit";
  const grossCents = isCredit ? 0 : original;
  const recoveredCents = isCredit
    ? original
    : Number(p.refactured_cents) + Number(p.refunded_cents);
  return {
    id: p.id,
    code: p.code,
    description: p.description,
    invoiceNumber: p.invoice_number,
    accountCode: p.account_code,
    accountName: p.account_name,
    supplierName: p.supplier_name,
    competencePeriod: p.competence_period,
    dueDate: p.due_date,
    status: p.status,
    originalAmountCents: original,
    settledAmountCents: Number(p.settled_amount),
    openAmountCents: isCredit ? 0 : Number(p.open_amount),
    grossCents,
    recoveredCents,
    actualCents: grossCents - recoveredCents,
    source,
    lineKey,
  };
}

export type ExecutionExpense = ReturnType<typeof formatExpense>;

export function buildBudgetExecutions(
  budgets: BudgetRow[],
  lines: BudgetLineRow[],
  payables: PayableRow[],
) {
  // Só um orçamento aprovado recebe despesa, por etiqueta ou por inferência.
  const approvedIds = new Set(budgets.filter((b) => b.status === "approved").map((b) => b.id));
  const claims = buildAccountClaims(
    lines.filter((l) => approvedIds.has(l.budget_id)),
    new Map(budgets.map((b) => [b.id, b.year])),
  );
  const lineAccounts = new Set(lines.map((l) => `${l.budget_id}:${l.account_id}`));

  const expensesByBudget = new Map<string, ExecutionExpense[]>();
  const offBudget: ExecutionExpense[] = [];
  for (const p of payables) {
    const hits = imputePayable(p, claims, approvedIds);
    if (hits.length === 0) offBudget.push(formatExpense(p, null, null));
    for (const { budgetId, source } of hits) {
      const lineKey = lineAccounts.has(`${budgetId}:${p.account_id}`) ? p.account_id : TAGGED_LINE;
      const list = expensesByBudget.get(budgetId) ?? [];
      list.push(formatExpense(p, source, lineKey));
      expensesByBudget.set(budgetId, list);
    }
  }

  const byBudget = new Map(budgets.map((b) => {
    const expenses = expensesByBudget.get(b.id) ?? [];
    const counted = expenses.filter((e) => e.source !== "ambiguous");
    const ambiguous = expenses.filter((e) => e.source === "ambiguous");

    const budgetLines = lines.filter((l) => l.budget_id === b.id);
    const fcrReinforcementCents = Number(b.fcr_reinforcement_cents);
    // Com uma só rubrica o reforço é dela; com várias, repartir era inventar.
    const fcrOnLine = budgetLines.length === 1 ? fcrReinforcementCents : 0;

    const toLine = (
      key: string,
      kind: LineKind,
      account: { code: string; name: string },
      approvedCents: number,
      fcrCents: number,
      isAmbiguous = false,
    ) => {
      const mine = counted.filter((e) => e.lineKey === key);
      return {
        key,
        kind,
        accountCode: account.code,
        accountName: account.name,
        approvedCents,
        fcrCents,
        ...totals(approvedCents + fcrCents, mine),
        chargeCount: mine.length,
        ambiguous: isAmbiguous,
      };
    };

    const lineRows = budgetLines.map((l) =>
      toLine(
        l.account_id,
        "account",
        { code: l.account_code, name: l.account_name },
        Number(l.annual_amount),
        fcrOnLine,
        isAmbiguousAccount(claims, l.account_id, b.year),
      )
    );
    if (fcrReinforcementCents !== fcrOnLine) {
      lineRows.push(
        toLine(FCR_LINE, "fcr", { code: "", name: "Reforço do FCR" }, 0, fcrReinforcementCents),
      );
    }
    if (counted.some((e) => e.lineKey === TAGGED_LINE)) {
      lineRows.push(
        toLine(TAGGED_LINE, "tagged", { code: "", name: "Etiquetadas noutra rubrica" }, 0, 0),
      );
    }

    const approvedCents = sum(budgetLines, (l) => Number(l.annual_amount));
    return [b.id, {
      approvedCents,
      fcrReinforcementCents,
      ...totals(approvedCents + fcrReinforcementCents, counted),
      taggedCents: sum(expenses.filter((e) => e.source === "tagged"), (e) => e.actualCents),
      inferredCents: sum(expenses.filter((e) => e.source === "inferred"), (e) => e.actualCents),
      ambiguousCents: sum(ambiguous, (e) => e.actualCents),
      ambiguousCount: ambiguous.length,
      openPayableCents: sum(counted, (e) => e.openAmountCents),
      lines: lineRows,
      expenses,
    }];
  }));

  return { byBudget, offBudget };
}

export type BudgetExecution = ReturnType<typeof buildBudgetExecutions>["byBudget"] extends
  Map<string, infer T> ? T : never;

/**
 * Junta ao orçamento principal do ano o que se gastou fora dele: uma linha por
 * rubrica, sem previsto. As linhas continuam a somar o total.
 */
export function withOffBudget(
  execution: BudgetExecution,
  offBudget: ExecutionExpense[],
): BudgetExecution {
  const unplanned = new Map<string, ExecutionExpense[]>();
  for (const e of offBudget) {
    const lineKey = `unplanned-${e.accountCode ?? "none"}`;
    unplanned.set(lineKey, [...(unplanned.get(lineKey) ?? []), { ...e, lineKey }]);
  }
  const lines = [...unplanned].map(([key, mine]) => ({
    key,
    kind: "unplanned" as LineKind,
    accountCode: mine[0].accountCode ?? "",
    accountName: mine[0].accountName ?? "Sem rubrica",
    approvedCents: 0,
    fcrCents: 0,
    ...totals(0, mine),
    chargeCount: mine.length,
    ambiguous: false,
  }));

  const expenses = [...execution.expenses, ...[...unplanned.values()].flat()];
  const counted = expenses.filter((e) => e.source !== "ambiguous");
  return {
    ...execution,
    ...totals(execution.budgetedCents, counted),
    openPayableCents: sum(counted, (e) => e.openAmountCents),
    // Por código, como o plano de contas; sem código ("Sem rubrica") no fim.
    lines: [...execution.lines, ...lines].sort((a, b) =>
      Number(!a.accountCode) - Number(!b.accountCode) || a.accountCode.localeCompare(b.accountCode)
    ),
    expenses,
  };
}

function totals(budgetedCents: number, expenses: ExecutionExpense[]) {
  const actualCents = sum(expenses, (e) => e.actualCents);
  return {
    budgetedCents,
    grossCents: sum(expenses, (e) => e.grossCents),
    recoveredCents: sum(expenses, (e) => e.recoveredCents),
    actualCents,
    varianceCents: budgetedCents - actualCents,
    executionPct: budgetedCents > 0 ? Math.round((actualCents / budgetedCents) * 100) : 0,
  };
}

export function sum<T>(rows: T[], pick: (row: T) => number): number {
  return rows.reduce((acc, row) => acc + pick(row), 0);
}
