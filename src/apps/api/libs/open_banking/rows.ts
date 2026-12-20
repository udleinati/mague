// Movimentos da Enable Banking -> linhas de extrato iguais às do .xls do Novo Banco (ADR 0043).

import type { ParsedRow, ParseResult } from "$api/libs/bank_import/novo_banco.ts";
import { parseEurosToCents } from "$shared/money/parse_euros.ts";
import type { EbBalance, EbTransaction } from "./enable_banking.ts";

// Saldo contabilístico (fecho ou intradiário): exclui pendentes, como os movimentos BOOK.
const BOOKED_BALANCE_TYPES = ["CLBD", "ITBD"];

/**
 * O banco não dá o saldo após cada movimento: reconstrói-se do saldo contabilístico atual
 * para trás, pela ordem do banco. Com ele, o import_hash é o mesmo das linhas do .xls.
 */
export function toStatementRows(
  transactions: EbTransaction[],
  balances: EbBalance[],
): ParseResult {
  const warnings: string[] = [];
  const booked = BOOKED_BALANCE_TYPES
    .map((type) => balances.find((b) => b.balance_type === type))
    .find((b) => b !== undefined);
  let running = booked
    ? parseEurosToCents(booked.balance_amount.amount, { allowNegative: true })
    : null;
  if (running === null) {
    warnings.push(
      "O banco não deu o saldo contabilístico: sem saldo por movimento, os duplicados de extratos importados por ficheiro podem não ser detetados.",
    );
  }

  // Mais recente primeiro; dentro do mesmo dia vale a ordem do banco (sort estável).
  const first = transactions[0]?.booking_date ?? "";
  const last = transactions.at(-1)?.booking_date ?? "";
  const ordered = (first < last ? [...transactions].reverse() : [...transactions])
    .sort((a, b) => (b.booking_date ?? "").localeCompare(a.booking_date ?? ""));

  const rows: ParsedRow[] = [];
  for (const [i, t] of ordered.entries()) {
    if (t.status !== "BOOK") continue;
    const abs = parseEurosToCents(t.transaction_amount.amount);
    if (abs === null || !t.booking_date) {
      warnings.push(`Movimento ${i + 1}: sem valor ou data, ignorado (saldos anteriores omitidos)`);
      running = null;
      continue;
    }
    const amountCents = t.credit_debit_indicator === "DBIT" ? -abs : abs;
    rows.push({
      transactionDate: t.booking_date,
      valueDate: t.value_date,
      kind: "",
      description: (t.remittance_information ?? []).join(" ").trim(),
      amountCents,
      balanceAfterCents: running,
      rowNumber: i + 1,
    });
    if (running !== null) running -= amountCents;
  }
  return { rows, warnings };
}
