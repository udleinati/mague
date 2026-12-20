-- 009_api_key.sql
-- API key que um administrador cria para dar a uma IA (ADR 0042), e hashes fora do
-- log de auditoria: os novos deixam de entrar e os antigos são apagados.

CREATE TABLE core.api_key (
    id text DEFAULT public.nanoid(10) PRIMARY KEY,
    condominium_id text NOT NULL REFERENCES core.condominium (id),
    user_id text NOT NULL REFERENCES core."user" (id),
    name varchar(60) NOT NULL,
    key_hash text NOT NULL UNIQUE,
    last4 varchar(4) NOT NULL,
    access varchar(10) DEFAULT 'read' NOT NULL,
    -- Cópia da data da password na criação: se mudar, a key deixa de ser aceite.
    password_changed_at timestamptz,
    expires_at timestamptz NOT NULL,
    last_used_at timestamptz,
    revoked_at timestamptz,
    created_by jsonb DEFAULT '{}'::jsonb NOT NULL,
    updated_by jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT api_key_access_check CHECK (access IN ('read', 'write')),
    CONSTRAINT api_key_created_by_object_check CHECK (jsonb_typeof(created_by) = 'object'),
    CONSTRAINT api_key_updated_by_object_check CHECK (jsonb_typeof(updated_by) = 'object')
);

CREATE INDEX api_key_user_idx ON core.api_key (user_id, condominium_id);

-- Mesmo CREATE OR REPLACE do component 013 (ADR 0008).
CREATE OR REPLACE FUNCTION audit.fn_log_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_old       jsonb;
  v_new       jsonb;
  v_action    text;
  v_actor     jsonb;
  v_actor_id  text;
  v_condo_id  text;
  v_row_id    text;
  v_diff      jsonb;
  v_snapshot  jsonb;
  v_before    jsonb;
  v_after     jsonb;
  -- Hashes nunca entram no log de auditoria.
  v_secrets   constant text[] := ARRAY['password_hash', 'key_hash'];
BEGIN
  -- Skip tabelas marcadas (defesa extra; o attach já filtra por skip_list,
  -- mas se alguém attachar manualmente fica seguro).
  IF EXISTS (
    SELECT 1 FROM audit.cdc_skip_list
    WHERE schema_name = TG_TABLE_SCHEMA AND table_name = TG_TABLE_NAME
  ) THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  -- to_jsonb(record)->'col' devolve JSONB 'null' (não SQL NULL) para colunas
  -- SQL NULL - por isso usamos NULLIF para tratar JSON null como ausência.
  IF TG_OP = 'INSERT' THEN
    v_action   := 'insert';
    v_new      := to_jsonb(NEW) - v_secrets;
    v_actor    := NULLIF(v_new -> 'created_by', 'null'::jsonb);
    v_snapshot := v_new;
  ELSIF TG_OP = 'UPDATE' THEN
    v_action := 'update';
    v_new    := to_jsonb(NEW) - v_secrets;
    v_old    := to_jsonb(OLD) - v_secrets;
    -- Em soft-delete (deleted_by passa de NULL para valor), prioriza deleted_by
    v_actor  := COALESCE(
      NULLIF(v_new -> 'deleted_by', 'null'::jsonb),
      NULLIF(v_new -> 'updated_by', 'null'::jsonb)
    );
    -- diff: apenas as colunas que mudaram, com valores antes/depois.
    SELECT jsonb_object_agg(key, v_old -> key),
           jsonb_object_agg(key, v_new -> key)
      INTO v_before, v_after
      FROM jsonb_each(v_new) AS kv(key, value)
      WHERE kv.value IS DISTINCT FROM (v_old -> kv.key);
    IF v_before IS NOT NULL THEN
      v_diff := jsonb_build_object('before', v_before, 'after', v_after);
    END IF;
    v_snapshot := v_new;
  ELSE -- DELETE
    v_action   := 'delete';
    v_old      := to_jsonb(OLD) - v_secrets;
    v_actor    := NULLIF(v_old -> 'deleted_by', 'null'::jsonb);
    v_snapshot := v_old;  -- estado pré-delete preservado
  END IF;

  -- Fallback para GUC quando a tabela não tem actorColumn ou actor está vazio.
  -- ADR 0011: chave canónica é `user_id` (não `id`).
  IF v_actor IS NULL OR v_actor = '{}'::jsonb THEN
    v_actor_id := nullif(current_setting('app.user_id', true), '');
    IF v_actor_id IS NOT NULL THEN
      v_actor := jsonb_strip_nulls(jsonb_build_object(
        'user_id',    v_actor_id,
        'email',      nullif(current_setting('app.user_email', true), ''),
        'ip',         nullif(current_setting('app.ip',         true), ''),
        'user_agent', nullif(current_setting('app.user_agent', true), ''),
        'request_id', nullif(current_setting('app.request_id', true), '')
      ));
    END IF;
  END IF;

  -- Tenant: row primeiro, GUC depois
  v_condo_id := COALESCE(
    v_new ->> 'condominium_id',
    v_old ->> 'condominium_id',
    nullif(current_setting('app.condominium_id', true), '')
  );

  -- Row id: assume convenção do projeto (coluna `id` text/nanoid).
  -- Tabelas com PK composta sem coluna `id` ficam fora - adicionar caso a caso.
  v_row_id := COALESCE(v_new ->> 'id', v_old ->> 'id');
  IF v_row_id IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  INSERT INTO audit.cdc_log (
    condominium_id, actor, table_schema, table_name, row_id,
    action, diff, snapshot
  ) VALUES (
    v_condo_id, v_actor, TG_TABLE_SCHEMA, TG_TABLE_NAME, v_row_id,
    v_action, v_diff, v_snapshot
  );

  RETURN COALESCE(NEW, OLD);
END;
$$;

-- O log é append-only: a guarda sai só dentro desta transação, para apagar os hashes.
ALTER TABLE audit.cdc_log DISABLE TRIGGER trg_audit_log_no_update;

UPDATE audit.cdc_log
   SET snapshot = snapshot - 'password_hash',
       diff = diff #- '{before,password_hash}' #- '{after,password_hash}'
 WHERE table_schema = 'core' AND table_name = 'user'
   AND (snapshot ? 'password_hash'
        OR diff -> 'before' ? 'password_hash'
        OR diff -> 'after' ? 'password_hash');

ALTER TABLE audit.cdc_log ENABLE TRIGGER trg_audit_log_no_update;
