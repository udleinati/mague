// Relatório de contas para a assembleia ordinária: um documento A4 que se lê no
// browser e se guarda em PDF pela impressão. Os números vêm da API; textos,
// fotos e anos anteriores ao sistema ficam guardados no browser de quem escreve.

import { render } from "$panel/render.ts";
import { client } from "$panel/client.ts";
import { currentCondominiumId } from "$panel/context.ts";
import { requireCurrentCondominium } from "$panel/condominium.ts";
import type {
  AnnualAccountsProposal,
  AnnualAccountsReport,
  PreviousYearExpense,
} from "$shared/client/admin/report.ts";
import { formatMoney } from "$shared/format/mod.ts";

// Só se comenta um desvio que se note: 10% da rubrica e pelo menos 100 €.
const COMMENT_MIN_PCT = 10;
const COMMENT_MIN_CENTS = 100_00;
const TOP_EXPENSES = 5;

export async function annualAccountsReport(query: { year?: string }) {
  const [{ data }, condominium] = await Promise.all([
    client.admin.annualAccountsReport(query.year ? { year: query.year } : undefined),
    requireCurrentCondominium(),
  ]);
  return await render(
    "pages/reports/annual_accounts.vto",
    annualAccountsView(data, condominium, currentCondominiumId()),
  );
}

export function annualAccountsView(
  report: AnnualAccountsReport,
  condominium: { name: string; email?: string | null },
  condominiumId: string,
) {
  const { year, principal } = report;
  const spentCents = (principal?.actualCents ?? 0) + report.offBudgetCents;
  const budgetedCents = principal?.budgetedCents ?? 0;
  const lines = (principal?.lines ?? []).map((l) => ({
    ...l,
    deviation: deviation(l.actualCents, l.budgetedCents),
    isUnplanned: l.kind === "unplanned",
    isOver: l.kind !== "unplanned" && l.actualCents > l.budgetedCents,
  }));
  const proposals = report.proposals.map((p, i) => ({
    ...p,
    label: p.notes?.trim() || `Proposta ${i + 1}`,
    totalCents: p.ordinaryCents + p.fcrCents,
    deviation: deviation(p.ordinaryCents, spentCents),
    rows: proposalRows(report, p),
    monthlyCents: p.units.reduce((acc, u) => acc + u.monthlyCents, 0),
    annualCents: p.units.reduce((acc, u) => acc + u.annualCents, 0),
  }));
  const previousYears = groupPreviousYears(report.previousYearExpenses);
  const documentTitle = `Relatório de contas de ${year}` +
    (proposals.length > 0 ? ` e proposta de orçamento para ${year + 1}` : "");

  return {
    title: documentTitle,
    section: "report_annual_accounts",
    report,
    condominium,
    documentTitle,
    // Espaço fixo: no papel o "€" não pode ficar sozinho na linha de baixo.
    money: (cents: number) => formatMoney(cents).replace(" ", "\u00a0"),
    amount,
    signedAmount: (cents: number) => `${cents > 0 ? "+" : ""}${amount(cents)}`,
    lines,
    spentCents,
    budgetedCents,
    spentDeviation: deviation(spentCents, budgetedCents),
    comments: lines
      .filter((l) =>
        Math.abs(l.varianceCents) >= COMMENT_MIN_CENTS &&
        Math.abs(l.varianceCents) * 100 >= l.budgetedCents * COMMENT_MIN_PCT
      )
      .map((l) => ({
        ...l,
        topExpenses: principal!.expenses
          .filter((e) => e.lineKey === l.key && e.actualCents > 0)
          .sort((a, b) => b.actualCents - a.actualCents)
          .slice(0, TOP_EXPENSES),
      })),
    proposals,
    previousYears,
    previousYearCents: previousYears.reduce((acc, e) => acc + e.paidCents, 0),
    debtTotalCents: report.debts.blocks.reduce(
      (acc, b) => acc + b.yearCents + b.previousCents,
      0,
    ),
    printHeader: cssString(`${documentTitle}\n${condominium.name}`),
    printFooter: cssString(
      "Administração" + (condominium.email ? ` · ${condominium.email}` : ""),
    ),
    pageData: scriptJson({
      condominiumId,
      year,
      history: report.history,
      proposals: proposals.map((p) => ({ label: p.label, totalCents: p.totalCents })),
    }),
  };
}

/** Junta as partes da mesma conta: no papel interessa o que se pagou, não em quantas vezes. */
function groupPreviousYears(expenses: PreviousYearExpense[]) {
  const groups = new Map<string, PreviousYearExpense>();
  for (const e of expenses) {
    const key = JSON.stringify([e.accountName, e.supplierName, e.competencePeriod]);
    const paidCents = (groups.get(key)?.paidCents ?? 0) + e.paidCents;
    groups.set(key, { ...e, paidCents });
  }
  return [...groups.values()];
}

/** Rubricas do ano e da proposta lado a lado: uma que desaparece também é informação. */
function proposalRows(report: AnnualAccountsReport, proposal: AnnualAccountsProposal) {
  const rows = new Map<string, { code: string; name: string; spent: number; proposed: number }>();
  for (const l of report.principal?.lines ?? []) {
    rows.set(l.accountCode || l.key, {
      code: l.accountCode,
      name: l.accountName,
      spent: l.actualCents,
      proposed: 0,
    });
  }
  for (const l of proposal.lines) {
    const code = l.accountCode ?? "";
    const row = rows.get(code) ?? { code, name: l.accountName ?? "", spent: 0, proposed: 0 };
    rows.set(code, { ...row, proposed: row.proposed + l.amountCents });
  }
  return [...rows.values()]
    .sort((a, b) => Number(!a.code) - Number(!b.code) || a.code.localeCompare(b.code))
    .map((r) => ({ ...r, deviation: deviation(r.proposed, r.spent) }));
}

/** "+13,8%" acima da base, "-7,2%" abaixo; "-" quando não há base para comparar. */
function deviation(cents: number, baseCents: number): string {
  if (baseCents <= 0) return "-";
  const pct = ((cents - baseCents) / baseCents) * 100;
  const text = Math.abs(pct).toFixed(1).replace(".", ",");
  if (text === "0,0") return "0,0%";
  return `${pct > 0 ? "+" : "-"}${text}%`;
}

/** Valor sem "€": a unidade está no cabeçalho da coluna. */
function amount(cents: number): string {
  return formatMoney(cents).replace(/\s*€$/, "");
}

/** String CSS segura para `content:` das margens de impressão. */
function cssString(text: string): string {
  return `"${text.replace(/["\\<>\n]/g, (c) => `\\${c.codePointAt(0)!.toString(16)} `)}"`;
}

function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}
