// E2E: GET /reports/budget-execution, contra o servidor real.
//
// O cálculo por rubrica tem testes unitários (_budget_execution_test.ts). Aqui
// prova-se o que só a BD mostra: que as consultas trazem refaturações, devoluções
// e FCR para a despesa certa, que o caixa abre no saldo inicial, e que as três
// páginas (execução, por Ata, movimentos) dizem o mesmo número.

import { assertEquals, assertRejects } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { ApiError, Client } from "$shared/client/mod.ts";
import { loginAsSuper } from "./_helpers/auth.ts";
import { sqlExec } from "./_helpers/db.ts";
import { type ScenarioFixture, seedScenario } from "./_helpers/fixtures.ts";

const BASE_URL = "http://localhost:3000";
const AUTH = await loginAsSuper();
const client = new Client({ baseUrl: BASE_URL });
const ts = Date.now();

describe("reports/budget-execution", () => {
  let fx: ScenarioFixture;
  let bankAccountId = "", luz = "", obras = "", supplierId = "";
  const principal = `bx_p_${ts}`, obra = `bx_o_${ts}`, rascunho = `bx_d_${ts}`;
  const hdr = () => ({ headers: fx.hdr() });

  const post = async (path: string, body: unknown) => {
    const res = await fetch(`${BASE_URL}/v1/admin/condominiums/${fx.condominium.id}${path}`, {
      method: "POST",
      headers: { ...fx.hdr(), "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(`${path} ${res.status}: ${JSON.stringify(json)}`);
    return json.data;
  };
  const bankTx = async (amount: number, date: string) =>
    (await sqlExec(`
      INSERT INTO finance.bank_transaction
        (condominium_id, bank_account_id, transaction_date, amount, description, status)
      VALUES ('${fx.condominium.id}', '${bankAccountId}', '${date}', ${amount}, 'BX', 'unreconciled')
      RETURNING id`)).split("\n")[0].trim();
  const expense = async (accountId: string | null, amountCents: number, description: string) =>
    (await client.admin.createCharge({
      kind: "payable",
      chargeType: "expense",
      description,
      accountId,
      supplierId,
      issueDate: "2026-03-01",
      dueDate: "2026-03-31",
      competencePeriod: "2026-03-01",
      amountCents,
    }, hdr())).data.id;
  const report = async () => (await client.admin.budgetExecutionReport({ year: 2026 }, hdr())).data;

  it("setup - principal e obra aprovados, proposta em rascunho na mesma rubrica da obra", async () => {
    fx = await seedScenario(client, AUTH).withCondo(`Execução ${ts}`)
      .withUnit({ designation: "A" }).build();
    const cid = fx.condominium.id;
    bankAccountId = String(
      (await client.admin.createBankAccount({
        bankName: "Banco",
        iban: "PT50000700000000000000051",
        accountName: "Principal",
        openingBalance: 0,
      }, hdr())).data.id,
    );
    await post(`/bank-accounts/${bankAccountId}/opening-balance`, {
      ordinary_cents: 100000,
      fcr_cents: 50000,
      date: "2026-01-01",
    });

    const account = async (code: string) =>
      (await sqlExec(
        `SELECT id FROM finance.chart_of_account WHERE code='${code}' AND condominium_id IS NULL`,
      )).trim();
    luz = await account("6241");
    obras = await account("6221");
    supplierId = (await client.admin.createSupplier({ name: `Fornecedor ${ts}` }, hdr())).data.id;

    await sqlExec(`
      INSERT INTO core.budget (id, condominium_id, year, type, status, parent_budget_id, installments, fcr_percentage) VALUES
        ('${principal}', '${cid}', '2026', 'principal', 'approved', NULL, NULL, 10),
        ('${obra}', '${cid}', '2026', 'suplementar', 'approved', '${principal}', 1, 0),
        ('${rascunho}', '${cid}', '2026', 'suplementar', 'draft', '${principal}', 1, 0);
      INSERT INTO core.budget_line (budget_id, account_id, annual_amount) VALUES
        ('${principal}', '${luz}', 30000), ('${obra}', '${obras}', 70000), ('${rascunho}', '${obras}', 99000);`);
  });

  it("saldo de abertura de 1 de Janeiro é o ponto de partida, não uma entrada", async () => {
    const { cash } = await report();
    assertEquals(cash.opening.totalCents, 150000);
    assertEquals(cash.opening.fcrCents, 50000);
    assertEquals(cash.inCents, 0);
    assertEquals(cash.closing.totalCents, 150000);
  });

  it("refaturação desconta do gasto; a cancelada deixa de descontar", async () => {
    const id = await expense(luz, 20000, "Luz");
    const refacture = (amountCents: number) =>
      post(`/charges/${id}/refacturations`, {
        allocations: [{ unitId: fx.units[0].id, amountCents }],
        dueDate: "2026-04-30",
      });
    await refacture(5000);
    await refacture(3000);
    await sqlExec(`UPDATE finance.charge SET status='cancelled', open_amount=0
                    WHERE source_id='${id}' AND original_amount=3000`);

    const line = (await report()).budgets[0].lines[0];
    assertEquals(line.grossCents, 20000);
    assertEquals(line.recoveredCents, 5000);
    assertEquals(line.actualCents, 15000);
    assertEquals(line.varianceCents, 15000);
  });

  it("devolução do fornecedor abate, com e sem despesa de origem", async () => {
    const id = await expense(obras, 80000, "Obra");
    await post("/settlements", {
      settlementType: "bank_reconciliation",
      bankTransactionId: await bankTx(-80000, "2026-04-01"),
      debitChargeId: id,
      amount: 80000,
      settlementDate: "2026-04-01",
    });
    await post(`/bank_transactions/${await bankTx(4000, "2026-04-10")}/refund_supplier`, {
      supplierId,
      amount: 4000,
      sourceChargeId: id,
    });

    const works = (await report()).budgets[1];
    assertEquals(works.grossCents, 80000);
    assertEquals(works.actualCents, 76000);
    // O rascunho usa a mesma rubrica e não a torna ambígua.
    assertEquals(works.ambiguousCount, 0);

    // Sem origem: o fornecedor não tem rubrica. Fica na tabela do principal, a abater.
    await post(`/bank_transactions/${await bankTx(1000, "2026-04-11")}/refund_supplier`, {
      supplierId,
      amount: 1000,
    });
    const after = await report();
    const unplanned = after.budgets[0].lines.at(-1)!;
    assertEquals(
      [unplanned.kind, unplanned.accountName, unplanned.actualCents],
      ["unplanned", "Sem rubrica", -1000],
    );
    assertEquals(after.offBudget.expenses, []);
  });

  it("FCR ligado à obra passa a contar no previsto e deixa de ser avisado", async () => {
    const { data: transfer } = await client.admin.createFcrTransfer({
      direction: "to_ordinary",
      amountCents: 30000,
      date: "2026-04-02",
      reason: "30% da obra",
    }, hdr());
    const before = await report();
    assertEquals(before.unlinkedFcr, { count: 1, cents: 30000 });
    assertEquals(before.budgets[1].executionPct, 109);

    await client.admin.setFcrTransferBudget(transfer.id, obra, hdr());
    const after = await report();
    assertEquals(after.unlinkedFcr.count, 0);
    assertEquals(after.budgets[1].budgetedCents, 100000);
    assertEquals(after.budgets[1].executionPct, 76);
    // Ligar é leitura: o caixa não se mexe, e transferir não é entrar nem sair.
    assertEquals(after.cash, before.cash);
    assertEquals(after.cash.inCents, 5000);
    assertEquals(after.cash.outCents, 80000);
  });

  it("reverter uma conciliação desconta da saída em vez de inventar uma entrada", async () => {
    const id = await expense(luz, 1200, "Conciliada por engano");
    const { cash: before } = await report();
    const txId = await bankTx(-1200, "2026-05-01");
    await post("/settlements", {
      settlementType: "bank_reconciliation",
      bankTransactionId: txId,
      debitChargeId: id,
      amount: 1200,
      settlementDate: "2026-05-01",
    });
    assertEquals((await report()).cash.outCents, before.outCents + 1200);
    await post(`/bank_transactions/${txId}/reverse`, { reason: "Conciliada por engano" });
    const { cash } = await report();
    assertEquals([cash.inCents, cash.outCents], [before.inCents, before.outCents]);
  });

  it("despesa de 2025 paga em 2026 sai do caixa e lista-se à parte, sem contar no gasto", async () => {
    const before = await report();
    assertEquals(before.previousYearExpenses, []);
    const { id } = (await client.admin.createCharge({
      kind: "payable",
      chargeType: "expense",
      description: "Luz de dezembro",
      accountId: luz,
      supplierId,
      issueDate: "2026-01-05",
      dueDate: "2026-01-31",
      competencePeriod: "2025-12-01",
      amountCents: 700,
    }, hdr())).data;
    // Por pagar ainda não saiu de caixa nenhum.
    assertEquals((await report()).previousYearExpenses, []);

    const pay = async (amount: number, date: string) =>
      await post("/settlements", {
        settlementType: "bank_reconciliation",
        bankTransactionId: await bankTx(-amount, date),
        debitChargeId: id,
        amount,
        settlementDate: date,
      });
    await pay(200, "2025-12-31");
    await pay(500, "2026-01-06");
    const after = await report();
    // Só a parte paga neste ano.
    assertEquals(
      after.previousYearExpenses.map((e) => [e.id, e.competencePeriod, e.paidOn, e.paidCents]),
      [[id, "2025-12-01", "2026-01-06", 500]],
    );
    assertEquals(after.budgets[0].actualCents, before.budgets[0].actualCents);
    assertEquals(after.cash.outCents, before.cash.outCents + 500);

    // Etiquetada num orçamento de 2026 já conta nele: listá-la também era contá-la duas vezes.
    await client.admin.setChargeBudget(id, principal, hdr());
    const tagged = await report();
    assertEquals(tagged.previousYearExpenses, []);
    assertEquals(tagged.budgets[0].actualCents, before.budgets[0].actualCents + 700);
    await client.admin.setChargeBudget(id, null, hdr());
  });

  it("execução, Ata e movimentos dão os mesmos números", async () => {
    const asm = `bx_a_${ts}`;
    await sqlExec(`
      INSERT INTO core.assembly (id, condominium_id, type, status, scheduled_at)
        VALUES ('${asm}', '${fx.condominium.id}', 'extraordinary', 'draft', '2026-02-01');
      INSERT INTO core.assembly_agenda_item (assembly_id, sequence, item_type, subject, ref_type, ref_id)
        VALUES ('${asm}', 1, 'approve_budget', 'Obra', 'budget', '${obra}');`);

    const yearly = await report();
    const { data: byAssembly } = await client.admin.assemblyExecutionDetail(asm, hdr());
    const { data: movements } = await client.admin.cashMovementsReport({ year: 2026 }, hdr());

    const works = yearly.budgets.find((b) => b.id === obra)!;
    assertEquals(byAssembly.budgets[0].actualCents, works.actualCents);
    assertEquals(byAssembly.budgets[0].budgetedCents, works.budgetedCents);
    assertEquals(byAssembly.budgets[0].lines, works.lines);

    assertEquals(movements.opening, yearly.cash.opening);
    assertEquals(movements.closing, yearly.cash.closing);
    assertEquals(movements.totals.inCents, yearly.cash.inCents);
    assertEquals(movements.totals.outCents, yearly.cash.outCents);
    assertEquals(
      movements.opening.totalCents + movements.totals.inCents - movements.totals.outCents,
      movements.closing.totalCents,
    );
    assertEquals(movements.months[11].totalClosingCents, movements.closing.totalCents);
  });

  it("FCR: orçamento de outro condomínio é 404 e reforço do FCR é 422", async () => {
    const other = await seedScenario(client, AUTH).withCondo(`Execução B ${ts}`).build();
    const foreign = (await client.admin.createBudget({ year: "2026" }, { headers: other.hdr() }))
      .data.id;
    const { data: out } = await client.admin.createFcrTransfer(
      { direction: "to_ordinary", amountCents: 100, date: "2026-06-01", reason: "x" },
      hdr(),
    );
    const { data: into } = await client.admin.createFcrTransfer(
      { direction: "to_fcr", amountCents: 100, date: "2026-06-01", reason: "x" },
      hdr(),
    );
    const status = async (fn: () => Promise<unknown>) =>
      (await assertRejects(fn, ApiError) as ApiError).statusCode;
    assertEquals(
      await status(() => client.admin.setFcrTransferBudget(out.id, foreign, hdr())),
      404,
    );
    assertEquals(await status(() => client.admin.setFcrTransferBudget(into.id, obra, hdr())), 422);
    // E o condomínio B não mexe na transferência de A.
    assertEquals(
      await status(() =>
        client.admin.setFcrTransferBudget(out.id, foreign, { headers: other.hdr() })
      ),
      404,
    );
    await other.cleanup();
  });

  it("teardown", async () => {
    await fx.cleanup();
  });
});
