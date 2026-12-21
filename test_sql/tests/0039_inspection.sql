-- 0039_inspection.sql
--
-- Item de inspeção (o que se inspeciona) e inspeções feitas:
--   • Defaults do item (aviso 30 dias, ativo) e limites de periodicidade/aviso
--   • valid_until calculado pela BD a partir da data e da validade em meses
--   • Inspeção sem item ou sem data é recusada; o código I + base-36 é do item
--   • Tenant guard: inspeção não aponta para item de outro condomínio
--   • Audit capta escritas no item

BEGIN;
SELECT plan(14);

-- ═══ Setup ════════════════════════════════════════════════════════════════════
INSERT INTO core.condominium (id, name) VALUES ('cd_insp', 'Inspection Test'), ('cd_other', 'Outro');
INSERT INTO core.inspection_item (id, condominium_id, name, validity_months, created_by)
VALUES ('it_t1', 'cd_insp', 'Extintores', 12, '{"user_id":"usr_test"}'::jsonb),
       ('it_other', 'cd_other', 'Elevador', 24, '{}'::jsonb);

-- ═══ Item: defaults e limites ═════════════════════════════════════════════════
SELECT is(
  (SELECT notify_days_before FROM core.inspection_item WHERE id = 'it_t1'),
  30,
  'item: aviso por omissão de 30 dias'
);
SELECT is(
  (SELECT is_active FROM core.inspection_item WHERE id = 'it_t1'),
  true,
  'item: nasce ativo'
);
SELECT throws_ok(
  $$ INSERT INTO core.inspection_item (condominium_id, name, validity_months, created_by)
     VALUES ('cd_insp', 'X', 0, '{}'::jsonb) $$,
  '23514', NULL,
  'item: periodicidade de 0 meses recusada'
);
SELECT throws_ok(
  $$ INSERT INTO core.inspection_item (condominium_id, name, validity_months, created_by)
     VALUES ('cd_insp', 'X', 121, '{}'::jsonb) $$,
  '23514', NULL,
  'item: periodicidade acima de 10 anos recusada'
);
SELECT throws_ok(
  $$ INSERT INTO core.inspection_item (condominium_id, name, validity_months, notify_days_before,
                                       created_by)
     VALUES ('cd_insp', 'X', 12, 366, '{}'::jsonb) $$,
  '23514', NULL,
  'item: aviso acima de 365 dias recusado'
);

-- ═══ Inspeção: validade calculada ═════════════════════════════════════════════
INSERT INTO core.inspection (id, condominium_id, inspection_item_id, done_date, validity_months,
                             created_by)
VALUES ('insp_t1', 'cd_insp', 'it_t1', '2025-12-23', 12, '{}'::jsonb),
       ('insp_leap', 'cd_insp', 'it_t1', '2024-02-29', 12, '{}'::jsonb);

SELECT is(
  (SELECT valid_until FROM core.inspection WHERE id = 'insp_t1'),
  '2026-12-23'::date,
  'valid_until = data da inspeção + validade em meses'
);
SELECT is(
  (SELECT valid_until FROM core.inspection WHERE id = 'insp_leap'),
  '2025-02-28'::date,
  'valid_until a partir de 29/02 cai no último dia de fevereiro'
);

UPDATE core.inspection SET validity_months = 24 WHERE id = 'insp_t1';
SELECT is(
  (SELECT valid_until FROM core.inspection WHERE id = 'insp_t1'),
  '2027-12-23'::date,
  'mudar a validade recalcula valid_until'
);

SELECT throws_ok(
  $$ UPDATE core.inspection SET valid_until = '2099-01-01' WHERE id = 'insp_t1' $$,
  '428C9', NULL,
  'valid_until não se escreve à mão'
);

SELECT is(
  (SELECT code FROM core.inspection_item WHERE id = 'it_t1'),
  'I001',
  'item recebe código I + base-36, o primeiro do condomínio'
);
INSERT INTO core.inspection_item (id, condominium_id, name, validity_months, created_by)
VALUES ('it_t2', 'cd_insp', 'Elevador', 24, '{}'::jsonb);
SELECT is(
  (SELECT code FROM core.inspection_item WHERE id = 'it_t2'),
  'I002',
  'as inspeções não gastam números: o item seguinte é I002'
);

-- ═══ Inspeção: obrigatórios e tenant guard ════════════════════════════════════
SELECT throws_ok(
  $$ INSERT INTO core.inspection (condominium_id, done_date, validity_months, created_by)
     VALUES ('cd_insp', '2026-01-01', 12, '{}'::jsonb) $$,
  '23502', NULL,
  'inspeção sem item recusada'
);
SELECT throws_ok(
  $$ INSERT INTO core.inspection (condominium_id, inspection_item_id, done_date, validity_months,
                                  created_by)
     VALUES ('cd_insp', 'it_other', '2026-01-01', 12, '{}'::jsonb) $$,
  '23514', NULL,
  'inspeção não aponta para item de outro condomínio'
);

-- ═══ Audit ════════════════════════════════════════════════════════════════════
UPDATE core.inspection_item SET name = 'Extintores (Bloco 2)', updated_by = '{}'::jsonb
 WHERE id = 'it_t1';
SELECT is(
  (SELECT diff->'after'->>'name' FROM audit.cdc_log
     WHERE table_name = 'inspection_item' AND row_id = 'it_t1' AND action = 'update'
     ORDER BY id DESC LIMIT 1),
  'Extintores (Bloco 2)',
  'audit.cdc_log capta a alteração do item'
);

SELECT * FROM finish();
ROLLBACK;
