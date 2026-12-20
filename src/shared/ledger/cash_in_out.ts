// Entradas e saídas de caixa a partir de um lançamento assinado (+ entra, - sai).
// Reverter uma conciliação não move dinheiro: desconta do lado onde entrou.

export interface CashInOut {
  inCents: number;
  outCents: number;
}

export function cashInOut(entryType: string, cents: number): CashInOut {
  const isInflow = entryType === "settlement_reversed" ? cents < 0 : cents > 0;
  // `|| 0` evita -0, que formatMoney mostraria como "-0,00 €".
  return isInflow ? { inCents: cents, outCents: 0 } : { inCents: 0, outCents: -cents || 0 };
}
