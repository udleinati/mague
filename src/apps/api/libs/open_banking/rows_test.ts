// Linhas da Enable Banking têm de sair iguais às do .xls: é isso que deixa a deteção de
// duplicados (import_hash) funcionar entre a ligação ao banco e os extratos por ficheiro.

import { assertEquals } from "@std/assert";
import * as XLSX from "xlsx";
import { parseNovoBancoXlsx } from "$api/libs/bank_import/novo_banco.ts";
import { importHash } from "$api/libs/bank_import/hash.ts";
import type { EbBalance, EbTransaction } from "./enable_banking.ts";
import { toStatementRows } from "./rows.ts";

function tx(
  date: string,
  amount: string,
  indicator: "CRDT" | "DBIT",
  description: string,
  status = "BOOK",
): EbTransaction {
  return {
    entry_reference: `${date}-${amount}`,
    transaction_amount: { amount, currency: "EUR" },
    credit_debit_indicator: indicator,
    status,
    booking_date: date,
    value_date: date,
    remittance_information: [description],
  };
}

const balance = (type: string, amount: string): EbBalance => ({
  balance_type: type,
  balance_amount: { amount, currency: "EUR" },
});

// Como o banco devolve: mais recente primeiro.
const TXS = [
  tx("2026-12-16", "350.18", "DBIT", "COBRANCA SDD ENERGIA"),
  tx("2026-12-13", "16.25", "DBIT", "TRF CRED SEPA+ P/ FORNECEDOR"),
  tx("2026-12-13", "40.52", "CRDT", "TRF DE CONDOMINO 1A"),
];
const BALANCES = [balance("ITAV", "999.00"), balance("CLBD", "1604.64")];

Deno.test("toStatementRows - reconstrói o saldo após cada movimento a partir do saldo contabilístico", () => {
  const { rows, warnings } = toStatementRows(TXS, BALANCES);
  assertEquals(warnings, []);
  assertEquals(rows.map((r) => [r.amountCents, r.balanceAfterCents]), [
    [-35018, 160464],
    [-1625, 195482],
    [4052, 197107],
  ]);
});

Deno.test("toStatementRows - mesmo import_hash que o .xls do mesmo período (sem duplicar)", async () => {
  const sheet = XLSX.utils.aoa_to_sheet([
    ["Data Operação", "Data Valor", "Tipo", "Descrição", "Débito", "Crédito", "Saldo Controlo"],
    [46372, 46372, "SDD", "COBRANCA SDD ENERGIA", 350.18, "-", 1604.64],
    [46369, 46369, "TRF", "TRF CRED SEPA+ P/ FORNECEDOR", 16.25, "-", 1954.82],
    [46369, 46369, "TRF", "TRF DE CONDOMINO 1A", "-", 40.52, 1971.07],
  ]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, "Movimentos");
  const xls = parseNovoBancoXlsx(
    new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" })),
  );

  const hashes = (rows: typeof xls.rows) =>
    Promise.all(rows.map((r) => importHash({ bankAccountId: "acc", ...r })));
  assertEquals(await hashes(toStatementRows(TXS, BALANCES).rows), await hashes(xls.rows));
});

Deno.test("toStatementRows - ordem do mais antigo para o mais recente dá o mesmo resultado", () => {
  const fromOldest = toStatementRows([...TXS].reverse(), BALANCES).rows;
  assertEquals(
    fromOldest,
    toStatementRows(TXS, BALANCES).rows.map((r, i) => ({
      ...r,
      rowNumber: fromOldest[i].rowNumber,
    })),
  );
});

Deno.test("toStatementRows - pendentes ficam de fora e não mexem no saldo", () => {
  const { rows } = toStatementRows(
    [tx("2026-12-17", "5.00", "DBIT", "PENDENTE", "PDNG"), ...TXS],
    BALANCES,
  );
  assertEquals(rows.length, 3);
  assertEquals(rows[0].balanceAfterCents, 160464);
});

Deno.test("toStatementRows - sem saldo contabilístico: linhas sem saldo e aviso", () => {
  const { rows, warnings } = toStatementRows(TXS, [balance("ITAV", "1604.64")]);
  assertEquals(rows.map((r) => r.balanceAfterCents), [null, null, null]);
  assertEquals(warnings.length, 1);
});
