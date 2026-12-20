-- 0069_fcr_transfer_budget.sql
--
-- Ligação transferência FCR -> orçamento: a parte da obra paga pelo fundo, que o
-- relatório de execução soma ao previsto. Ver ADR 0041.
--
-- Cobre o que a coluna promete ao nível da BD:
--   • só uma saída do FCR (to_ordinary) reforça um orçamento
--   • FK real e do mesmo condomínio (trg_tenant_guard)
--   • ligar NÃO mexe no ledger (é leitura, não dinheiro)
--   • a mudança fica no audit log com o autor dela, não com o da transferência

BEGIN;
SELECT plan(6);

INSERT INTO core.condominium (id, name) VALUES ('cd_fb_a', 'FCR Budget A'), ('cd_fb_b', 'FCR Budget B');
INSERT INTO core.budget (id, condominium_id, year, type, status) VALUES
  ('bg_fb_a', 'cd_fb_a', '2099', 'principal', 'approved'),
  ('bg_fb_b', 'cd_fb_b', '2099', 'principal', 'approved');
INSERT INTO finance.fcr_transfer (id, condominium_id, direction, amount_cents, transfer_date, reason, created_by) VALUES
  ('ft_fb_out', 'cd_fb_a', 'to_ordinary', 5000, '2099-03-01', 'Obra', '{"user_id":"u_criou"}'),
  ('ft_fb_in',  'cd_fb_a', 'to_fcr',      5000, '2099-03-02', 'Reforço', '{"user_id":"u_criou"}');

SELECT throws_ok(
  $$ UPDATE finance.fcr_transfer SET budget_id = 'bg_fb_a' WHERE id = 'ft_fb_in' $$,
  '23514', NULL,
  'reforçar o FCR não paga obra: to_fcr não aceita orçamento'
);

SELECT throws_ok(
  $$ UPDATE finance.fcr_transfer SET budget_id = 'bg_nao_existe' WHERE id = 'ft_fb_out' $$,
  '23503', NULL,
  'FK recusa um orçamento que não existe'
);

SELECT throws_ok(
  $$ UPDATE finance.fcr_transfer SET budget_id = 'bg_fb_b' WHERE id = 'ft_fb_out' $$,
  '23514', NULL,
  'orçamento de outro condomínio é recusado pelo tenant guard'
);

CREATE TEMP TABLE ledger_before AS SELECT count(*) AS n FROM finance.ledger;

SELECT lives_ok(
  $$ UPDATE finance.fcr_transfer SET budget_id = 'bg_fb_a', updated_by = '{"user_id":"u_ligou"}'
      WHERE id = 'ft_fb_out' $$,
  'saída do FCR liga-se ao orçamento do próprio condomínio'
);

SELECT is(
  (SELECT count(*) FROM finance.ledger), (SELECT n FROM ledger_before),
  'ligar não lança nada no ledger'
);

SELECT is(
  (SELECT actor ->> 'user_id' FROM audit.cdc_log
    WHERE table_name = 'fcr_transfer' AND row_id = 'ft_fb_out' AND action = 'update'
    ORDER BY id DESC LIMIT 1),
  'u_ligou',
  'o audit log atribui a ligação a quem a fez'
);

SELECT * FROM finish();
ROLLBACK;
