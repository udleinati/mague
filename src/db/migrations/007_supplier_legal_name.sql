-- 007_supplier_legal_name.sql
-- `name` é o nome visível, curto, que aparece em todo o lado. `legal_name` é o
-- nome completo da empresa (o da fatura). NULL = igual ao visível ou por preencher.

ALTER TABLE core.supplier ADD COLUMN legal_name character varying(255);

COMMENT ON COLUMN core.supplier.name IS 'Nome visível (curto), usado em listas, filtros e relatórios.';
COMMENT ON COLUMN core.supplier.legal_name IS 'Nome completo da empresa, como vem na fatura.';
