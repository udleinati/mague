-- 011_inspection_item.sql
-- Separa o que se inspeciona (core.inspection_item: "Extintores") das inspeções feitas
-- (core.inspection: data, empresa, validade em meses). Cada linha atual passa a 1 item + 1
-- inspeção. Aborta, sem mudar nada, se alguma linha não converter exatamente.

-- ═══ 1. Pré-condições ═════════════════════════════════════════════════════════
CREATE TEMP TABLE _insp_before ON COMMIT DROP AS
SELECT i.id, i.condominium_id, i.code, i.last_done_date, i.valid_until, i.supplier_id, i.notes,
       i.deleted_at,
       (extract(year FROM age(i.valid_until, i.last_done_date)) * 12
        + extract(month FROM age(i.valid_until, i.last_done_date)))::int AS months
  FROM core.inspection i;

DO $$
DECLARE
    v_bad text;
BEGIN
    SELECT string_agg(id, ', ') INTO v_bad
      FROM _insp_before
     WHERE last_done_date IS NULL
        OR months NOT BETWEEN 1 AND 120
        OR (last_done_date + make_interval(months => months))::date <> valid_until;
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'Inspeções sem conversão exata para meses (corrigir antes): %', v_bad;
    END IF;
END;
$$;

-- ═══ 2. Item ══════════════════════════════════════════════════════════════════
CREATE TABLE core.inspection_item (
    id text DEFAULT public.nanoid(10) PRIMARY KEY,
    condominium_id text NOT NULL REFERENCES core.condominium (id),
    name text NOT NULL,
    validity_months integer NOT NULL,
    notify_days_before integer DEFAULT 30 NOT NULL,
    notes text,
    is_active boolean DEFAULT true NOT NULL,
    created_by jsonb NOT NULL,
    updated_by jsonb,
    deleted_by jsonb,
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    deleted_at timestamptz,
    CONSTRAINT inspection_item_validity_months_check CHECK (validity_months BETWEEN 1 AND 120),
    CONSTRAINT inspection_item_notify_days_check CHECK (notify_days_before BETWEEN 0 AND 365),
    CONSTRAINT inspection_item_created_by_object_check CHECK (jsonb_typeof(created_by) = 'object'),
    CONSTRAINT inspection_item_updated_by_object_check
        CHECK (updated_by IS NULL OR jsonb_typeof(updated_by) = 'object'),
    CONSTRAINT inspection_item_deleted_by_object_check
        CHECK (deleted_by IS NULL OR jsonb_typeof(deleted_by) = 'object')
);

CREATE INDEX idx_inspection_item_condo ON core.inspection_item (condominium_id)
    WHERE deleted_at IS NULL;

ALTER TABLE core.inspection ADD COLUMN inspection_item_id text;
UPDATE core.inspection SET inspection_item_id = public.nanoid(10);

INSERT INTO core.inspection_item (
    id, condominium_id, name, validity_months, notify_days_before, is_active,
    created_by, updated_by, deleted_by, created_at, updated_at, deleted_at
)
SELECT i.inspection_item_id, i.condominium_id, i.description, b.months, i.notify_days_before,
       i.is_active, i.created_by, i.updated_by, i.deleted_by, i.created_at, i.updated_at,
       i.deleted_at
  FROM core.inspection i
  JOIN _insp_before b ON b.id = i.id;

-- ═══ 3. Inspeção: liga ao item, validade em meses, válida até calculada ═══════
ALTER TABLE core.inspection
    ALTER COLUMN inspection_item_id SET NOT NULL,
    ADD CONSTRAINT inspection_item_id_fkey
        FOREIGN KEY (inspection_item_id) REFERENCES core.inspection_item (id),
    ADD COLUMN validity_months integer;

UPDATE core.inspection i SET validity_months = b.months FROM _insp_before b WHERE b.id = i.id;

ALTER TABLE core.inspection RENAME COLUMN last_done_date TO done_date;
ALTER TABLE core.inspection
    ALTER COLUMN done_date SET NOT NULL,
    ALTER COLUMN validity_months SET NOT NULL,
    ADD CONSTRAINT inspection_validity_months_check CHECK (validity_months BETWEEN 1 AND 120),
    DROP COLUMN valid_until,
    DROP COLUMN category,
    DROP COLUMN description,
    DROP COLUMN notify_days_before,
    DROP COLUMN is_active;

ALTER TABLE core.inspection
    ADD COLUMN valid_until date
        GENERATED ALWAYS AS ((done_date + make_interval(months => validity_months))::date) STORED;

CREATE INDEX idx_inspection_item_done ON core.inspection (inspection_item_id, done_date DESC)
    WHERE deleted_at IS NULL;

-- ═══ 4. Verificação: nada perdido ═════════════════════════════════════════════
DO $$
DECLARE
    v_before int;
    v_after int;
    v_items int;
    v_diff int;
BEGIN
    SELECT count(*) INTO v_before FROM _insp_before;
    SELECT count(*) INTO v_after FROM core.inspection;
    SELECT count(*) INTO v_items FROM core.inspection_item;
    IF v_after <> v_before OR v_items <> v_before THEN
        RAISE EXCEPTION 'Contagens não batem: antes %, inspeções %, itens %',
            v_before, v_after, v_items;
    END IF;

    SELECT count(*) INTO v_diff
      FROM _insp_before b
      LEFT JOIN core.inspection i ON i.id = b.id
      LEFT JOIN core.inspection_item it ON it.id = i.inspection_item_id
     WHERE i.id IS NULL
        OR it.condominium_id IS DISTINCT FROM b.condominium_id
        OR i.condominium_id IS DISTINCT FROM b.condominium_id
        OR i.code IS DISTINCT FROM b.code
        OR i.done_date IS DISTINCT FROM b.last_done_date
        OR i.valid_until IS DISTINCT FROM b.valid_until
        OR i.supplier_id IS DISTINCT FROM b.supplier_id
        OR i.notes IS DISTINCT FROM b.notes
        OR i.deleted_at IS DISTINCT FROM b.deleted_at;
    IF v_diff > 0 THEN
        RAISE EXCEPTION '% inspeções mudaram na conversão', v_diff;
    END IF;
END;
$$;
