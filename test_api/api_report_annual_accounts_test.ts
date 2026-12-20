// E2E: GET /reports/annual-accounts, contra o servidor real.
//
// O relatório presta contas de um ano já fechado, meses depois. O que se prova
// aqui é que fala do ano pedido: pagamentos posteriores não apagam a dívida que
// existia a 31 de Dezembro, e as propostas comparam com o que se pagava nesse ano.

import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { Client } from "$shared/client/mod.ts";
import { loginAsSuper } from "./_helpers/auth.ts";
import { sqlExec } from "./_helpers/db.ts";
import { type ScenarioFixture, seedScenario } from "./_helpers/fixtures.ts";

const BASE_URL = "http://localhost:3000";
const AUTH = await loginAsSuper();
const client = new Client({ baseUrl: BASE_URL });
const ts = Date.now();

describe("reports/annual-accounts", () => {
  let fx: ScenarioFixture;
  let bankAccountId = "", luz = "", agua = "", supplierId = "";
  const aprovado = `aa_p_${ts}`, proposta = `aa_d_${ts}`;
  const hdr = () => ({ headers: fx.hdr() });
  const report = async () => (await client.admin.annualAccountsReport({ year: 2025 }, hdr())).data;

  const pay = async (debitChargeId: string, amount: number, date: string, sign: 1 | -1) => {
    const txId = (await sqlExec(`
      INSERT INTO finance.bank_transaction
        (condominium_id, bank_account_id, transaction_date, amount, description, status)
      VALUES ('${fx.condominium.id}', '${bankAccountId}', '${date}', ${
      sign * amount
    }, 'AA', 'unreconciled')
      RETURNING id`)).split("\n")[0].trim();
    const res = await fetch(`${BASE_URL}/v1/admin/condominiums/${fx.condominium.id}/settlements`, {
      method: "POST",
      headers: { ...fx.hdr(), "Content-Type": "application/json" },
      body: JSON.stringify({
        settlementType: "bank_reconciliation",
        bankTransactionId: txId,
        debitChargeId,
        amount,
        settlementDate: date,
      }),
    });
    if (!res.ok) throw new Error(`settlement ${res.status}: ${await res.text()}`);
    await res.body?.cancel();
  };
  const quota = async (unit: number, month: string, amountCents: number) =>
    (await client.admin.createCharge({
      kind: "receivable",
      nature: "debit",
      chargeType: "quota",
      unitId: fx.units[unit].id,
      amountCents,
      issueDate: `${month}-01`,
      dueDate: `${month}-08`,
      competencePeriod: `${month}-01`,
      description: `Quota ${month}`,
    }, hdr())).data.id;

  it("setup - 2025 aprovado, proposta para 2026 com o dobro do valor", async () => {
    fx = await seedScenario(client, AUTH).withCondo(`Contas ${ts}`)
      .withUnit({ designation: "A", permillage: 750 })
      .withUnit({ designation: "B", permillage: 250 }).build();
    const cid = fx.condominium.id;
    await sqlExec(`
      UPDATE core.unit SET block='1' WHERE id='${fx.units[0].id}';
      UPDATE core.unit SET block='2' WHERE id='${fx.units[1].id}';
      UPDATE core.condominium SET reconciled_through_date='2026-06-30' WHERE id='${cid}';`);
    bankAccountId = String(
      (await client.admin.createBankAccount({
        bankName: "Banco",
        iban: "PT50000700000000000000052",
        accountName: "Principal",
        openingBalance: 0,
      }, hdr())).data.id,
    );
    const account = async (code: string) =>
      (await sqlExec(
        `SELECT id FROM finance.chart_of_account WHERE code='${code}' AND condominium_id IS NULL`,
      )).trim();
    luz = await account("6241");
    agua = await account("6243");
    supplierId = (await client.admin.createSupplier({ name: `Fornecedor ${ts}` }, hdr())).data.id;
    await sqlExec(`
      INSERT INTO core.budget (id, condominium_id, year, type, status, notes, fcr_percentage) VALUES
        ('${aprovado}', '${cid}', '2025', 'principal', 'approved', NULL, 10),
        ('${proposta}', '${cid}', '2026', 'principal', 'draft', 'Opção A', 10);
      INSERT INTO core.budget_line (budget_id, account_id, annual_amount) VALUES
        ('${aprovado}', '${luz}', 120000), ('${proposta}', '${luz}', 240000);`);
  });

  it("dívida é a de 31 de Dezembro: o que se pagou depois não a apaga", async () => {
    const paidLate = await quota(0, "2025-11", 5000);
    const paidInTime = await quota(0, "2025-10", 5000);
    await quota(1, "2024-12", 2000);
    await quota(1, "2026-01", 7000);
    await pay(paidInTime, 5000, "2025-10-09", 1);
    await pay(paidLate, 5000, "2026-02-01", 1);

    const { debts } = await report();
    assertEquals(debts.cutoff, "2025-12-31");
    assertEquals(debts.blocks, [
      { block: "1", yearCents: 5000, previousCents: 0 },
      { block: "2", yearCents: 0, previousCents: 2000 },
    ]);
  });

  it("fatura de 2025 paga em 2026 estava por pagar no fim do ano", async () => {
    const id = (await client.admin.createCharge({
      kind: "payable",
      chargeType: "expense",
      description: "Luz",
      accountId: luz,
      supplierId,
      issueDate: "2025-12-01",
      dueDate: "2025-12-31",
      competencePeriod: "2025-12-01",
      amountCents: 30000,
    }, hdr())).data.id;
    await pay(id, 30000, "2026-01-05", -1);

    const data = await report();
    assertEquals(data.isClosed, true);
    assertEquals(data.asOf, "2025-12-31");
    assertEquals(data.openPayableCents, 30000);
    assertEquals(data.cash.outCents, 0);
    assertEquals(data.previousYearExpenses, []);

    // Nas contas de 2026 é dinheiro que saiu por uma despesa que não é desse ano.
    const next = (await client.admin.annualAccountsReport({ year: 2026 }, hdr())).data;
    assertEquals(
      next.previousYearExpenses.map((e) => [e.accountName, e.paidOn, e.paidCents]),
      [["Eletricidade", "2026-01-05", 30000]],
    );
    assertEquals(data.suppliers.map((s) => s.name), [`Fornecedor ${ts}`]);
  });

  it("despesa sem rubrica conta na evolução: o total do ano não pode esconder gastos", async () => {
    await client.admin.createCharge({
      kind: "payable",
      chargeType: "expense",
      description: "Água",
      accountId: agua,
      issueDate: "2025-06-01",
      dueDate: "2025-06-30",
      competencePeriod: "2025-06-01",
      amountCents: 1000,
    }, hdr());
    const data = await report();
    // Linha própria no quadro do ano; contá-la também à parte duplicava o gasto.
    assertEquals(
      data.principal!.lines.map((l) => [l.kind, l.accountCode, l.actualCents]),
      [["account", "6241", 30000], ["unplanned", "6243", 1000]],
    );
    assertEquals([data.principal!.actualCents, data.offBudgetCents], [31000, 0]);
    assertEquals(data.history.at(-1), {
      year: 2025,
      spentCents: 31000,
      budgetedCents: 120000,
      budgetTotalCents: 132000,
    });
  });

  it("proposta traz a quota nova ao lado da atual, por fração", async () => {
    const { proposals } = await report();
    assertEquals(proposals.map((p) => p.notes), ["Opção A"]);
    const [p] = proposals;
    assertEquals(p.ordinaryCents + p.fcrCents, 264000);
    assertEquals(
      p.units.map((u) => [u.block, u.currentMonthlyCents, u.monthlyCents, u.annualCents]),
      [["1", 8250, 16500, 198000], ["2", 2750, 5500, 66000]],
    );
  });

  it("sem data de conciliação não se afirma que não há dívidas", async () => {
    await sqlExec(
      `UPDATE core.condominium SET reconciled_through_date=NULL WHERE id='${fx.condominium.id}'`,
    );
    assertEquals((await report()).debts, { cutoff: null, blocks: [] });
  });

  it("teardown", async () => {
    await fx.cleanup();
  });
});
