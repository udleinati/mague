// E2E: PATCH /charges/:id/classification - rubrica e fornecedor de uma despesa.
//
// Invariantes, contra o servidor real:
//   1. Funciona numa despesa JÁ PAGA: é quase sempre depois de pagar que se vê
//      que a rubrica estava errada.
//   2. Refaturações e devoluções seguem a despesa. Se ficassem para trás, o
//      abatimento caía numa rubrica e o gasto noutra.
//   3. Nada muda em valores, estado ou caixa.
//   4. Os relatórios passam a mostrar a rubrica nova, também nos movimentos.

import { assertEquals, assertRejects } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { ApiError, Client } from "$shared/client/mod.ts";
import { loginAsSuper } from "./_helpers/auth.ts";
import { sqlExec } from "./_helpers/db.ts";
import { type ScenarioFixture, seedScenario } from "./_helpers/fixtures.ts";

const BASE_URL = "http://localhost:3000";
const AUTH = await loginAsSuper();
const client = new Client({ baseUrl: BASE_URL });

describe("rubrica e fornecedor de uma despesa - PATCH /charges/:id/classification", () => {
  let fx: ScenarioFixture;
  let other: ScenarioFixture;
  let luz = "", bombas = "";
  let supplierId = "", newSupplierId = "", foreignSupplierId = "";
  let expenseId = "", refundId = "", refacturationId = "";
  const hdr = () => ({ headers: fx.hdr() });

  const post = async (path: string, body: unknown) => {
    const r = await fetch(`${BASE_URL}/v1/admin/condominiums/${fx.condominium.id}${path}`, {
      method: "POST",
      headers: { ...fx.hdr(), "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await r.json();
    assertEquals(r.status, 201, JSON.stringify(json));
    return json.data;
  };
  const classify = (id: string, accountId: string | null, supplier: string | null) =>
    client.admin.setChargeClassification(id, { accountId, supplierId: supplier }, hdr());
  const charge = async (id: string) => (await client.admin.getCharge(id, hdr())).data;

  it("setup - fatura de 100 € paga, 30 € refaturados e 15 € devolvidos", async () => {
    fx = await seedScenario(client, AUTH).withCondo(`Classificação ${Date.now()}`)
      .withUnit({ designation: "A", permillage: 1000 }).build();
    other = await seedScenario(client, AUTH).withCondo(`Outro ${Date.now()}`).build();

    const account = async (code: string) =>
      (await sqlExec(
        `SELECT id FROM finance.chart_of_account WHERE code='${code}' AND condominium_id IS NULL`,
      )).trim();
    luz = await account("6241");
    bombas = await account("62267");
    const supplier = async (name: string, headers: HeadersInit) =>
      (await client.admin.createSupplier({ name }, { headers })).data.id;
    supplierId = await supplier("Errado", fx.hdr());
    newSupplierId = await supplier("Certo", fx.hdr());
    foreignSupplierId = await supplier("De outro condomínio", other.hdr());

    expenseId = (await client.admin.createCharge({
      kind: "payable",
      description: "Arranjo das bombas",
      accountId: luz,
      supplierId,
      issueDate: "2026-03-01",
      dueDate: "2026-03-31",
      competencePeriod: "2026-03-01",
      amountCents: 10000,
    }, hdr())).data.id;

    const bankAccountId = String(
      (await client.admin.createBankAccount({
        bankName: "Banco",
        iban: "PT50000700000000000000053",
        accountName: "Principal",
        openingBalance: 0,
      }, hdr())).data.id,
    );
    const bankTx = async (amount: number, transactionDate: string) =>
      String(
        (await client.admin.createBankTransaction({
          bankAccountId,
          transactionDate,
          amount,
          description: "Movimento",
        }, hdr())).data.id,
      );
    await post("/settlements", {
      settlementType: "bank_reconciliation",
      bankTransactionId: await bankTx(-10000, "2026-04-01"),
      debitChargeId: expenseId,
      amount: 10000,
      settlementDate: "2026-04-01",
    });
    refacturationId = (await post(`/charges/${expenseId}/refacturations`, {
      allocations: [{ unitId: fx.units[0].id, amountCents: 3000 }],
      dueDate: "2026-04-30",
    })).charges[0].id;
    await post(`/bank_transactions/${await bankTx(1500, "2026-04-10")}/refund_supplier`, {
      supplierId,
      amount: 1500,
      sourceChargeId: expenseId,
    });
    refundId = (await sqlExec(
      `SELECT id FROM finance.charge WHERE source_id='${expenseId}' AND source_type='supplier_refund'`,
    )).trim();
  });

  it("muda uma despesa paga sem tocar no valor, no estado nem no caixa", async () => {
    const before = await charge(expenseId);
    assertEquals(before.status, "paid", "pré-condição: despesa paga");
    const cashBefore = (await client.admin.cashMovementsReport({ year: 2026 }, hdr())).data;

    const { data } = await classify(expenseId, bombas, newSupplierId);
    assertEquals([data.accountId, data.supplierId], [bombas, newSupplierId]);

    const after = await charge(expenseId);
    assertEquals(
      [after.status, after.originalAmount, after.settledAmount, after.openAmount],
      [before.status, before.originalAmount, before.settledAmount, before.openAmount],
    );
    const cashAfter = (await client.admin.cashMovementsReport({ year: 2026 }, hdr())).data;
    assertEquals(cashAfter.closing, cashBefore.closing);
    assertEquals(cashAfter.events.length, cashBefore.events.length);
  });

  it("os movimentos do ano mostram a rubrica nova, não a antiga", async () => {
    const { data } = await client.admin.cashMovementsReport({ year: 2026 }, hdr());
    assertEquals(data.byAccount.map((a) => a.code), ["62267"]);
  });

  it("refaturação e devolução seguem a despesa, para abaterem na mesma rubrica", async () => {
    assertEquals((await charge(refacturationId)).accountId, bombas);
    const refund = await charge(refundId);
    assertEquals([refund.accountId, refund.supplierId], [bombas, newSupplierId]);

    // Gasto = 100 - 30 - 15. Na rubrica antiga não pode sobrar nada.
    const balance = (code: string) =>
      sqlExec(`SELECT COALESCE(SUM(CASE direction WHEN 'debit' THEN amount ELSE -amount END), 0)
                 FROM finance.ledger
                WHERE condominium_id='${fx.condominium.id}' AND account_code='${code}'`);
    assertEquals((await balance("6241")).trim(), "0");
    const { data } = await client.admin.budgetExecutionReport({ year: "2026" }, hdr());
    assertEquals(
      data.offBudget.expenses.map((e) => [e.accountCode, e.supplierName, e.actualCents]),
      [["62267", "Certo", 5500]],
    );
  });

  it("tirar o fornecedor e a rubrica também é uma correção válida", async () => {
    const { data } = await classify(expenseId, null, null);
    assertEquals([data.accountId, data.supplierId, data.chargeType], [null, null, "expense"]);
    const back = await classify(expenseId, bombas, newSupplierId);
    assertEquals(back.data.chargeType, "supplier_service");
  });

  it("fornecedor de outro condomínio é recusado e nada muda", async () => {
    const e = await assertRejects(() => classify(expenseId, luz, foreignSupplierId), ApiError);
    assertEquals(e.statusCode, 404);
    assertEquals((await charge(expenseId)).accountId, bombas);
  });

  it("refaturação não se classifica sozinha: ficava diferente da despesa", async () => {
    for (const id of [refacturationId, refundId]) {
      const e = await assertRejects(() => classify(id, luz, null), ApiError);
      assertEquals(e.statusCode, 422);
    }
  });

  it("despesa cancelada não muda", async () => {
    const id = (await client.admin.createCharge({
      kind: "payable",
      description: "Lançada por engano",
      accountId: luz,
      issueDate: "2026-03-01",
      competencePeriod: "2026-03-01",
      amountCents: 500,
    }, hdr())).data.id;
    await client.admin.cancelCharge(id, { reason: "Fatura lançada por engano" }, hdr());
    const e = await assertRejects(() => classify(id, bombas, null), ApiError);
    assertEquals(e.statusCode, 409);
  });

  it("teardown", async () => {
    await fx.cleanup();
    await other.cleanup();
  });
});
