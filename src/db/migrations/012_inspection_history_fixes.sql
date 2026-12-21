-- 012_inspection_history_fixes.sql
-- Correções de um condomínio, tiradas dos PDFs anexados: data real da inspeção do gás e
-- inspeções antigas que estavam misturadas na mesma linha. Cada correção só corre se a BD
-- estiver no estado esperado; se não, avisa e salta. Noutras BDs não faz nada.

DO $$
DECLARE
    v_cur record;
    v_new_id text;
    v_att_id text;
    v_fix record;
BEGIN
    -- Gás: a data guardada era a da emissão do certificado; a inspeção foi a 24/05/2022.
    SELECT i.id, i.done_date, i.inspection_item_id INTO v_cur
      FROM core.inspection i
     WHERE i.id = 'kogLbePwTe' AND i.condominium_id = 'O8jHha' AND i.deleted_at IS NULL;
    IF FOUND THEN
        IF v_cur.done_date = DATE '2022-07-05' THEN
            UPDATE core.inspection
               SET done_date = DATE '2022-05-24', updated_by = '{}'::jsonb, updated_at = now()
             WHERE id = v_cur.id;
            UPDATE core.inspection_item
               SET name = 'Instalações de gás', updated_by = '{}'::jsonb, updated_at = now()
             WHERE id = v_cur.inspection_item_id AND name = 'Inspeção das instalações de gás';
        ELSE
            RAISE WARNING '012: gás kogLbePwTe com data % (esperada 2022-07-05), saltado',
                v_cur.done_date;
        END IF;
    END IF;

    -- Deteção de CO e de incêndio: o relatório de 03/09/2024 passa para uma inspeção própria.
    FOR v_fix IN
        SELECT * FROM (VALUES
            ('E4YboI5zVR', 'OT_120454_SADCO.pdf'),
            ('I1ym_4GLny', 'OT_120452_SADI_Frente__2_arquivos_mesclados_.pdf')
        ) AS f(inspection_id, filename)
    LOOP
        SELECT i.* INTO v_cur
          FROM core.inspection i
         WHERE i.id = v_fix.inspection_id AND i.condominium_id = 'O8jHha'
           AND i.deleted_at IS NULL;
        CONTINUE WHEN NOT FOUND;

        SELECT a.id INTO v_att_id
          FROM core.attachment a
         WHERE a.entity_type = 'inspection' AND a.entity_id = v_cur.id
           AND a.filename = v_fix.filename AND a.deleted_at IS NULL;
        IF v_att_id IS NULL OR v_cur.done_date <> DATE '2026-06-08' THEN
            RAISE WARNING '012: % sem o anexo % ou com data % (esperada 2026-06-08), saltado',
                v_cur.id, v_fix.filename, v_cur.done_date;
            CONTINUE;
        END IF;

        INSERT INTO core.inspection (
            condominium_id, inspection_item_id, done_date, validity_months, supplier_id,
            created_by
        ) VALUES (
            v_cur.condominium_id, v_cur.inspection_item_id, DATE '2024-09-03', 12,
            v_cur.supplier_id, '{}'::jsonb
        ) RETURNING id INTO v_new_id;

        UPDATE core.attachment
           SET entity_id = v_new_id, updated_by = '{}'::jsonb
         WHERE id = v_att_id;
    END LOOP;
END;
$$;
