-- 0071_api_key.sql
--
-- API keys (ADR 0042) e hashes fora do log de auditoria. Registo das descargas por key.

BEGIN;
SELECT plan(11);

INSERT INTO core.condominium (id, name) VALUES ('cd_key', 'Key Test Condo');
INSERT INTO core."user" (id, email, password_hash)
  VALUES ('usr_key', 'key@test.pt', 'hash-antigo');
INSERT INTO core.api_key (id, condominium_id, user_id, name, key_hash, last4, expires_at)
  VALUES ('key_1', 'cd_key', 'usr_key', 'Teste', 'hash-da-key', 'abcd', now() + interval '1 day');

SELECT is((SELECT access FROM core.api_key WHERE id = 'key_1'), 'read',
  'sem nível escolhido, a key é só de leitura');

SELECT throws_ok(
  $$INSERT INTO core.api_key (condominium_id, user_id, name, key_hash, last4, expires_at)
    VALUES ('cd_key', 'usr_key', 'Outra', 'hash-da-key', 'abcd', now())$$,
  '23505', NULL, 'o mesmo hash não entra duas vezes');

SELECT throws_ok(
  $$UPDATE core.api_key SET access = 'admin' WHERE id = 'key_1'$$,
  '23514', NULL, 'só existem os níveis read e write');

UPDATE core."user" SET password_hash = 'hash-novo', password_changed_at = now()
  WHERE id = 'usr_key';
UPDATE core.api_key SET revoked_at = now() WHERE id = 'key_1';

SELECT cmp_ok(
  (SELECT count(*) FROM audit.cdc_log WHERE row_id IN ('usr_key', 'key_1')), '>=', 4::bigint,
  'criar e alterar contas e keys fica na auditoria');

SELECT is(
  (SELECT count(*) FROM audit.cdc_log
    WHERE row_id IN ('usr_key', 'key_1')
      AND (snapshot::text ~ 'hash' OR COALESCE(diff::text, '') ~ 'hash')),
  0::bigint, 'nenhum hash entra na auditoria');

SELECT ok(
  (SELECT diff -> 'after' ? 'password_changed_at' FROM audit.cdc_log
    WHERE row_id = 'usr_key' AND action = 'update' ORDER BY id DESC LIMIT 1),
  'a mudança de senha continua visível, sem o hash');

DELETE FROM core.api_key WHERE id = 'key_1';
DELETE FROM core."user" WHERE id = 'usr_key';
SELECT is(
  (SELECT count(*) FROM audit.cdc_log
    WHERE row_id IN ('usr_key', 'key_1') AND action = 'delete' AND snapshot::text ~ 'hash'),
  0::bigint, 'apagar também não deixa o hash na auditoria');

SELECT is(
  (SELECT count(*) FROM audit.cdc_log
    WHERE table_schema = 'core' AND table_name = 'user'
      AND (snapshot ? 'password_hash' OR diff -> 'before' ? 'password_hash'
           OR diff -> 'after' ? 'password_hash')),
  0::bigint, 'a migration apagou os hashes antigos');

-- Cada descarga diz quem (pessoa e key) e o quê; depois de registada, não muda.
INSERT INTO audit.api_key_download (condominium_id, actor, entity_type, entity_id, attachment_id)
  VALUES ('cd_key', '{"user_id":"usr_key","api_key_id":"key_1"}', 'document', 'doc_1', 'att_1');
SELECT throws_ok(
  $$INSERT INTO audit.api_key_download (condominium_id, actor, entity_type, entity_id, attachment_id)
    VALUES ('cd_key', '{"user_id":"usr_key"}', 'document', 'doc_1', 'att_1')$$,
  '23514', NULL, 'uma descarga sem a key não entra');
SELECT throws_ok(
  $$UPDATE audit.api_key_download SET attachment_id = 'att_2' WHERE attachment_id = 'att_1'$$,
  'P0001', NULL, 'o registo de uma descarga não se altera');
SELECT throws_ok(
  $$DELETE FROM audit.api_key_download WHERE attachment_id = 'att_1'$$,
  'P0001', NULL, 'nem se apaga');

SELECT * FROM finish();
ROLLBACK;
