-- 013_inspection_item_code.sql
--
-- O código I passa da inspeção para o item de inspeção (ADR 0044). Cada item herda o código da
-- sua inspeção mais antiga (os códigos que já se viam não mudam); um item sem inspeções recebe o
-- próximo número do contador do condomínio. A inspeção fica só com o id.

ALTER TABLE core.inspection_item ADD COLUMN code character varying(10);

UPDATE core.inspection_item i
   SET code = first.code
  FROM (
    SELECT DISTINCT ON (inspection_item_id) inspection_item_id, code
      FROM core.inspection
     WHERE code IS NOT NULL
     ORDER BY inspection_item_id, created_at, code
  ) first
 WHERE first.inspection_item_id = i.id;

DO $$
DECLARE
  r record;
  v_n integer;
BEGIN
  FOR r IN
    SELECT id, condominium_id FROM core.inspection_item
     WHERE code IS NULL ORDER BY condominium_id, created_at, id
  LOOP
    INSERT INTO core.inspection_code_counter (condominium_id, last_number, updated_at)
    VALUES (r.condominium_id, 1, now())
    ON CONFLICT (condominium_id)
    DO UPDATE SET last_number = core.inspection_code_counter.last_number + 1, updated_at = now()
    RETURNING last_number INTO v_n;
    UPDATE core.inspection_item SET code = core.fn_format_base36(v_n, 'I', 3) WHERE id = r.id;
  END LOOP;
END $$;

-- Verificação antes de largar o código das inspeções: aborta tudo se algo não bater.
DO $$
DECLARE
  v_bad text;
BEGIN
  SELECT string_agg(id, ', ') INTO v_bad FROM core.inspection_item WHERE code IS NULL;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'Itens de inspeção sem código: %', v_bad;
  END IF;

  SELECT string_agg(i.id, ', ') INTO v_bad
    FROM core.inspection_item i
   WHERE EXISTS (SELECT 1 FROM core.inspection x WHERE x.inspection_item_id = i.id AND x.code IS NOT NULL)
     AND i.code IS DISTINCT FROM (
       SELECT x.code FROM core.inspection x
        WHERE x.inspection_item_id = i.id AND x.code IS NOT NULL
        ORDER BY x.created_at, x.code LIMIT 1
     );
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'Itens sem o código da inspeção mais antiga: %', v_bad;
  END IF;

  SELECT string_agg(condominium_id || '/' || code, ', ') INTO v_bad
    FROM (SELECT condominium_id, code FROM core.inspection_item
           GROUP BY condominium_id, code HAVING count(*) > 1) d;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'Códigos de item repetidos: %', v_bad;
  END IF;
END $$;

ALTER TABLE core.inspection_item
  ADD CONSTRAINT inspection_item_code_format_check
  CHECK ((code IS NULL) OR ((code)::text ~ '^I[0-9A-Z]{3,}$'::text));
CREATE UNIQUE INDEX inspection_item_code_unique
  ON core.inspection_item USING btree (condominium_id, code) WHERE (code IS NOT NULL);

-- O trigger passa para o item no component 019.
DROP TRIGGER IF EXISTS trg_inspection_code_assign ON core.inspection;
ALTER TABLE core.inspection DROP COLUMN code;
