-- 0068_charge_cancel_ledger.sql
--
-- Anulação no ledger quando uma charge passa a 'cancelled' (fn_charge_au).
--
-- Cobre o que o trigger promete:
--   • débito cancelado: o lançamento inverso deixa as contas da charge a zero
--   • crédito cancelado: nada a anular (fn_charge_ai não lançou nada ao nascer);
--     antes lançava Dr 7888 / Cr 2782 sem origem e desequilibrava as contas
--   • refaturação cancelada: o gasto volta à conta da despesa, não a 7888
--   • quota com FCR cancelada: a parte FCR sai de 723, não de 721

BEGIN;
SELECT plan(5);

INSERT INTO core.condominium (id, name) VALUES ('cd_ccl', 'Charge Cancel Ledger Test');
INSERT INTO core.unit (id, condominium_id, designation, permillage)
VALUES ('u_ccl', 'cd_ccl', 'A', 1000);

-- ═══ Test 1: débito cancelado anula o lançamento da criação ══════════════════
INSERT INTO finance.charge (id, condominium_id, unit_id, kind, nature, charge_type, status,
  scope, issue_date, competence_period,
  original_amount, expected_amount, open_amount, description)
VALUES ('ch_ccl_deb', 'cd_ccl', 'u_ccl', 'receivable', 'debit', 'opening_balance_debit', 'open',
  'unit', '2099-03-01', '2099-03-01',
  12000, 12000, 12000, 'Dívida lançada por engano');

UPDATE finance.charge SET status = 'cancelled' WHERE id = 'ch_ccl_deb';

SELECT is(
  (SELECT count(*)::int FROM finance.ledger
    WHERE ref_type = 'charge' AND ref_id = 'ch_ccl_deb' AND entry_type = 'charge_cancelled'),
  2,
  'débito cancelado emite as duas linhas de charge_cancelled'
);

SELECT is(
  (SELECT COALESCE(SUM(CASE direction WHEN 'debit' THEN amount ELSE -amount END), 0)::int
     FROM finance.ledger WHERE ref_type = 'charge' AND ref_id = 'ch_ccl_deb'
     GROUP BY account_code HAVING SUM(CASE direction WHEN 'debit' THEN amount ELSE -amount END) <> 0
     LIMIT 1),
  NULL,
  'débito cancelado: cada conta da charge fica a zero'
);

-- ═══ Test 2: crédito cancelado não lança nada ═══════════════════════════════
INSERT INTO finance.charge (id, condominium_id, unit_id, kind, nature, charge_type, status,
  scope, issue_date, competence_period,
  original_amount, expected_amount, open_amount, description)
VALUES ('ch_ccl_cred', 'cd_ccl', 'u_ccl', 'receivable', 'credit', 'credit_adjustment', 'open',
  'unit', '2099-03-01', '2099-03-01',
  3000, 3000, 3000, 'Crédito lançado por engano');

UPDATE finance.charge SET status = 'cancelled' WHERE id = 'ch_ccl_cred';

SELECT is(
  (SELECT count(*)::int FROM finance.ledger WHERE ref_type = 'charge' AND ref_id = 'ch_ccl_cred'),
  0,
  'crédito cancelado não deixa lançamentos sem origem no ledger'
);

-- ═══ Test 3: refaturação cancelada devolve o gasto à conta da despesa ════════
INSERT INTO finance.chart_of_account (id, code, condominium_id, name, type, parent_code)
VALUES ('acc_ccl', '62401', 'cd_ccl', 'Energia', 'expense', '624');

INSERT INTO finance.charge (id, condominium_id, kind, nature, charge_type, status,
  scope, issue_date, competence_period,
  original_amount, expected_amount, open_amount, description, account_id)
VALUES ('ch_ccl_src', 'cd_ccl', 'payable', 'debit', 'supplier_service', 'open',
  'condominium', '2099-03-01', '2099-03-01',
  24000, 24000, 24000, 'Eletricidade', 'acc_ccl');

INSERT INTO finance.charge (id, condominium_id, unit_id, kind, nature, charge_type, status,
  scope, issue_date, competence_period,
  original_amount, expected_amount, open_amount, description, account_id,
  source_type, source_id)
VALUES ('ch_ccl_ref', 'cd_ccl', 'u_ccl', 'receivable', 'debit', 'refacturation', 'open',
  'unit', '2099-03-01', '2099-03-01',
  6000, 6000, 6000, 'Refaturação à fração errada', 'acc_ccl',
  'refacturation', 'ch_ccl_src');

UPDATE finance.charge SET status = 'cancelled' WHERE id = 'ch_ccl_ref';

SELECT is_empty(
  $$SELECT account_code FROM finance.ledger WHERE ref_type = 'charge' AND ref_id = 'ch_ccl_ref'
     GROUP BY account_code HAVING SUM(CASE direction WHEN 'debit' THEN amount ELSE -amount END) <> 0$$,
  'refaturação cancelada: cada conta fica a zero (o gasto volta à rubrica da despesa)'
);

-- ═══ Test 4: quota com FCR cancelada anula as duas pernas de receita ════════
INSERT INTO core.budget (id, condominium_id, year, status, type, fcr_percentage)
VALUES ('bg_ccl', 'cd_ccl', 2099, 'approved', 'principal', 10.00);

INSERT INTO finance.charge (id, condominium_id, unit_id, kind, nature, charge_type, status,
  scope, issue_date, competence_period,
  original_amount, expected_amount, open_amount, description, source_type, source_id)
VALUES ('ch_ccl_quo', 'cd_ccl', 'u_ccl', 'receivable', 'debit', 'quota', 'open',
  'unit', '2099-03-01', '2099-03-01',
  11000, 11000, 11000, 'Quota lançada por engano', 'budget', 'bg_ccl');

UPDATE finance.charge SET status = 'cancelled' WHERE id = 'ch_ccl_quo';

SELECT is_empty(
  $$SELECT account_code FROM finance.ledger WHERE ref_type = 'charge' AND ref_id = 'ch_ccl_quo'
     GROUP BY account_code HAVING SUM(CASE direction WHEN 'debit' THEN amount ELSE -amount END) <> 0$$,
  'quota com FCR cancelada: 721 e 723 ficam a zero'
);

SELECT * FROM finish();
ROLLBACK;
