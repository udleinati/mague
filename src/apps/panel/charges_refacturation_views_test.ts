// Smoke tests de render da refaturação na página da despesa. Sem BD/API -
// render puro com dados mock (mesmo harness de charges_type_filter_test).
//
// Cobre o que o utilizador tem de ver e conseguir fazer no ecrã: um
// vencimento obrigatório e já preenchido, e uma listagem em que o código da
// cobrança abre a cobrança e a fração abre a fração.

import { assert, assertStringIncludes } from "@std/assert";
import { render } from "./render.ts";
import { testAdminNav } from "./_admin_nav_fixture.ts";

const charge = (over: Record<string, unknown> = {}) => ({
  id: "ch_src",
  code: "D000A",
  kind: "payable",
  nature: "debit",
  chargeType: "supplier_service",
  status: "paid",
  description: "Elevadores - 01/2026",
  issueDate: "2026-01-10",
  dueDate: "2026-01-31",
  competencePeriod: "2026-01",
  originalAmount: 50000,
  settledAmount: 50000,
  openAmount: 0,
  note: null,
  invoiceNumber: null,
  documentNumber: null,
  paymentMethod: "manual",
  budgetId: null,
  unit: null,
  supplier: null,
  account: null,
  ...over,
});

const refacturation = (over: Record<string, unknown> = {}) => ({
  id: "ch_ref",
  code: "R000MO",
  unitId: "u1",
  unit_label: "A - Bloco 3 - Loja 1",
  issueDate: "2026-08-21",
  dueDate: "2026-09-30",
  originalAmount: 10000,
  settledAmount: 0,
  status: "open",
  ...over,
});

const showCtx = (over: Record<string, unknown> = {}) => ({
  currentCondominiumId: "c1",
  adminNav: testAdminNav,
  condominium: { reconciledThroughDate: null },
  title: "Cobrança",
  charge: charge(),
  sourceCharge: null,
  refacturations: [refacturation()],
  refacturedTotal: 10000,
  refundedTotal: 0,
  netCost: 40000,
  refacturable: 40000,
  canRefacture: true,
  units: [{
    id: "u1",
    designation: "A",
    identifier: "Bloco 3 - Loja 1",
    permillage: 100,
    people: [{ name: "João Manuel da Silva", initials: "JS" }],
  }],
  supplierLabel: null,
  unitLabel: null,
  accountLabel: null,
  ledgerEntries: [],
  ledgerTotals: { debit: 0, credit: 0 },
  fcrAmountCents: 0,
  attachments: [],
  budgets: [],
  refacturationDueDate: "2026-09-30",
  flash: null,
  ...over,
});

Deno.test("refaturação: vencimento é obrigatório e já vem preenchido", async () => {
  // Uma refaturação sem vencimento nunca conta como dívida em atraso (nem no
  // painel nem nos lembretes). Deixar o campo opcional era criar dívida
  // invisível; deixá-lo vazio era garantir que ninguém o preenchia.
  const html = await render("pages/charges/show.vto", showCtx());
  assertStringIncludes(html, 'name="dueDate"');
  assertStringIncludes(html, "required");
  assertStringIncludes(html, 'value="2026-09-30"');
  assertStringIncludes(html, "Vencimento");
});

Deno.test("refaturação: o formulário explica porque o vencimento importa", async () => {
  const html = await render("pages/charges/show.vto", showCtx());
  assertStringIncludes(html, "não entra nos atrasos");
});

Deno.test("refaturação: a listagem abre a cobrança pelo código", async () => {
  // O código é a referência humana da cobrança (CONTEXT.md "Charge code"); sem
  // coluna própria não havia forma de o ler nem de saltar para lá.
  const html = await render("pages/charges/show.vto", showCtx());
  assertStringIncludes(html, "R000MO");
  assertStringIncludes(html, '/admin/c/c1/charges/ch_ref"');
});

Deno.test("refaturação: a fração mostra o identificador e liga à fração", async () => {
  // ADR 0015: a designação de fração é sempre link para a fração. E "A"
  // sozinho não chega para distinguir - o identificador é que localiza.
  const html = await render("pages/charges/show.vto", showCtx());
  assertStringIncludes(html, "A - Bloco 3 - Loja 1");
  assertStringIncludes(html, '/admin/c/c1/units/u1"');
});

Deno.test("refaturação: sem refaturações, diz-se em vez de mostrar tabela vazia", async () => {
  const html = await render(
    "pages/charges/show.vto",
    showCtx({ refacturations: [], refacturedTotal: 0, refacturable: 50000 }),
  );
  assertStringIncludes(html, "Ainda não há refaturações para esta despesa");
});

Deno.test("refaturação: cancelada lê-se como cancelada e não conta como emitida", async () => {
  // Regressão: caía no "Aberto" por omissão. Depois de corrigir uma refaturação
  // à fração errada, o ecrã mostrava duas ativas e parecia cobrança em dobro.
  const html = await render(
    "pages/charges/show.vto",
    showCtx({
      refacturations: [
        refacturation({ id: "ch_wrong", code: "R000N1", status: "cancelled", openAmount: 0 }),
        refacturation({ id: "ch_right", code: "R000N3", status: "paid", settledAmount: 10000 }),
      ],
    }),
  );
  const row = html.slice(html.indexOf("R000N1"), html.indexOf("R000N3"));
  assertStringIncludes(row, "Cancelado");
  assert(!row.includes("Aberto"), "cancelada não pode aparecer como Aberto");
  assertStringIncludes(html, "1 emitida(s)");
});

Deno.test("despesa: mostra o custo que ficou no condomínio e como se chega lá", async () => {
  const html = await render(
    "pages/charges/show.vto",
    showCtx({ refundedTotal: 2500, netCost: 37500 }),
  );
  const card = html.slice(html.indexOf("Custo do condomínio"));
  assertStringIncludes(card, "375,00");
  assertStringIncludes(card, "100,00 € refaturado");
  assertStringIncludes(card, "25,00 € devolvido");
});

Deno.test("despesa cancelada ou devolução não tem custo para mostrar", async () => {
  const html = await render(
    "pages/charges/show.vto",
    showCtx({ charge: charge({ status: "cancelled" }), netCost: null }),
  );
  assert(!html.includes("Custo do condomínio"));
});

Deno.test("refaturar: encontra-se a fração pelo nome, que aparece só em iniciais", async () => {
  // Quem refatura sabe o nome da pessoa, não a letra da fração.
  const html = await render("pages/charges/show.vto", showCtx());
  const row = html.slice(html.indexOf("data-refact-haystack"));
  assertStringIncludes(row.slice(0, row.indexOf(">")), "João Manuel da Silva");
  assertStringIncludes(row, 'title="João Manuel da Silva">JS<');
});

Deno.test("histórico: só a despesa que veio de um recorrente o oferece", async () => {
  const recurring = await render(
    "pages/charges/show.vto",
    showCtx({ charge: charge({ sourceType: "recurring_template", sourceId: "tpl1" }) }),
  );
  assertStringIncludes(recurring, "/admin/c/c1/recurring/tpl1/history?chargeId=ch_src");
  assertStringIncludes(recurring, 'id="recurring_history_modal"');
  const single = await render("pages/charges/show.vto", showCtx());
  assert(!single.includes("recurring_history_modal"));
});
