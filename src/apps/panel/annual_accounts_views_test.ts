// Relatório de contas: o documento que vai para todos os condóminos. Os testes
// fixam o que não pode sair errado no papel. Render puro, sem BD/API.

import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import type { AnnualAccountsReport, BudgetExecutionLine } from "$shared/client/admin/report.ts";
import { annualAccountsView } from "./controllers/annual_accounts.ts";
import { render } from "./render.ts";

const line = (over: Partial<BudgetExecutionLine>): BudgetExecutionLine => ({
  key: "acc-obras",
  kind: "account",
  accountCode: "62262",
  accountName: "Manutenção geral",
  approvedCents: 100000,
  fcrCents: 0,
  budgetedCents: 100000,
  grossCents: 150000,
  recoveredCents: 0,
  actualCents: 150000,
  varianceCents: -50000,
  executionPct: 150,
  chargeCount: 1,
  ambiguous: false,
  ...over,
});

const report = (over: Partial<AnnualAccountsReport> = {}): AnnualAccountsReport => ({
  year: 2025,
  availableYears: [2025],
  asOf: "2025-12-31",
  isClosed: true,
  assemblyDate: "2026-03-26",
  history: [{ year: 2025, spentCents: 155000, budgetedCents: 100000, budgetTotalCents: 110000 }],
  principal: {
    id: "p1",
    approvedCents: 100000,
    fcrReinforcementCents: 0,
    budgetedCents: 100000,
    grossCents: 150000,
    recoveredCents: 0,
    actualCents: 150000,
    varianceCents: -50000,
    executionPct: 150,
    taggedCents: 0,
    inferredCents: 150000,
    ambiguousCents: 0,
    ambiguousCount: 0,
    openPayableCents: 0,
    fcrBudgetedCents: 10000,
    lines: [line({})],
    expenses: [{
      id: "e1",
      code: "D0001",
      description: "Reparação na fração 9Z",
      invoiceNumber: null,
      accountCode: "62262",
      accountName: "Manutenção geral",
      supplierName: "Fornecedor X",
      competencePeriod: "2025-03-01",
      dueDate: null,
      status: "paid",
      originalAmountCents: 150000,
      settledAmountCents: 150000,
      openAmountCents: 0,
      grossCents: 150000,
      recoveredCents: 0,
      actualCents: 150000,
      source: "inferred",
      lineKey: "acc-obras",
    }],
  },
  offBudgetCents: 5000,
  ambiguousCount: 0,
  works: [],
  cash: {
    opening: { ordinaryCents: 20000, fcrCents: 30000, totalCents: 50000, openedOn: null },
    closing: { ordinaryCents: 25000, fcrCents: 40000, totalCents: 65000 },
    inCents: 170000,
    outCents: 155000,
  },
  fcr: {
    openingCents: 30000,
    receivedCents: 10000,
    paidCents: 0,
    transfers: [],
    closingCents: 40000,
  },
  openPayableCents: 8000,
  previousYearExpenses: [],
  debts: { cutoff: "2025-12-31", blocks: [{ block: "1", yearCents: 3000, previousCents: 1000 }] },
  proposals: [],
  suppliers: [],
  ...over,
});

const proposal = {
  id: "b26",
  notes: "Opção A",
  status: "draft",
  fcrPercentage: 10,
  ordinaryCents: 120000,
  fcrCents: 12000,
  lines: [{ accountCode: "6241", accountName: "Eletricidade", amountCents: 120000 }],
  units: [{
    unitId: "u1",
    block: "1",
    floor: "2",
    door: "A",
    isCommercial: false,
    permillage: 1000,
    currentMonthlyCents: 9000,
    monthlyCents: 11000,
    annualCents: 132000,
  }],
};

const view = (over: Partial<AnnualAccountsReport> = {}, name = "Condomínio Teste") =>
  annualAccountsView(report(over), { name, email: "adm@example.com" }, "c1");
const html = (over: Partial<AnnualAccountsReport> = {}, name?: string) =>
  render("pages/reports/annual_accounts.vto", view(over, name));
/** O que sobra na impressão: sem os blocos de ajuda que só existem no ecrã. */
const printed = (page: string) =>
  page.replace(/<div class="helper">[\s\S]*?<\/div>/g, "")
    .replace(/<section class="sheet screen-only">[\s\S]*?<\/section>/g, "");

Deno.test("relatório de contas - descrição de despesa ajuda a escrever mas não vai para o papel", async () => {
  // As descrições identificam frações; o documento é entregue a todos.
  const page = await html();
  assertStringIncludes(page, "Reparação na fração 9Z");
  assert(!printed(page).includes("fração 9Z"));
});

Deno.test("relatório de contas - gasto acima do orçamento é desvio positivo e soma o que não tinha rubrica", () => {
  const v = view();
  assertEquals(v.lines[0].deviation, "+50,0%");
  assertEquals(v.spentCents, 155000);
  assertEquals(v.spentDeviation, "+55,0%");
});

Deno.test("relatório de contas - só pede explicação de desvios que se notem", () => {
  const small = line({ key: "a", actualCents: 109000, varianceCents: -9000 });
  const pennies = line({
    key: "b",
    budgetedCents: 5000,
    actualCents: 9000,
    varianceCents: -4000,
  });
  const under = line({ key: "c", actualCents: 0, varianceCents: 100000 });
  const unplanned = line({
    key: "d",
    kind: "unplanned",
    budgetedCents: 0,
    actualCents: 20000,
    varianceCents: -20000,
  });
  const base = report();
  const v = view({
    principal: { ...base.principal!, lines: [small, pennies, under, unplanned] },
  });
  assertEquals(v.comments.map((l) => l.key), ["c", "d"]);
  assertEquals(v.lines.filter((l) => l.isOver).map((l) => l.key), ["a", "b"]);
});

Deno.test("relatório de contas - rubrica fora do orçamento não aparece com 0,00 previsto", async () => {
  // "0,00" lia-se como uma verba aprovada a zero; a assembleia nunca a votou.
  const base = report();
  const page = printed(
    await html({
      principal: {
        ...base.principal!,
        lines: [line({
          accountCode: "62267",
          accountName: "Bombas",
          kind: "unplanned",
          budgetedCents: 0,
          actualCents: 20000,
          varianceCents: -20000,
        })],
      },
    }),
  );
  assertStringIncludes(
    page.replace(/\s+/g, " "),
    '<td>Bombas</td> <td class="num">-</td><td class="num">200,00</td> <td class="num ">-</td>',
  );
  assertStringIncludes(page, "Fora do orçamento, despesas");
});

Deno.test("relatório de contas - sem propostas o título não promete um orçamento", async () => {
  const page = await html();
  assertStringIncludes(page, "<title>Relatório de contas de 2025 - Condomínio Teste</title>");
  assertStringIncludes(page, "Ainda não há orçamentos de 2026");
  assert(!printed(page).includes("roposta de orçamento"));
});

Deno.test("relatório de contas - proposta mostra rubricas que desaparecem e a subida da quota", async () => {
  const v = view({ proposals: [proposal] });
  assertEquals(v.proposals[0].rows.map((r) => [r.code, r.spent, r.proposed, r.deviation]), [
    ["62262", 150000, 0, "-100,0%"],
    ["6241", 0, 120000, "-"],
  ]);
  const page = await html({ proposals: [proposal] });
  assertStringIncludes(page, "e proposta de orçamento para 2026");
  assertStringIncludes(page, "+20,00");
});

Deno.test("relatório de contas - dívidas por bloco; sem conciliação não diz que não há", async () => {
  assertStringIncludes(await html(), "Bloco 1");
  const unknown = await html({ debts: { cutoff: null, blocks: [] } });
  assert(!unknown.includes("Não existem quotas vencidas"));
  assertStringIncludes(unknown, "Sem data de conciliação bancária");
});

Deno.test("relatório de contas - nome do condomínio não escapa do CSS nem do script", async () => {
  const page = await html(
    { proposals: [{ ...proposal, notes: "</script><b>x" }] },
    `A"; } </style><script>alert(1)</script>`,
  );
  assert(!page.includes("<script>alert(1)"));
  assert(!page.includes("</script><b>x"));
});

Deno.test("relatório de contas - paga este ano mas de outro: explica os pagamentos, sem mexer no gasto", async () => {
  // Sem isto a assembleia vê sair dinheiro que nenhuma rubrica do ano explica.
  const part = {
    id: "prev1",
    code: "D0002",
    description: "Limpeza da fração 9Z",
    accountName: "Limpeza",
    supplierName: "Fornecedor Y",
    competencePeriod: "2024-12-01",
    paidOn: "2025-01-06",
    paidCents: 12000,
  };
  const previousYearExpenses = [part, { ...part, id: "prev2", paidCents: 345 }];
  const page = printed(await html({ previousYearExpenses })).replaceAll("\u00a0", " ");
  // Uma conta paga em duas vezes lê-se como uma só.
  assertStringIncludes(page, "Limpeza, Fornecedor Y (Dez/2024): 123,45 €");
  assertStringIncludes(page, "Inclui 123,45 € de despesas de anos anteriores, pagas em 2025");
  assertStringIncludes(page, "Não inclui 123,45 € de despesas de anos anteriores");
  // A descrição pode identificar uma fração: fica só a rubrica.
  assert(!page.includes("fração 9Z"));
  assertEquals(view({ previousYearExpenses }).spentCents, view().spentCents);
  assert(!(await html()).includes("de anos anteriores, pagas"));
});
