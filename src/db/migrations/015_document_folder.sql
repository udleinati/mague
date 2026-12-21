-- 015_document_folder.sql
-- Os documentos passam a viver em pastas (core.document_folder: "Atas", "Plantas"), e cada
-- documento é um ficheiro com nome, data e nota. A categoria vira pasta e a visibilidade passa
-- para a pasta. Aborta, sem mudar nada, se algum documento ativo não tiver exatamente 1 ficheiro.

-- ═══ 1. Pré-condições ═════════════════════════════════════════════════════════
CREATE TEMP TABLE _doc_before ON COMMIT DROP AS
SELECT d.id, d.condominium_id, d.title, d.description, d.category, d.is_public, d.published_at,
       d.created_by, d.created_at, d.deleted_by, d.deleted_at,
       (SELECT count(*) FROM core.attachment a
         WHERE a.entity_type = 'document' AND a.entity_id = d.id AND a.deleted_at IS NULL) AS files
  FROM core.document d;

DO $$
DECLARE
    v_bad text;
BEGIN
    SELECT string_agg(id, ', ') INTO v_bad
      FROM _doc_before
     WHERE deleted_at IS NULL AND files <> 1;
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'Documentos sem exatamente 1 ficheiro (corrigir antes): %', v_bad;
    END IF;
END;
$$;

-- ═══ 2. Pasta ═════════════════════════════════════════════════════════════════
CREATE TABLE core.document_folder (
    id text DEFAULT public.nanoid(10) PRIMARY KEY,
    condominium_id text NOT NULL REFERENCES core.condominium (id),
    name text NOT NULL,
    note text,
    is_public boolean DEFAULT false NOT NULL,
    created_by jsonb NOT NULL,
    updated_by jsonb,
    deleted_by jsonb,
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    deleted_at timestamptz,
    CONSTRAINT document_folder_name_check CHECK (btrim(name) <> ''),
    CONSTRAINT document_folder_created_by_object_check CHECK (jsonb_typeof(created_by) = 'object'),
    CONSTRAINT document_folder_updated_by_object_check
        CHECK (updated_by IS NULL OR jsonb_typeof(updated_by) = 'object'),
    CONSTRAINT document_folder_deleted_by_object_check
        CHECK (deleted_by IS NULL OR jsonb_typeof(deleted_by) = 'object')
);

COMMENT ON COLUMN core.document_folder.is_public IS
    'true = a pasta e os seus documentos aparecem no portal do condómino.';

CREATE UNIQUE INDEX uq_document_folder_name ON core.document_folder (condominium_id, lower(name))
    WHERE deleted_at IS NULL;

-- Uma pasta por (condomínio, categoria, visibilidade). Pasta só com documentos apagados nasce apagada.
CREATE TEMP TABLE _folder_map ON COMMIT DROP AS
SELECT public.nanoid(10) AS folder_id, g.*
  FROM (
    SELECT condominium_id, category, is_public,
           bool_or(deleted_at IS NULL) AS has_live,
           min(created_at) AS created_at,
           (array_agg(created_by ORDER BY created_at))[1] AS created_by,
           max(deleted_at) AS deleted_at,
           (array_agg(deleted_by ORDER BY deleted_at DESC NULLS LAST))[1] AS deleted_by
      FROM _doc_before
     GROUP BY condominium_id, category, is_public
  ) g;

INSERT INTO core.document_folder (
    id, condominium_id, name, is_public, created_by, created_at, updated_at, deleted_by, deleted_at
)
SELECT m.folder_id, m.condominium_id,
       CASE m.category
           WHEN 'minutes' THEN 'Atas'
           WHEN 'regulation' THEN 'Regulamento'
           WHEN 'contract' THEN 'Contratos'
           WHEN 'budget' THEN 'Relatórios de Contas e Orçamentos'
           WHEN 'insurance' THEN 'Seguros'
           WHEN 'plant' THEN 'Plantas'
           ELSE 'Outros'
       END
       || CASE WHEN NOT m.is_public AND EXISTS (
               SELECT 1 FROM _folder_map p
                WHERE p.condominium_id = m.condominium_id AND p.category = m.category
                  AND p.is_public AND p.has_live)
           THEN ' (privados)' ELSE '' END,
       m.is_public, m.created_by, m.created_at, m.created_at,
       CASE WHEN m.has_live THEN NULL ELSE m.deleted_by END,
       CASE WHEN m.has_live THEN NULL ELSE m.deleted_at END
  FROM _folder_map m;

-- ═══ 3. Documento: na pasta, com nome, data e nota ════════════════════════════
ALTER TABLE core.document ADD COLUMN folder_id text;

UPDATE core.document d
   SET folder_id = m.folder_id
  FROM _folder_map m
 WHERE m.condominium_id = d.condominium_id AND m.category = d.category
   AND m.is_public = d.is_public;

DROP INDEX core.idx_document_condo_public;
DROP INDEX core.idx_document_condo_recent;

ALTER TABLE core.document RENAME COLUMN title TO name;
ALTER TABLE core.document RENAME COLUMN description TO note;
ALTER TABLE core.document RENAME COLUMN published_at TO document_date;

ALTER TABLE core.document
    ALTER COLUMN folder_id SET NOT NULL,
    ADD CONSTRAINT document_folder_id_fkey
        FOREIGN KEY (folder_id) REFERENCES core.document_folder (id),
    ALTER COLUMN document_date DROP DEFAULT,
    DROP COLUMN category,
    DROP COLUMN is_public;

COMMENT ON COLUMN core.document.document_date IS
    'Data do documento (ex.: da assembleia ou da assinatura). Opcional: plantas não têm.';

CREATE INDEX idx_document_folder ON core.document (folder_id, document_date DESC NULLS LAST)
    WHERE deleted_at IS NULL;

-- ═══ 4. Verificação: nada perdido, nenhuma visibilidade mudou ═════════════════
DO $$
DECLARE
    v_before int;
    v_after int;
    v_diff int;
    v_empty int;
BEGIN
    SELECT count(*) INTO v_before FROM _doc_before;
    SELECT count(*) INTO v_after FROM core.document;
    IF v_after <> v_before THEN
        RAISE EXCEPTION 'Contagens não batem: antes %, depois %', v_before, v_after;
    END IF;

    SELECT count(*) INTO v_diff
      FROM _doc_before b
      LEFT JOIN core.document d ON d.id = b.id
      LEFT JOIN core.document_folder f ON f.id = d.folder_id
     WHERE d.id IS NULL
        OR d.condominium_id IS DISTINCT FROM b.condominium_id
        OR f.condominium_id IS DISTINCT FROM b.condominium_id
        OR f.is_public IS DISTINCT FROM b.is_public
        OR d.name IS DISTINCT FROM b.title
        OR d.note IS DISTINCT FROM b.description
        OR d.document_date IS DISTINCT FROM b.published_at
        OR d.deleted_at IS DISTINCT FROM b.deleted_at
        OR (b.deleted_at IS NULL AND f.deleted_at IS NOT NULL);
    IF v_diff > 0 THEN
        RAISE EXCEPTION '% documentos mudaram na conversão', v_diff;
    END IF;

    SELECT count(*) INTO v_empty
      FROM core.document_folder f
     WHERE f.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM core.document d WHERE d.folder_id = f.id AND d.deleted_at IS NULL);
    IF v_empty > 0 THEN
        RAISE EXCEPTION '% pastas ativas ficaram vazias', v_empty;
    END IF;
END;
$$;
