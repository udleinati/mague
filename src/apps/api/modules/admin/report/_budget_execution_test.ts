// Este cálculo é o "cumprido / não cumprido" que vai à assembleia. Cada teste
// fixa uma regra que, se mudar, muda o desvio de uma rubrica.
//
// Correr: deno test --allow-env src/apps/api/modules/admin/report/_budget_execution_test.ts

import { assertEquals } from "@std/assert";
import {
  type BudgetLineRow,
  type BudgetRow,
  buildBudgetExecutions,
  type PayableRow,
  withOffBudget,
} from "./_budget_execution.ts";

const budget = (over: Partial<BudgetRow> = {}): BudgetRow => ({
  id: "principal26",
  year: "2026",
  type: "principal",
  status: "approved",
  notes: null,
  installments: null,
  fcr_percentage: 10,
  approved_at: null,
  fcr_reinforcement_cents: 0,
  ...over,
});

const line = (budgetId: string, accountId: string, amount: number): BudgetLineRow => ({
  budget_id: budgetId,
  account_id: accountId,
  account_code: accountId,
  account_name: accountId,
  annual_amount: amount,
});

const payable = (over: Partial<PayableRow> = {}): PayableRow => ({
  id: crypto.randomUUID(),
  code: "D1",
  description: "Fatura",
  invoice_number: null,
  nature: "debit",
  account_id: "luz",
  account_code: "luz",
  account_name: "luz",
  budget_id: null,
  competence_period: "2026-03-01",
  due_date: null,
  status: "paid",
  original_amount: 10000,
  settled_amount: 10000,
  open_amount: 0,
  refactured_cents: 0,
  refunded_cents: 0,
  supplier_name: null,
  ...over,
});

const PRINCIPAL = [line("principal26", "luz", 60000), line("principal26", "limpeza", 40000)];

Deno.test("o que foi refaturado às frações não é gasto do condomínio", () => {
  // A fatura foi de 100 € mas 30 € são de uma fração que os paga: o orçamento
  // só suportou 70 €. Sem isto a rubrica parecia mais gasta do que foi.
  const { byBudget } = buildBudgetExecutions([budget()], PRINCIPAL, [
    payable({ refactured_cents: 3000 }),
  ]);
  const luz = byBudget.get("principal26")!.lines[0];
  assertEquals(luz.grossCents, 10000);
  assertEquals(luz.recoveredCents, 3000);
  assertEquals(luz.actualCents, 7000);
  assertEquals(luz.varianceCents, 53000);
});

Deno.test("devolução do fornecedor abate na despesa de origem", () => {
  // A devolução é uma payable a crédito. Somada como despesa, 20 € devolvidos
  // faziam o gasto subir 20 € em vez de descer.
  const { byBudget } = buildBudgetExecutions([budget()], PRINCIPAL, [
    payable({ refunded_cents: 2000 }),
  ]);
  assertEquals(byBudget.get("principal26")!.actualCents, 8000);
});

Deno.test("devolução sem despesa de origem abate na sua rubrica", () => {
  // O estorno pode ser registado sem apontar a fatura. O dinheiro voltou na
  // mesma: tem de descer o gasto da rubrica, não desaparecer.
  const { byBudget } = buildBudgetExecutions([budget()], PRINCIPAL, [
    payable(),
    payable({ nature: "credit", original_amount: 2500, settled_amount: 2500 }),
  ]);
  const luz = byBudget.get("principal26")!.lines[0];
  assertEquals(luz.grossCents, 10000);
  assertEquals(luz.actualCents, 7500);
});

Deno.test("FCR que reforça uma obra de uma só rubrica conta no previsto dessa rubrica", () => {
  // Obra de 1.000 €: 700 € em quotas + 300 € do fundo. Sem o reforço, gastar
  // 900 € lia-se como 129% (derrapagem) quando a obra está dentro do previsto.
  const { byBudget } = buildBudgetExecutions(
    [budget({ id: "obra", type: "suplementar", fcr_reinforcement_cents: 30000 })],
    [line("obra", "obras", 70000)],
    [payable({ account_id: "obras", original_amount: 90000 })],
  );
  const obra = byBudget.get("obra")!;
  assertEquals(obra.approvedCents, 70000);
  assertEquals(obra.fcrReinforcementCents, 30000);
  assertEquals(obra.budgetedCents, 100000);
  assertEquals(obra.executionPct, 90);
  assertEquals(obra.lines.length, 1);
  assertEquals(obra.lines[0].budgetedCents, 100000);
  assertEquals(obra.lines[0].varianceCents, 10000);
});

Deno.test("FCR num orçamento com várias rubricas fica em linha própria", () => {
  // Ninguém disse a que rubrica pertence o reforço; repartir era inventar.
  const { byBudget } = buildBudgetExecutions(
    [budget({ fcr_reinforcement_cents: 30000 })],
    PRINCIPAL,
    [],
  );
  const lines = byBudget.get("principal26")!.lines;
  assertEquals(lines.map((l) => [l.kind, l.budgetedCents]), [
    ["account", 60000],
    ["account", 40000],
    ["fcr", 30000],
  ]);
});

Deno.test("as linhas somam sempre o total, mesmo com despesa etiquetada fora das rubricas", () => {
  // Uma fatura etiquetada à mão pode estar numa rubrica que o orçamento não
  // tem. Contava no total e não aparecia em linha nenhuma: a tabela não fechava.
  const { byBudget } = buildBudgetExecutions(
    [budget({ fcr_reinforcement_cents: 5000 })],
    PRINCIPAL,
    [
      payable({ refactured_cents: 1000 }),
      payable({ account_id: "seguros", budget_id: "principal26", original_amount: 4000 }),
      payable({ account_id: null, budget_id: "principal26", original_amount: 600 }),
    ],
  );
  const b = byBudget.get("principal26")!;
  const total = (k: "budgetedCents" | "grossCents" | "recoveredCents" | "actualCents") =>
    b.lines.reduce((acc, l) => acc + l[k], 0);
  assertEquals(total("budgetedCents"), b.budgetedCents);
  assertEquals(total("grossCents"), b.grossCents);
  assertEquals(total("recoveredCents"), b.recoveredCents);
  assertEquals(total("actualCents"), b.actualCents);
  assertEquals(b.lines.find((l) => l.kind === "tagged")?.actualCents, 4600);
});

Deno.test("despesa sem rubrica sai em 'fora do orçamento', não se perde", () => {
  // Gasto que não está em orçamento nenhum é um desvio real. Calado, o admin
  // lia "80% cumprido" sem saber que houve mais despesa.
  const { byBudget, offBudget } = buildBudgetExecutions([budget()], PRINCIPAL, [
    payable({ id: "sem", account_id: null, original_amount: 1500 }),
    payable({ id: "ok" }),
  ]);
  assertEquals(offBudget.map((e) => e.id), ["sem"]);
  assertEquals(byBudget.get("principal26")!.actualCents, 10000);
});

Deno.test("gasto fora do orçamento vira linha do principal, sem previsto e a contar no total", () => {
  // Numa tabela à parte, o total do ano lia-se por baixo do que se gastou.
  const { byBudget, offBudget } = buildBudgetExecutions([budget()], PRINCIPAL, [
    payable({ id: "luz" }),
    payable({ id: "b1", account_id: "bombas", account_code: "bombas", original_amount: 2000 }),
    payable({ id: "b2", account_id: "bombas", account_code: "bombas", original_amount: 500 }),
    payable({ id: "sem", account_id: null, account_code: null, account_name: null }),
  ]);
  const b = withOffBudget(byBudget.get("principal26")!, offBudget);

  assertEquals(
    b.lines.filter((l) => l.kind === "unplanned").map((l) => [
      l.accountName,
      l.budgetedCents,
      l.actualCents,
      l.chargeCount,
    ]),
    [["luz", 0, 2500, 2], ["Sem rubrica", 0, 10000, 1]],
  );
  assertEquals(b.lines.at(-1)!.accountName, "Sem rubrica");
  assertEquals(b.budgetedCents, 100000);
  assertEquals(b.actualCents, 22500);
  assertEquals(b.lines.reduce((acc, l) => acc + l.actualCents, 0), b.actualCents);
  // Cada linha abre com as despesas dela.
  assertEquals(
    b.expenses.filter((e) => e.lineKey === "unplanned-bombas").map((e) => e.id),
    ["b1", "b2"],
  );
});

Deno.test("rascunho não recebe despesas nem torna a rubrica ambígua", () => {
  // Propostas concorrentes para a mesma obra usam a mesma rubrica. Se um
  // rascunho contasse, a obra aprovada ficava com gasto zero e tudo ambíguo.
  const { byBudget } = buildBudgetExecutions(
    [budget({ id: "aprovada" }), budget({ id: "proposta", status: "draft" })],
    [line("aprovada", "obras", 50000), line("proposta", "obras", 80000)],
    [
      payable({ account_id: "obras" }),
      payable({ account_id: "obras", budget_id: "proposta", original_amount: 500 }),
    ],
  );
  assertEquals(byBudget.get("aprovada")!.actualCents, 10500);
  assertEquals(byBudget.get("aprovada")!.ambiguousCount, 0);
  assertEquals(byBudget.get("proposta")!.actualCents, 0);
});

Deno.test("rubrica partilhada por dois orçamentos aprovados: fica à parte, não em 'fora'", () => {
  const { byBudget, offBudget } = buildBudgetExecutions(
    [budget({ id: "a" }), budget({ id: "b" })],
    [line("a", "obras", 50000), line("b", "obras", 80000)],
    [payable({ account_id: "obras", refactured_cents: 4000 })],
  );
  for (const id of ["a", "b"]) {
    assertEquals(byBudget.get(id)!.actualCents, 0);
    assertEquals(byBudget.get(id)!.ambiguousCents, 6000);
    assertEquals(byBudget.get(id)!.lines[0].ambiguous, true);
  }
  assertEquals(offBudget, []);
});
