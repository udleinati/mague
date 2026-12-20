-- 0070_charge_account_change_ledger.sql
--
-- Mudar a rubrica de uma despesa (trg_charge_account_change_ledger).
--
-- A promessa: corrigir depois deixa o ledger igual a ter acertado à primeira.
-- Dois condomínios recebem as mesmas operações - fatura paga, refaturação,
-- devolução por banco e nota de crédito compensada. Em 'cd_rcl_ok' a rubrica
-- nasce certa; em 'cd_rcl_fix' nasce errada (ou vazia) e é corrigida no fim.

BEGIN;
SELECT plan(9);

INSERT INTO core.condominium (id, name) VALUES ('cd_rcl_ok', 'Rubrica certa'), ('cd_rcl_fix', 'Rubrica corrigida');
INSERT INTO core.unit (id, condominium_id, designation, permillage)
SELECT 'u_' || c, 'cd_' || c, 'A', 1000 FROM unnest(ARRAY['rcl_ok', 'rcl_fix']) c;
INSERT INTO finance.bank_account (id, condominium_id, iban, bank_name, account_name)
SELECT 'ba_' || c, 'cd_' || c, 'PT50000700000000000' || (CASE c WHEN 'rcl_ok' THEN '000701' ELSE '000702' END), 'Banco', 'Conta'
  FROM unnest(ARRAY['rcl_ok', 'rcl_fix']) c;
INSERT INTO finance.chart_of_account (id, code, condominium_id, name, type, parent_code)
SELECT 'old_' || c, '62901', 'cd_' || c, 'Rubrica errada', 'expense', '629' FROM unnest(ARRAY['rcl_ok', 'rcl_fix']) c
UNION ALL
SELECT 'new_' || c, '62902', 'cd_' || c, 'Rubrica certa', 'expense', '629' FROM unnest(ARRAY['rcl_ok', 'rcl_fix']) c;

-- Uma fatura de 100 € com tudo o que lhe pode acontecer. `p_acc` = rubrica inicial.
CREATE FUNCTION pg_temp.despesa(c text, n text, p_acc text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO finance.charge (id, condominium_id, kind, nature, charge_type, status, scope, issue_date,
    competence_period, original_amount, expected_amount, open_amount, description, account_id, source_type, source_id)
  VALUES
    (n || '_fat_' || c, 'cd_' || c, 'payable', 'debit', 'expense', 'open', 'condominium', '2026-03-01', '2026-03-01',
     10000, 10000, 10000, 'Fatura', p_acc, NULL, NULL),
    (n || '_dev_' || c, 'cd_' || c, 'payable', 'credit', 'supplier_service', 'open', 'condominium', '2026-03-01', '2026-03-01',
     1500, 1500, 1500, 'Devolução', p_acc, 'supplier_refund', n || '_fat_' || c),
    (n || '_nc_' || c, 'cd_' || c, 'payable', 'credit', 'supplier_service', 'open', 'condominium', '2026-03-01', '2026-03-01',
     700, 700, 700, 'Nota de crédito', p_acc, 'supplier_refund', n || '_fat_' || c);
  INSERT INTO finance.charge (id, condominium_id, unit_id, kind, nature, charge_type, status, scope, issue_date,
    competence_period, original_amount, expected_amount, open_amount, description, account_id, source_type, source_id)
  VALUES (n || '_ref_' || c, 'cd_' || c, 'u_' || c, 'receivable', 'debit', 'refacturation', 'open', 'unit', '2026-03-01',
     '2026-03-01', 3000, 3000, 3000, 'Refaturação', p_acc, 'refacturation', n || '_fat_' || c);

  INSERT INTO finance.bank_transaction (id, condominium_id, bank_account_id, transaction_date, amount, description, status)
  VALUES (n || '_out_' || c, 'cd_' || c, 'ba_' || c, '2026-03-05', -9300, 'Pagamento', 'unreconciled'),
         (n || '_in_' || c, 'cd_' || c, 'ba_' || c, '2026-03-06', 1500, 'Devolução', 'unreconciled'),
         (n || '_qt_' || c, 'cd_' || c, 'ba_' || c, '2026-03-07', 3000, 'Fração paga', 'unreconciled');

  INSERT INTO finance.settlement (id, condominium_id, settlement_type, debit_charge_id, credit_charge_id,
    bank_transaction_id, amount, settlement_date, status)
  VALUES
    (n || '_s1_' || c, 'cd_' || c, 'bank_reconciliation', n || '_fat_' || c, NULL, n || '_out_' || c, 9300, '2026-03-05', 'active'),
    (n || '_s2_' || c, 'cd_' || c, 'bank_reconciliation', NULL, n || '_dev_' || c, n || '_in_' || c, 1500, '2026-03-06', 'active'),
    (n || '_s3_' || c, 'cd_' || c, 'charge_offset', n || '_fat_' || c, n || '_nc_' || c, NULL, 700, '2026-03-06', 'active'),
    (n || '_s4_' || c, 'cd_' || c, 'bank_reconciliation', n || '_ref_' || c, NULL, n || '_qt_' || c, 3000, '2026-03-07', 'active');
END $$;

-- Saldo por conta, só das contas que não estão a zero.
CREATE FUNCTION pg_temp.saldos(c text) RETURNS TABLE (account_code text, saldo int) LANGUAGE sql AS $$
  SELECT account_code::text, SUM(CASE direction WHEN 'debit' THEN amount ELSE -amount END)::int
    FROM finance.ledger WHERE condominium_id = 'cd_' || c
   GROUP BY 1 HAVING SUM(CASE direction WHEN 'debit' THEN amount ELSE -amount END) <> 0
   ORDER BY 1
$$;

SELECT pg_temp.despesa('rcl_ok', 'a', 'new_rcl_ok'), pg_temp.despesa('rcl_ok', 'b', 'new_rcl_ok');
SELECT pg_temp.despesa('rcl_fix', 'a', 'old_rcl_fix'), pg_temp.despesa('rcl_fix', 'b', NULL);

-- ═══ Antes de corrigir os dois ledgers têm de ser diferentes ═════════════════
SELECT ok(
  (SELECT saldo FROM pg_temp.saldos('rcl_fix') WHERE account_code = '62901') <> 0,
  'pré-condição: a rubrica errada tem saldo antes da correção'
);

UPDATE finance.charge SET account_id = 'new_rcl_fix' WHERE condominium_id = 'cd_rcl_fix';

-- ═══ Test: corrigir depois = ter acertado à primeira ═════════════════════════
SELECT results_eq(
  $$ SELECT * FROM pg_temp.saldos('rcl_fix') $$,
  $$ SELECT * FROM pg_temp.saldos('rcl_ok') $$,
  'rubrica errada ou vazia, corrigida no fim: os mesmos saldos que nascer certa'
);

SELECT is_empty(
  $$ SELECT ref_type, ref_id FROM finance.ledger WHERE entry_type = 'charge_reclassified' AND condominium_id = 'cd_rcl_fix'
      GROUP BY 1, 2 HAVING SUM(CASE direction WHEN 'debit' THEN amount ELSE -amount END) <> 0 $$,
  'cada correção tem débitos = créditos'
);

SELECT is_empty(
  $$ SELECT 1 FROM finance.ledger WHERE entry_type = 'charge_reclassified' AND condominium_id = 'cd_rcl_fix'
      AND account_code IN ('121', '122', '2113') $$,
  'mudar de rubrica não mexe no banco nem no que a fração deve'
);

-- ═══ Test: gravar a mesma rubrica não lança nada ═════════════════════════════
CREATE TEMP TABLE linhas_depois AS SELECT count(*)::int AS n FROM finance.ledger WHERE condominium_id = 'cd_rcl_fix';
UPDATE finance.charge SET account_id = 'new_rcl_fix', supplier_id = NULL WHERE condominium_id = 'cd_rcl_fix';
SELECT is(
  (SELECT count(*)::int FROM finance.ledger WHERE condominium_id = 'cd_rcl_fix'),
  (SELECT n FROM linhas_depois),
  'guardar sem mudar a rubrica não emite lançamentos'
);

-- ═══ Test: desfazer tudo depois da mudança deixa as contas a zero ════════════
-- A reversão e a anulação usam a rubrica atual; se a correção não levasse a
-- referência do settlement, ficava saldo na rubrica antiga.
UPDATE finance.settlement SET status = 'reversed' WHERE condominium_id LIKE 'cd_rcl_%';
UPDATE finance.charge SET status = 'cancelled' WHERE condominium_id LIKE 'cd_rcl_%';
SELECT is_empty($$ SELECT * FROM pg_temp.saldos('rcl_fix') $$, 'pagamento revertido e despesa anulada: tudo a zero');

-- ═══ Test: charge anulada já está a zero, muda sem lançar ════════════════════
TRUNCATE linhas_depois;
INSERT INTO linhas_depois SELECT count(*)::int FROM finance.ledger WHERE condominium_id = 'cd_rcl_fix';
UPDATE finance.charge SET account_id = 'old_rcl_fix' WHERE condominium_id = 'cd_rcl_fix';
SELECT is(
  (SELECT count(*)::int FROM finance.ledger WHERE condominium_id = 'cd_rcl_fix'),
  (SELECT n FROM linhas_depois),
  'despesa anulada muda de rubrica sem lançar'
);

-- ═══ Test: quota não tem rubrica de gasto ════════════════════════════════════
INSERT INTO finance.charge (id, condominium_id, unit_id, kind, nature, charge_type, status, scope, issue_date,
  competence_period, original_amount, expected_amount, open_amount, description)
VALUES ('rcl_quota', 'cd_rcl_fix', 'u_rcl_fix', 'receivable', 'debit', 'quota', 'open', 'unit', '2026-03-01', '2026-03-01',
  5000, 5000, 5000, 'Quota');
UPDATE finance.charge SET account_id = 'new_rcl_fix' WHERE id = 'rcl_quota';
SELECT is(
  (SELECT count(*)::int FROM finance.ledger WHERE ref_id = 'rcl_quota' AND entry_type = 'charge_reclassified'),
  0,
  'uma quota não passa para uma rubrica de despesa'
);

-- ═══ Test: ano fechado recusa ════════════════════════════════════════════════
INSERT INTO finance.charge (id, condominium_id, kind, nature, charge_type, status, scope, issue_date,
  competence_period, original_amount, expected_amount, open_amount, description, account_id)
VALUES ('rcl_2025', 'cd_rcl_fix', 'payable', 'debit', 'expense', 'open', 'condominium', '2025-03-01', '2025-03-01',
  5000, 5000, 5000, 'Fatura de 2025', 'old_rcl_fix');
INSERT INTO finance.fiscal_year (condominium_id, year, start_date, end_date, status)
VALUES ('cd_rcl_fix', 2025, '2025-01-01', '2025-12-31', 'closed');
SELECT throws_like(
  $$ UPDATE finance.charge SET account_id = 'new_rcl_fix' WHERE id = 'rcl_2025' $$,
  '%ano fiscal encerrado%',
  'contas de um ano fechado não mudam de rubrica'
);

SELECT * FROM finish();
ROLLBACK;
