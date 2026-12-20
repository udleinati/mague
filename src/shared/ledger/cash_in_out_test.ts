import { assertEquals } from "@std/assert";
import { cashInOut } from "./cash_in_out.ts";

Deno.test("recebimento é entrada e pagamento é saída, ambos positivos", () => {
  assertEquals(cashInOut("bank_reconciliation", 5000), { inCents: 5000, outCents: 0 });
  assertEquals(cashInOut("bank_reconciliation", -3000), { inCents: 0, outCents: 3000 });
});

Deno.test("reverter um recebimento desconta da entrada, não vira saída", () => {
  // O dinheiro nunca saiu do banco: contar 50 € de entrada e 50 € de saída
  // inflava os dois totais do ano com um erro de conciliação já corrigido.
  const booked = cashInOut("bank_reconciliation", 5000);
  const undone = cashInOut("settlement_reversed", -5000);
  assertEquals(booked.inCents + undone.inCents, 0);
  assertEquals(undone.outCents, 0);
});

Deno.test("reverter um pagamento desconta da saída, não vira entrada", () => {
  const booked = cashInOut("bank_reconciliation", -3000);
  const undone = cashInOut("settlement_reversed", 3000);
  assertEquals(booked.outCents + undone.outCents, 0);
  assertEquals(undone.inCents, 0);
});

Deno.test("transferência entre bolsas soma zero no total e não gera -0", () => {
  assertEquals(cashInOut("fcrTransfer", 0), { inCents: 0, outCents: 0 });
});
