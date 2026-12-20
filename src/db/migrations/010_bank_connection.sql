-- 010_bank_connection.sql
-- Ligação de uma conta bancária ao banco via Enable Banking (ADR 0043). Fora do log de
-- auditoria: o session_id, com a chave da aplicação, dá acesso aos movimentos.

INSERT INTO audit.cdc_skip_list (schema_name, table_name, reason)
VALUES ('finance', 'bank_connection', 'session_id da Enable Banking não entra no log (ADR 0043)')
ON CONFLICT (schema_name, table_name) DO NOTHING;

CREATE TABLE finance.bank_connection (
    id text DEFAULT public.nanoid(10) PRIMARY KEY,
    condominium_id text NOT NULL REFERENCES core.condominium (id),
    bank_account_id text NOT NULL UNIQUE REFERENCES finance.bank_account (id),
    session_id text NOT NULL,
    account_uid text NOT NULL,
    valid_until timestamptz NOT NULL,
    created_by jsonb DEFAULT '{}'::jsonb NOT NULL,
    updated_by jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT bank_connection_created_by_object_check CHECK (jsonb_typeof(created_by) = 'object'),
    CONSTRAINT bank_connection_updated_by_object_check CHECK (jsonb_typeof(updated_by) = 'object')
);
