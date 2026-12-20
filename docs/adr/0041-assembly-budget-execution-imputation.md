# ADR 0041 - Execução do orçamento: imputação da despesa, gasto líquido e reforço do FCR

## Contexto

Dois relatórios dizem quanto de um orçamento foi cumprido: "Execução do orçamento" (por ano, rubrica
a rubrica, com o caixa no início e no fim) e "Execução por Ata" (a partir da assembleia, com a
cobrança das quotas). Precisam de três ligações, e só duas existem no schema:

- **Ata → orçamento**: `core.assembly_agenda_item` com `ref_type='budget'` + `ref_id`, o ponto da
  ordem do dia "aprovação do orçamento"
  ([ADR 0033](./0033-assembly-agenda-item-vs-deliberation.md)).
- **Orçamento → quotas**: `finance.charge.source_type='budget'` + `source_id`. Ligação exata.
- **Orçamento → despesa**: não há ligação nativa. Uma charge payable tem `account_id` (rubrica) e
  `competence_period`, mas nada que diga a que orçamento pertence. Filtrar "despesas
  extraordinárias" não resolve: pode haver dois orçamentos suplementares no mesmo ano.

## Decisão

A despesa é imputada a um orçamento em duas camadas, com precedência explícita. A regra é pura e
vive em `report/_impute.ts` (`imputePayable`): é onde um erro muda o número que vai à assembleia.

1. **Etiqueta manual** - `finance.charge.budget_id` (nullable, FK a `core.budget`), preenchida na
   página da despesa. Ganha sempre, desde que o orçamento esteja aprovado.
2. **Inferência** - sem etiqueta, a despesa conta para o orçamento que tem uma `budget_line` com a
   mesma `account_id` **e** cujo `year` é o ano do `competence_period` da despesa.
3. **Empate declarado** - se a rubrica pertence a mais do que um orçamento aprovado nesse ano, a
   inferência não decide: a despesa fica `ambiguous`, aparece nos dois orçamentos, **não conta em
   nenhum** (vai num total à parte), e a UI pede a etiqueta. Somar aos dois duplicava o gasto;
   escolher um mentia.

Só um orçamento **aprovado** recebe despesa, tenha ou não Ata. Um rascunho é uma proposta: se
contasse, as propostas concorrentes para a mesma obra tornavam ambígua a que foi aprovada.

### Um só cálculo

`buildBudgetExecutions` (`report/_budget_execution.ts`, puro) serve os dois relatórios; o caixa vem
de `buildCashMovements`, o mesmo de "Movimentos do ano". Nenhuma página refaz contas.

- **Gasto = fatura - recuperado.** Recuperado é o que foi refaturado a frações (não cancelado) mais
  o que o fornecedor devolveu. Segue a despesa de origem, por `source_id`, e por isso cai no mesmo
  orçamento que ela. Uma devolução sem despesa de origem abate na sua própria rubrica. A soma vive
  em `charge/_recovered.ts` e dá também o "Custo do condomínio" na página e na lista de despesas.
- **Previsto = rubricas + reforço do FCR.** O reforço são as transferências FCR → ordinária com
  `finance.fcr_transfer.budget_id` nesse orçamento. Com uma só rubrica soma-se a ela; com várias
  fica em linha própria, porque reparti-lo era inventar.
- **As linhas somam sempre o total.** Uma despesa etiquetada numa rubrica que o orçamento não tem
  vai para a linha "Etiquetadas noutra rubrica".
- **Fora do orçamento.** Despesa do ano que não cabe em nenhum orçamento aprovado entra na tabela do
  orçamento principal desse ano, uma linha por rubrica (`kind: "unplanned"`), sem previsto, folga
  nem percentagem. Conta no total. Só um ano sem orçamento principal aprovado a lista à parte.
- **Pago no ano, mas de anos anteriores.** Uma despesa com competência anterior e pagamento neste
  ano sai do caixa dele sem contar no gasto. A execução do orçamento lista-a à parte; o relatório de
  contas explica-a nos pagamentos do ano. Etiquetada num orçamento deste ano, conta nele e não
  aparece.
- **Saldo de abertura não é entrada**, mesmo lançado no próprio ano. Transferir entre bolsas não
  conta como entrada nem saída, e reverter uma conciliação desconta do lado onde tinha entrado.

### Endpoint próprio para a etiqueta

`PATCH /v1/admin/condominiums/:cid/charges/:chargeId/budget`, com `{ "budgetId": string | null }`
(`charge/set_budget.ts`) - e não o `PATCH /charges/:chargeId` geral.

- O update geral só aceita charges `open`/`overdue` com `settled_amount = 0`, e **etiquetar despesas
  já pagas é o caso normal**: o relatório olha para trás. `budget_id` é metadado de imputação - não
  toca em valor, estado nem ledger - e por isso não leva esses guards.
- Só despesas: `kind='receivable'` é recusado com 422. As quotas já apontam ao seu orçamento por
  `source_type`/`source_id`.
- Gate de tenant no handler: o orçamento tem de ser do condomínio do path, senão 404. A FK só
  verifica que existe; o trigger `trg_tenant_guard` é a última barreira na base de dados.
- `budgetId: null` remove a etiqueta e devolve a despesa à inferência.

## Consequências

- O histórico funciona sem trabalho manual: as despesas de uma rubrica que só um orçamento usa
  entram por inferência.
- Uma despesa etiquetada para um orçamento não aprovado cai na inferência, em vez de desaparecer do
  total.
- Uma despesa sem rubrica, ou com competência num ano diferente do `year` do orçamento, não é
  inferida. Só conta num orçamento se for etiquetada.
- Uma saída do FCR por ligar não altera nenhum previsto. O relatório anual avisa, com o valor.
- Uma Ata sem ponto da ordem do dia ligado a um orçamento não aparece no relatório. A página explica
  o passo em falta em vez de mostrar um ecrã vazio.

## Alternativas rejeitadas

- **Só inferência, sem coluna nova.** Não tem saída para o empate - que é precisamente o caso do
  condomínio com duas obras no mesmo ano.
- **Só etiqueta manual.** É exata, mas todo o histórico nasce a zero: alguém teria de etiquetar
  todas as despesas antes de o relatório dizer alguma coisa.
- **Subir a `budget_line` da obra para incluir a parte do FCR.** As quotas geram-se das linhas: as
  frações passavam a pagar o que o fundo já pagou.
- **Filtrar por `charge_type='extraordinary_quota'` do lado da despesa.** Não existe: esse
  `charge_type` é das quotas, não das despesas que a obra gera.

## Referências

- Regra: [`_impute.ts`](../../src/apps/api/modules/admin/report/_impute.ts), com testes em
  `report/_impute_test.ts`. Cálculo: `report/_budget_execution.ts`, com testes ao lado.
- Relatórios: `report/budget_execution.ts` (`GET /reports/budget-execution`) e
  `report/assembly_execution.ts` (`GET /reports/assembly-execution`); E2E em
  `test_api/api_report_budget_execution_test.ts`.
- Etiqueta: [`charge/set_budget.ts`](../../src/apps/api/modules/admin/charge/set_budget.ts); testes
  em `test_api/api_charge_budget_tag_test.ts` e `test_sql/tests/0066_charge_budget_id.sql`.
- Reforço do FCR:
  [`fcr_transfer/set_budget.ts`](../../src/apps/api/modules/admin/fcr_transfer/set_budget.ts);
  `test_sql/tests/0069_fcr_transfer_budget.sql`.
- `CONTEXT.md`: "Execução do orçamento", "Execução por Ata", "Imputação (de despesa a orçamento)".
