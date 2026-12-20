// Linhas candidatas de um extrato (ficheiro ou ligação ao banco) com `import_hash` e
// `is_duplicate` (já existe um bank_transaction com o mesmo hash nesta conta). Não grava nada.

import { Postgres } from "$api/libs/postgres/postgres.ts";
import type { ParseResult } from "$api/libs/bank_import/novo_banco.ts";
import { importHash } from "$api/libs/bank_import/hash.ts";

export async function previewRows(
  postgres: Postgres,
  condominiumId: string,
  bankAccountId: string,
  parsed: ParseResult,
) {
  const rowsWithHash = await Promise.all(parsed.rows.map(async (r) => ({
    ...r,
    import_hash: await importHash({
      bankAccountId: bankAccountId,
      transactionDate: r.transactionDate,
      amountCents: r.amountCents,
      description: r.description,
      balanceAfterCents: r.balanceAfterCents,
    }),
  })));

  const hashes = rowsWithHash.map((r) => r.import_hash);
  const existing = hashes.length > 0
    ? await postgres.query((db) =>
      db.query.bankTransaction.findMany({
        columns: { importHash: true },
        where: (e, ops) =>
          ops.and(
            ops.eq(e.condominiumId, condominiumId),
            ops.eq(e.bankAccountId, bankAccountId),
            ops.inArray(e.importHash, hashes),
          ),
      })
    )
    : [];
  const existingHashes = new Set(existing.map((r) => r.importHash));

  const rows = rowsWithHash.map((r) => ({
    ...r,
    is_duplicate: existingHashes.has(r.import_hash),
  }));

  const summary = {
    total: rows.length,
    new: rows.filter((r) => !r.is_duplicate).length,
    duplicates: rows.filter((r) => r.is_duplicate).length,
    warnings: parsed.warnings,
  };

  return { rows, summary };
}
