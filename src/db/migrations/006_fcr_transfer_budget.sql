-- 006_fcr_transfer_budget.sql
-- Liga uma transferência FCR -> ordinária ao orçamento que ela reforça: a parte da
-- obra paga pelo fundo conta no previsto desse orçamento (ADR 0041). É metadado de
-- leitura: não mexe no ledger nem no valor. NULL = transferência sem orçamento.

ALTER TABLE finance.fcr_transfer
  ADD COLUMN budget_id text REFERENCES core.budget(id),
  ADD COLUMN updated_by jsonb,
  ADD CONSTRAINT fcr_transfer_budget_direction_check
    CHECK (budget_id IS NULL OR direction = 'to_ordinary');

CREATE INDEX idx_fcr_transfer_budget ON finance.fcr_transfer (budget_id) WHERE budget_id IS NOT NULL;

COMMENT ON COLUMN finance.fcr_transfer.updated_by IS 'Quem mudou a ligação ao orçamento (única coluna editável). Lido pelo audit log.';
COMMENT ON COLUMN finance.fcr_transfer.budget_id IS 'Orçamento reforçado por esta saída do FCR. Só to_ordinary. NULL = sem orçamento.';
