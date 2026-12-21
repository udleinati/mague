# ADR 0044 - Inspeções: item de inspeção e histórico de inspeções

## Contexto

Uma linha de `core.inspection` misturava duas coisas: o que se inspeciona (os extintores, o
elevador) e a última vez que foi inspecionado (data, empresa, validade). Registar a inspeção
seguinte apagava a anterior, a validade era uma data escrita à mão e não havia como dizer "este
equipamento ainda não tem inspeção".

## Decisão

### 1. Duas tabelas: o item e as suas inspeções

- `core.inspection_item` é o equipamento ou instalação: o código `I`
  ([ADR 0023](0023-entity-code-base36.md)), `name`, `validity_months` (periodicidade por omissão, 1
  a 120), `notify_days_before`, `notes` e `is_active`. O código identifica o que se inspeciona e não
  muda com as inspeções.
- `core.inspection` é uma inspeção feita: `inspection_item_id`, `done_date`, `validity_months`,
  `supplier_id` e `notes`. Não tem código: identifica-se pelo item e pela data. Os anexos (o
  relatório) ficam na inspeção.
- Um item novo nasce ativo (`isActive` opcional no POST, por omissão `true`), seja criado na
  aplicação ou por uma API key. Ativa-se e desativa-se pelo PATCH do item (`isActive`) ou pelos
  atalhos `/activate` e `/deactivate`; todos passam por `updateInspectionItem`. O `updated_by`
  guarda quem foi (e a key, quando há) e o `audit.cdc_log` guarda quando.
- `valid_until` é uma coluna gerada: `done_date + validity_months`. Não se escreve, não há validade
  manual. 29/02 + 12 meses dá 28/02.
- Cada inspeção nova começa com a periodicidade do item e a empresa da última inspeção. Mudar a
  periodicidade do item não mexe nas inspeções já feitas.

### 2. O estado é do item e vem da inspeção atual

- A inspeção **atual** é a de `done_date` mais recente (em empate, a criada por último). Registar
  uma inspeção antiga não lhe tira o lugar.
- `computeInspectionItemStatus` (`$api/modules/admin/inspection/_projection.ts`), por esta ordem:
  `inactive` (item desativado), `missing` (sem inspeção), `expired` (`valid_until <= hoje`),
  `due_soon` (dentro de `notify_days_before`), `ok`.
- Contam como alerta (badge do menu e dashboard) os itens ativos em `due_soon`, `expired` ou
  `missing`. "Sem inspeção" é tão urgente como "Vencida".
- A data da inspeção não pode ser no futuro (400). Não há agendamento.

### 3. Rotas aninhadas no item

- `/v1/admin/condominiums/:cid/inspection-items[/:itemId]` para os itens, e
  `.../:itemId/inspections[/:inspectionId][/attachments[/:attachmentId]]` para as inspeções e os
  anexos. Uma inspeção só se encontra através do seu item (404 se o item não bate).
- Criar ou alterar uma inspeção devolve a inspeção (o Panel precisa do id para carregar o PDF no
  mesmo modal). O estado do item lê-se no item.
- Apagar um item apaga as suas inspeções e, antes, os anexos no S3
  ([ADR 0021](0021-s3-delete-before-db.md)).
- O portal (`/v1/portal/condominiums/:cid/inspection-items`) mostra só itens ativos com estado,
  validade e "última: data · empresa". Sem notas, NIF nem anexos.

## Consequências

- O histórico fica completo: cada relatório pertence à sua inspeção.
- Uma API key cria, ativa e desativa itens como a aplicação, e regista e altera inspeções; nunca vê
  os anexos ([ADR 0042](0042-ai-api-keys.md)). O guia pede à IA que diga à pessoa, antes de
  escrever, se o item vai ficar ativo.
- Um item ativo sem inspeção fica `missing` e conta uma vez no badge e no dashboard. Não há avisos
  por email de inspeções.
- A migração `011_inspection_item.sql` converteu cada linha antiga num item com uma inspeção e
  aborta se alguma validade não for um número exato de meses desde a data feita. A
  `013_inspection_item_code.sql` passou o código para o item: cada item ficou com o código da sua
  inspeção mais antiga, e os itens sem inspeções com o número seguinte do contador.

## Alternativas rejeitadas

- **Manter uma tabela com histórico em JSON**: perde FK para fornecedor e anexos por inspeção.
- **Validade como data livre**: era o que causava validades desalinhadas; a validade em meses com
  atalhos (6 meses, 1, 2, 3, 5 anos) cobre os casos reais.
- **Categoria fixa no item**: o nome do item já diz o que é; a lista de categorias só obrigava a
  escolher "Outros".

## Sinais de alerta para code review

- Escrever `valid_until` num INSERT/UPDATE (a coluna é gerada; o Postgres recusa).
- Devolver ou mostrar um código na inspeção: o código é do item.
- Um caminho de ativar/desativar que não passe por `updateInspectionItem`.
- Ler "a última inspeção" por `created_at` em vez de `done_date`.
- Uma rota de inspeção sem o `itemId` no path, ou que não confirma que a inspeção é desse item.
- Apagar inspeções ou itens sem `softDeleteAttachmentsForEntity` antes.

## Referências

- `src/db/migrations/011_inspection_item.sql`, `012_inspection_history_fixes.sql`,
  `013_inspection_item_code.sql`; `src/db/components/019_trg_inspection_code.sql`
- `$api/modules/admin/inspection/` (`_projection.ts`, `_helpers.ts`, `router.ts`)
- `$panel/controllers/admin_inspection.ts`, `templates/pages/inspection/`
