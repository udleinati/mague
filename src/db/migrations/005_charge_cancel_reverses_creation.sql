-- 005_charge_cancel_reverses_creation.sql
-- 1. fn_charge_au passa a inverter as linhas que a charge lançou, em vez de
--    recalcular as contas: uma refaturação cancelada ia para 7888 (e não para a
--    rubrica da despesa) e uma quota com FCR ia toda para 721 (sem mexer em 723).
--    Mesmo CREATE OR REPLACE do component 004 (ADR 0008).
-- 2. Acerta as charges já canceladas cujas contas não ficaram a zero. O ledger é
--    append-only: o acerto são linhas novas, com a data da anulação original.

CREATE OR REPLACE FUNCTION finance.fn_charge_au()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    -- Só as charges a débito lançaram no ledger ao nascer (fn_charge_ai).
    -- Inverte as linhas que a própria charge lançou: recalcular as contas
    -- perdia a rubrica herdada (refaturação) e a repartição FCR (quota).
    IF NEW.status = 'cancelled' AND OLD.status <> 'cancelled' AND OLD.nature = 'debit' THEN
        INSERT INTO finance.ledger
            (condominium_id, unit_id, entry_date, entry_type,
             account_code, direction, amount, description, ref_type, ref_id)
        SELECT NEW.condominium_id, NEW.unit_id, CURRENT_DATE, 'charge_cancelled',
               l.account_code,
               CASE l.direction WHEN 'debit' THEN 'credit' ELSE 'debit' END,
               SUM(l.amount), 'Anulação: ' || OLD.description, 'charge', NEW.id
          FROM finance.ledger l
         WHERE l.ref_type = 'charge' AND l.ref_id = NEW.id
         GROUP BY l.account_code, l.direction;
    END IF;
    RETURN NEW;
END;
$$;

WITH cancelled AS (
    SELECT c.id, c.condominium_id, c.unit_id, c.description,
           (SELECT MAX(l.entry_date) FROM finance.ledger l
             WHERE l.ref_type = 'charge' AND l.ref_id = c.id
               AND l.entry_type = 'charge_cancelled') AS cancelled_on
      FROM finance.charge c
     WHERE c.status = 'cancelled' AND c.nature = 'debit'
), residue AS (
    SELECT l.ref_id, l.account_code,
           SUM(CASE l.direction WHEN 'debit' THEN l.amount ELSE -l.amount END) AS balance
      FROM finance.ledger l
     WHERE l.ref_type = 'charge'
     GROUP BY l.ref_id, l.account_code
)
INSERT INTO finance.ledger
    (condominium_id, unit_id, entry_date, entry_type,
     account_code, direction, amount, description, ref_type, ref_id)
SELECT c.condominium_id, c.unit_id, c.cancelled_on, 'charge_cancelled',
       r.account_code, CASE WHEN r.balance > 0 THEN 'credit' ELSE 'debit' END,
       ABS(r.balance), 'Acerto da anulação: ' || c.description, 'charge', c.id
  FROM cancelled c
  JOIN residue r ON r.ref_id = c.id
 WHERE r.balance <> 0;
