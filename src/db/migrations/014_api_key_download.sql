-- 014_api_key_download.sql
-- Cada ficheiro descarregado com uma API key (ADR 0042). Só se acrescenta; sem FK, para
-- o registo ficar mesmo depois de a key, o anexo ou a pessoa serem apagados.

CREATE TABLE audit.api_key_download (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    condominium_id text NOT NULL,
    actor jsonb NOT NULL,
    entity_type varchar(40) NOT NULL,
    entity_id text NOT NULL,
    attachment_id text NOT NULL,
    created_at timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT api_key_download_actor_check CHECK (
        jsonb_typeof(actor) = 'object' AND actor ? 'user_id' AND actor ? 'api_key_id'
    )
);

CREATE INDEX api_key_download_condo_idx
    ON audit.api_key_download (condominium_id, created_at DESC);

CREATE TRIGGER trg_api_key_download_no_update BEFORE UPDATE ON audit.api_key_download
    FOR EACH ROW EXECUTE FUNCTION audit.fn_reject_modification();
CREATE TRIGGER trg_api_key_download_no_delete BEFORE DELETE ON audit.api_key_download
    FOR EACH ROW EXECUTE FUNCTION audit.fn_reject_modification();
CREATE TRIGGER trg_api_key_download_no_truncate BEFORE TRUNCATE ON audit.api_key_download
    FOR EACH STATEMENT EXECUTE FUNCTION audit.fn_reject_modification();
