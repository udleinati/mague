-- 013_inspections.sql - itens de inspeção e inspeções por condomínio.
--
-- 5 itens × 5 condos, cada um com uma inspeção de 12 meses que vence em datas
-- diferentes (vencida, a renovar, em ordem) e um 6.º item sem inspeção - útil
-- para testar o badge de alertas.

DO $$
DECLARE
  c_idx int;
  i int;
  names text[] := ARRAY[
    'Extintores',
    'Sistema de deteção de incêndio',
    'Elevador',
    'Instalação de gás',
    'Instalação elétrica'
  ];
  -- Fim da validade, em dias a partir de hoje:
  --   1º: vencido (-30d)
  --   2º: a renovar (+15d)
  --   3º a 5º: em ordem (+90d, +180d, +270d)
  validity_offset int[] := ARRAY[-30, 15, 90, 180, 270];
  actor jsonb := jsonb_build_object('id', 'u_super', 'email', 'super@mague.pt', 'ip', NULL);
BEGIN
  FOR c_idx IN 1..5 LOOP
    FOR i IN 1..5 LOOP
      INSERT INTO core.inspection_item (
        id, condominium_id, name, validity_months, notify_days_before, is_active, created_by
      )
      VALUES (
        'insp_item_max_' || c_idx || '_' || i, 'condo_max_' || c_idx, names[i], 12, 30, true, actor
      )
      ON CONFLICT (id) DO NOTHING;

      INSERT INTO core.inspection (
        id, condominium_id, inspection_item_id, done_date, validity_months, created_by
      )
      VALUES (
        'insp_max_' || c_idx || '_' || i,
        'condo_max_' || c_idx,
        'insp_item_max_' || c_idx || '_' || i,
        (CURRENT_DATE + validity_offset[i] - INTERVAL '12 months')::date,
        12,
        actor
      )
      ON CONFLICT (id) DO NOTHING;
    END LOOP;

    INSERT INTO core.inspection_item (
      id, condominium_id, name, validity_months, notify_days_before, is_active, created_by
    )
    VALUES (
      'insp_item_max_' || c_idx || '_6', 'condo_max_' || c_idx, 'Pára-raios', 24, 30, true, actor
    )
    ON CONFLICT (id) DO NOTHING;
  END LOOP;
END $$;
