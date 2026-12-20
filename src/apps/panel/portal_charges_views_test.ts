// Totais da página de cobranças do portal (`pages/portal/charges.vto`).
// Render puro, sem BD/API (mesmo padrão de portal_ticket_show_test).

import { assert, assertStringIncludes } from "@std/assert";
import { render } from "./render.ts";

const charge = (over: Record<string, unknown>) => ({
  id: "c",
  kind: "receivable",
  nature: "debit",
  chargeType: "refacturation",
  description: "Refaturação",
  issueDate: "2026-12-16",
  dueDate: "2027-01-31",
  competencePeriod: "2026-10-01",
  originalAmount: 10000,
  settledAmount: 0,
  openAmount: 10000,
  status: "open",
  settlements: [],
  ...over,
});

Deno.test("portal: o total lançado não soma as canceladas", async () => {
  // Uma cobrança feita à fração errada e anulada continuava no total lançado ao
  // condómino, que via um valor que nunca lhe foi pedido.
  const html = await render("pages/portal/charges.vto", {
    title: "Cobranças",
    section: "charges",
    condominium: { name: "Edifício Central", reconciledThroughDate: null },
    unit: { id: "u1", designation: "1ºA" },
    currentPortalUnitId: "u1",
    currentCondominiumId: "c1",
    availableYears: [2026],
    filterYear: 2026,
    charges: [charge({ id: "c1" }), charge({ id: "c2", status: "cancelled", openAmount: 0 })],
  });
  const footer = html.slice(html.lastIndexOf("registos"), html.indexOf("total lançado"));
  assertStringIncludes(footer, "100,00");
  assert(!footer.includes("200,00"), "cancelada não conta no total lançado");
  assertStringIncludes(html, "Cancelado");
});
