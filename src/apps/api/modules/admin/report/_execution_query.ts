// Leituras partilhadas por "Execução do orçamento" (por ano) e "Execução por
// Ata". A partir do orçamento, os dois lados:
//
//   RECEITA - quotas geradas por esse orçamento. Ligação exata:
//             charge.source_type='budget' AND source_id=budget.id.
//   DESPESA - sem ligação nativa: etiqueta ou inferência (ver _impute.ts).

import { sql } from "drizzle-orm";
import type { Postgres } from "$api/libs/postgres/postgres.ts";
import { recoveredBySource } from "../charge/_recovered.ts";
import type { BudgetLineRow, BudgetRow, PayableRow } from "./_budget_execution.ts";

/** Lista de valores para `IN (...)` em SQL cru - um placeholder por item. */
const inList = (values: string[]) => sql.join(values.map((v) => sql`${v}`), sql`, `);

export interface AgendaRefRow extends Record<string, unknown> {
  assembly_id: string;
  assembly_type: string;
  minutes_number: string | null;
  scheduled_at: string;
  held_at: string | null;
  assembly_status: string;
  agenda_item_id: string;
  sequence: number;
  subject: string;
  approved: boolean | null;
  budget_id: string;
}

export interface QuotaUnitRow extends Record<string, unknown> {
  budget_id: string;
  unit_id: string;
  designation: string;
  charge_count: number;
  issued_cents: number;
  settled_cents: number;
  open_cents: number;
}

interface PreviousYearExpenseRow extends Record<string, unknown> {
  id: string;
  code: string | null;
  description: string;
  account_name: string | null;
  supplier_name: string | null;
  competence_period: string;
  paid_on: string;
  paid_cents: number;
}

/** Todos os orçamentos do condomínio: a imputação precisa de saber quem mais disputa a rubrica. */
export function loadBudgets(postgres: Postgres, condominiumId: string) {
  return postgres.query((db) =>
    db.execute<BudgetRow>(sql`
      SELECT b.id, b.year, b.type, b.status, b.notes, b.installments,
             b.fcr_percentage::float8 AS fcr_percentage,
             b.approved_at::text AS approved_at,
             COALESCE((
               SELECT SUM(t.amount_cents) FROM finance.fcr_transfer t WHERE t.budget_id = b.id
             ), 0)::int AS fcr_reinforcement_cents
      FROM core.budget b
      WHERE b.condominium_id = ${condominiumId}
        AND b.deleted_at IS NULL
      ORDER BY b.year, b.type, b.approved_at, b.id
    `)
  );
}

/** Pontos da ordem do dia que apontam a um orçamento, com a respetiva Ata. */
export function loadAgendaRefs(postgres: Postgres, condominiumId: string) {
  return postgres.query((db) =>
    db.execute<AgendaRefRow>(sql`
      SELECT a.id                    AS assembly_id,
             a.type                  AS assembly_type,
             a.minutes_number,
             a.scheduled_at::text    AS scheduled_at,
             a.held_at::text         AS held_at,
             a.status                AS assembly_status,
             ai.id                   AS agenda_item_id,
             ai.sequence,
             ai.subject,
             ai.approved,
             b.id                    AS budget_id
      FROM core.assembly_agenda_item ai
      JOIN core.assembly a ON a.id = ai.assembly_id
      JOIN core.budget b   ON b.id = ai.ref_id AND b.condominium_id = a.condominium_id
      WHERE a.condominium_id = ${condominiumId}
        AND a.deleted_at IS NULL
        AND ai.deleted_at IS NULL
        AND b.deleted_at IS NULL
        AND ai.ref_type = 'budget'
      ORDER BY a.scheduled_at, ai.sequence
    `)
  );
}

export function loadBudgetLines(postgres: Postgres, budgetIds: string[]) {
  if (budgetIds.length === 0) return Promise.resolve([] as BudgetLineRow[]);
  return postgres.query((db) =>
    db.execute<BudgetLineRow>(sql`
      SELECT bl.budget_id, bl.account_id, coa.code AS account_code,
             coa.name AS account_name, bl.annual_amount
      FROM core.budget_line bl
      JOIN finance.chart_of_account coa ON coa.id = bl.account_id
      WHERE bl.deleted_at IS NULL
        AND bl.budget_id IN (${inList(budgetIds)})
      ORDER BY coa.code
    `)
  );
}

/**
 * Despesas dos anos pedidos, mais as etiquetadas com estes orçamentos noutro ano.
 * Refaturações e devoluções vêm somadas na despesa de origem; um crédito sem
 * origem conhecida sai em linha própria.
 */
export function loadPayables(
  postgres: Postgres,
  condominiumId: string,
  budgetIds: string[],
  years: string[],
) {
  if (years.length === 0) return Promise.resolve([] as PayableRow[]);
  const tagged = budgetIds.length > 0 ? sql`OR c.budget_id IN (${inList(budgetIds)})` : sql``;
  return postgres.query((db) =>
    db.execute<PayableRow>(sql`
      SELECT c.id, c.code, c.description, c.invoice_number, c.nature,
             c.account_id, coa.code AS account_code, coa.name AS account_name,
             c.budget_id,
             c.competence_period::text AS competence_period,
             c.due_date::text          AS due_date,
             c.status, c.original_amount, c.settled_amount, c.open_amount,
             COALESCE(back.refactured_cents, 0)::int AS refactured_cents,
             COALESCE(back.refunded_cents, 0)::int   AS refunded_cents,
             s.name AS supplier_name
      FROM finance.charge c
      LEFT JOIN finance.chart_of_account coa ON coa.id = c.account_id
      LEFT JOIN core.supplier s ON s.id = c.supplier_id
      LEFT JOIN ${recoveredBySource(condominiumId)} back ON back.source_id = c.id
      WHERE c.condominium_id = ${condominiumId}
        AND c.kind = 'payable'
        AND c.status <> 'cancelled'
        AND c.source_type IS DISTINCT FROM 'supplier_refund'
        AND (TO_CHAR(c.competence_period, 'YYYY') IN (${inList(years)}) ${tagged})
      ORDER BY c.competence_period, c.code
    `)
  );
}

/**
 * Despesas de anos anteriores pagas neste: saíram do caixa dele, mas o gasto é do
 * ano a que respeitam. Uma etiquetada num orçamento deste ano já conta nele.
 */
export async function loadPreviousYearExpenses(
  postgres: Postgres,
  condominiumId: string,
  year: number,
  budgetIds: string[],
) {
  const untagged = budgetIds.length > 0
    ? sql`AND (c.budget_id IS NULL OR c.budget_id NOT IN (${inList(budgetIds)}))`
    : sql``;
  const rows = await postgres.query((db) =>
    db.execute<PreviousYearExpenseRow>(sql`
      SELECT c.id, c.code, c.description,
             coa.name                     AS account_name,
             s.name                       AS supplier_name,
             c.competence_period::text    AS competence_period,
             MAX(st.settlement_date)::text AS paid_on,
             SUM(st.amount)::int          AS paid_cents
      FROM finance.settlement st
      JOIN finance.charge c ON c.id = st.debit_charge_id
      LEFT JOIN finance.chart_of_account coa ON coa.id = c.account_id
      LEFT JOIN core.supplier s ON s.id = c.supplier_id
      WHERE c.condominium_id = ${condominiumId}
        AND c.kind = 'payable' AND c.nature = 'debit' AND c.status <> 'cancelled'
        AND st.settlement_type = 'bank_reconciliation' AND st.status = 'active'
        AND c.competence_period < ${`${year}-01-01`}
        AND st.settlement_date >= ${`${year}-01-01`}
        AND st.settlement_date < ${`${year + 1}-01-01`}
        ${untagged}
      GROUP BY c.id, coa.name, s.name
      ORDER BY paid_on, c.code
    `)
  );
  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    description: r.description,
    accountName: r.account_name,
    supplierName: r.supplier_name,
    competencePeriod: r.competence_period,
    paidOn: r.paid_on,
    paidCents: Number(r.paid_cents),
  }));
}

/** Quotas por fração, por orçamento de origem. */
export function loadQuotaUnits(
  postgres: Postgres,
  condominiumId: string,
  budgetIds: string[],
) {
  if (budgetIds.length === 0) return Promise.resolve([] as QuotaUnitRow[]);
  return postgres.query((db) =>
    db.execute<QuotaUnitRow>(sql`
      SELECT c.source_id            AS budget_id,
             c.unit_id,
             u.designation,
             COUNT(*)::int          AS charge_count,
             SUM(c.original_amount)::int AS issued_cents,
             SUM(c.settled_amount)::int  AS settled_cents,
             SUM(c.open_amount)::int     AS open_cents
      FROM finance.charge c
      JOIN core.unit u ON u.id = c.unit_id
      WHERE c.condominium_id = ${condominiumId}
        AND c.kind = 'receivable'
        AND c.nature = 'debit'
        AND c.status <> 'cancelled'
        AND c.source_type = 'budget'
        AND c.source_id IN (${inList(budgetIds)})
      GROUP BY c.source_id, c.unit_id, u.designation
      ORDER BY LENGTH(u.designation), u.designation
    `)
  );
}
