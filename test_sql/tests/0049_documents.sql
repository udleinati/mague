-- 0049_documents.sql - invariantes de core.document_folder e core.document.
--
-- Cobre:
--   1. Pasta nova nasce privada: nada aparece no portal sem o admin decidir.
--   2. Nome da pasta único por condomínio (sem distinguir maiúsculas), só entre as ativas.
--   3. Documento vive sempre numa pasta do mesmo condomínio (FK + tenant guard).
--   4. Data do documento opcional e sem valor por omissão.
--   5. Audit automático e soft-delete preservam o histórico.

BEGIN;
SELECT plan(13);

INSERT INTO core.condominium (id, name) VALUES ('cd_doc', 'Doc Test'), ('cd_doc2', 'Outro');

-- ═══ 1: pasta nova é privada ═════════════════════════════════════════════════
INSERT INTO core.document_folder (id, condominium_id, name, created_by)
  VALUES ('f1', 'cd_doc', 'Atas', '{"id":"u"}'::jsonb);
SELECT is(
  (SELECT is_public FROM core.document_folder WHERE id = 'f1'),
  false,
  'Pasta nova nasce privada (is_public default false)'
);

-- ═══ 2: nome único por condomínio ════════════════════════════════════════════
SELECT throws_ok(
  $$ INSERT INTO core.document_folder (condominium_id, name, created_by)
     VALUES ('cd_doc', 'ATAS', '{"id":"u"}'::jsonb) $$,
  '23505',
  NULL,
  'Duas pastas ativas com o mesmo nome (só muda a capitalização) são recusadas'
);
SELECT lives_ok(
  $$ INSERT INTO core.document_folder (condominium_id, name, created_by)
     VALUES ('cd_doc2', 'Atas', '{"id":"u"}'::jsonb) $$,
  'Outro condomínio pode ter uma pasta com o mesmo nome'
);
UPDATE core.document_folder SET deleted_at = now() WHERE id = 'f1';
SELECT lives_ok(
  $$ INSERT INTO core.document_folder (id, condominium_id, name, created_by)
     VALUES ('f2', 'cd_doc', 'Atas', '{"id":"u"}'::jsonb) $$,
  'O nome de uma pasta apagada pode ser reutilizado'
);
SELECT throws_ok(
  $$ INSERT INTO core.document_folder (condominium_id, name, created_by)
     VALUES ('cd_doc', '   ', '{"id":"u"}'::jsonb) $$,
  '23514',
  NULL,
  'Pasta sem nome é recusada'
);

-- ═══ 3: documento numa pasta do mesmo condomínio ═════════════════════════════
INSERT INTO core.document (id, condominium_id, folder_id, name, created_by)
  VALUES ('d1', 'cd_doc', 'f2', 'Ata 1', '{"id":"u"}'::jsonb);
SELECT is(
  (SELECT folder_id FROM core.document WHERE id = 'd1'),
  'f2',
  'Documento guarda a pasta'
);
SELECT throws_ok(
  $$ INSERT INTO core.document (condominium_id, name, created_by)
     VALUES ('cd_doc', 'Sem pasta', '{"id":"u"}'::jsonb) $$,
  '23502',
  NULL,
  'Documento sem pasta é recusado'
);
SELECT throws_ok(
  $$ INSERT INTO core.document (condominium_id, folder_id, name, created_by)
     VALUES ('cd_doc', 'nao_existe', 'X', '{"id":"u"}'::jsonb) $$,
  '23503',
  NULL,
  'Pasta inexistente é recusada pela FK'
);
SELECT throws_ok(
  $$ INSERT INTO core.document (condominium_id, folder_id, name, created_by)
     VALUES ('cd_doc', (SELECT id FROM core.document_folder WHERE condominium_id = 'cd_doc2'),
             'Cruzado', '{"id":"u"}'::jsonb) $$,
  '23514',
  NULL,
  'Documento não pode ficar numa pasta de outro condomínio (tenant guard)'
);

-- ═══ 4: data opcional ════════════════════════════════════════════════════════
SELECT is(
  (SELECT document_date FROM core.document WHERE id = 'd1'),
  NULL::date,
  'Sem data indicada, a data fica vazia (plantas e regulamentos não têm)'
);

-- ═══ 5: ficheiro, audit e soft-delete ════════════════════════════════════════
SELECT lives_ok(
  $$ INSERT INTO core.attachment (condominium_id, entity_type, entity_id, filename, mime_type,
                                   storage_key, file_size, created_by)
     VALUES ('cd_doc', 'document', 'd1', 'ata.pdf', 'application/pdf',
             'cd_doc/documents/d1/x.pdf', 1024, '{"id":"u"}'::jsonb) $$,
  'O ficheiro do documento é um core.attachment (entity_type=document)'
);
SELECT is(
  (SELECT count(*)::int FROM audit.cdc_log WHERE table_name = 'document_folder' AND row_id = 'f1'),
  2, -- INSERT + UPDATE (soft-delete)
  'Audit captou a criação e o apagar da pasta'
);
UPDATE core.document SET deleted_at = now() WHERE id = 'd1';
SELECT is(
  (SELECT count(*)::int FROM core.document WHERE id = 'd1'),
  1,
  'Soft-delete preserva o documento'
);

SELECT * FROM finish();
ROLLBACK;
