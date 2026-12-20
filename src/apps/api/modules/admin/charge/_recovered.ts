// O que voltou de cada despesa: refaturado a frações + devolvido pelo fornecedor (ADR 0041).

import { sql } from "drizzle-orm";
import type { Postgres } from "$api/libs/postgres/postgres.ts";

/** Subquery por despesa de origem (`source_id`). Canceladas não contam. */
export const recoveredBySource = (condominiumId: string) =>
  sql`(
    SELECT r.source_id,
           SUM(r.original_amount) FILTER (WHERE r.source_type = 'refacturation') AS refactured_cents,
           SUM(r.original_amount) FILTER (WHERE r.source_type = 'supplier_refund') AS refunded_cents
    FROM finance.charge r
    WHERE r.condominium_id = ${condominiumId}
      AND r.source_type IN ('refacturation', 'supplier_refund')
      AND r.status <> 'cancelled'
    GROUP BY r.source_id
  )`;

/** Total recuperado por id de despesa; quem não está no mapa não recuperou nada. */
export async function loadRecoveredAmounts(
  postgres: Postgres,
  condominiumId: string,
): Promise<Map<string, number>> {
  const rows = await postgres.query((db) =>
    db.execute<{ source_id: string; recovered_cents: number }>(sql`
      SELECT back.source_id,
             (COALESCE(back.refactured_cents, 0) + COALESCE(back.refunded_cents, 0))::int
               AS recovered_cents
      FROM ${recoveredBySource(condominiumId)} back
      WHERE back.source_id IS NOT NULL
    `)
  );
  return new Map(rows.map((r) => [r.source_id, Number(r.recovered_cents)]));
}
