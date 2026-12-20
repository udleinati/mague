-- 008_charge_account_change_ledger.sql
-- Mudar a rubrica de uma despesa passa a mover no ledger o que ela já lançou.
-- Mesmo CREATE OR REPLACE do component 004 (ADR 0008).

CREATE OR REPLACE FUNCTION finance.fn_charge_account_change_ledger()
RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  -- A refaturação credita a rubrica da despesa de origem: resolve-se como despesa.
  v_from varchar := finance.fn_charge_account('payable', 'debit', 'expense', OLD.account_id);
  v_to   varchar := finance.fn_charge_account('payable', 'debit', 'expense', NEW.account_id);
BEGIN
  IF v_from = v_to OR NEW.status = 'cancelled' THEN RETURN NEW; END IF;
  IF NEW.kind <> 'payable' AND NEW.charge_type <> 'refacturation' THEN RETURN NEW; END IF;

  -- Cada linha mantém a referência da que corrige: anular a charge ou reverter
  -- o pagamento depois da mudança continua a deixar as duas contas a zero.
  INSERT INTO finance.ledger
    (condominium_id, unit_id, entry_date, entry_type,
     account_code, direction, amount, description, ref_type, ref_id)
  SELECT NEW.condominium_id, posted.unit_id, CURRENT_DATE, 'charge_reclassified',
         leg.account_code, leg.direction, posted.amount,
         'Mudança de rubrica: ' || NEW.description, posted.ref_type, posted.ref_id
    FROM (
      SELECT 'charge' AS ref_type, NEW.id AS ref_id, NEW.unit_id, OLD.original_amount AS amount,
             CASE WHEN NEW.charge_type = 'refacturation' THEN 'credit' ELSE 'debit' END AS side
       WHERE NEW.nature = 'debit'
      UNION ALL
      SELECT 'settlement', s.id, s.unit_id, s.amount,
             CASE
               WHEN s.settlement_type = 'charge_offset' THEN
                 CASE WHEN s.credit_charge_id = NEW.id THEN 'debit' ELSE 'credit' END
               WHEN t.amount < 0 THEN 'debit'
               ELSE 'credit'
             END
        FROM finance.settlement s
        LEFT JOIN finance.bank_transaction t ON t.id = s.bank_transaction_id
       WHERE NEW.kind = 'payable' AND s.status = 'active'
         AND NEW.id IN (s.debit_charge_id, s.credit_charge_id)
    ) posted
   CROSS JOIN LATERAL (VALUES
      (v_from, CASE posted.side WHEN 'debit' THEN 'credit' ELSE 'debit' END),
      (v_to, posted.side)
   ) AS leg(account_code, direction);

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_charge_account_change_ledger ON finance.charge;
CREATE TRIGGER trg_charge_account_change_ledger
    AFTER UPDATE OF account_id ON finance.charge
    FOR EACH ROW
    EXECUTE FUNCTION finance.fn_charge_account_change_ledger();
