# ADR 0043 - Ligação ao banco via Enable Banking: callback fixo e saldo reconstruído

## Contexto

O extrato chega ao Mague por ficheiro (.xls ou .xlsx do Novo Banco), descarregado e enviado à mão. A
Enable Banking dá acesso PSD2 (AIS) aos movimentos da conta, mas tem três limites que mexem no
desenho: o URL de regresso do banco é fixo e registado na aplicação, o Novo Banco não dá o saldo
após cada movimento, e o `session_id` que a ligação devolve, junto com a chave da aplicação, lê os
movimentos da conta durante até 180 dias.

## Decisão

### 1. Callback fixo, condomínio no `state`

- O URL registado é `${PANEL_BASE_URL}/admin/open-banking/callback`, sem `:cid`. Está em
  `AUTH_NO_CONDO_PATHS` (`$panel/main.ts`) para o redirect de URLs legados não lhe tirar a query.
- O `state` é `<cid>.<JWT HS256>` (`$api/libs/open_banking/state.ts`), assinado com o
  `SESSION_SECRET`, válido 30 minutos, com conta, condomínio e utilizador. O Panel usa só o `<cid>`
  para reencaminhar para `/admin/c/<cid>/bank-accounts/open-banking/callback`. A partir daí o
  condomínio vem do path, como no [ADR 0009](0009-tenant-id-in-url-path.md).
- A API (`POST /bank-accounts/open-banking/complete`) só aceita o `state` do mesmo condomínio do
  path e do mesmo utilizador que pediu a ligação. Um link de autorização alheio não liga outra
  conta.

### 2. A ligação fica em `finance.bank_connection`, fora da auditoria

- Uma linha por conta bancária (`bank_account_id` único): `session_id`, `account_uid` e
  `valid_until`. A tabela está em `audit.cdc_skip_list`: o `session_id` nunca entra no log.
- A API nunca devolve o `session_id`: `GET /bank-accounts/:id/open-banking` dá só `configured` e
  `validUntil`.
- A chave privada e o app id vêm do ambiente (`ENABLE_BANKING_APP_ID`,
  `ENABLE_BANKING_PRIVATE_KEY`). Sem eles, a opção não aparece no painel.

### 3. Mesma pré-visualização e mesmo `import_hash` dos ficheiros

- `toStatementRows` (`$api/libs/open_banking/rows.ts`) reconstrói o saldo após cada movimento a
  partir do saldo contabilístico atual (`CLBD`/`ITBD`), para trás, pela ordem do banco. Só entram
  movimentos `BOOK`. Com o saldo, as linhas saem iguais às do .xls e o `import_hash` deteta
  duplicados entre as duas origens.
- "Buscar movimentos do banco" pede desde o último movimento importado na conta (inclusive) e mostra
  a mesma pré-visualização dos ficheiros; grava pelo mesmo `/import/commit`.
- Só o Novo Banco, conta de empresa, consentimento de 180 dias
  (`$api/libs/open_banking/enable_banking.ts`).

## Consequências

- O consentimento expira: o painel mostra até quando a conta está ligada e oferece renovar nos
  últimos 14 dias.
- Se o banco não der o saldo contabilístico, as linhas saem sem saldo e com aviso: duplicados com
  extratos importados por ficheiro podem não ser detetados.
- Um movimento que o banco omita ou corrija muda os saldos reconstruídos dos movimentos anteriores a
  ele, e esses deixam de bater com o que já foi importado.

## Alternativas rejeitadas

- **Deduplicar pelo `entry_reference` do banco**: não existe nos movimentos já importados por
  ficheiro, por isso não evitava duplicados entre as duas origens.
- **`session_id` numa coluna de `bank_account`**: a tabela é auditada e serializada; o segredo
  acabava no log.
- **`state` aleatório guardado em Valkey**: mais uma peça para um pedido de 30 minutos; o JWT
  assinado dá o mesmo sem estado.

## Sinais de alerta para code review

- Um endpoint ou serializer que devolva `session_id` ou `account_uid`.
- Regresso do banco que confie no `<cid>` do `state` sem `verifyLinkState`.
- Linhas da ligação ao banco com `import_hash` calculado de outra forma que não `previewRows`.

## Referências

- Documentação da API: https://enablebanking.com/docs/api/reference/
- Modo restrito (só contas ligadas): https://enablebanking.com/docs/api/linked-accounts/
- [docs/flows/06-fluxo-reconciliacao.md](../flows/06-fluxo-reconciliacao.md)
