# ADR 0045 - Documentos: pastas e um ficheiro por documento

## Contexto

Um documento tinha título, descrição, categoria fixa (7 valores), visibilidade e uma lista de
anexos. Na prática cada documento tinha um só anexo, e cada ata era um documento à parte com o seu
título, a sua categoria e a sua visibilidade. Organizar era escolher uma categoria; a visibilidade
decidia-se documento a documento; o documento e o anexo tinham cada um a sua descrição.

## Decisão

### 1. Dois níveis: pasta e documento

- `core.document_folder` é a pasta: `name`, `note` e `is_public`. Sem subpastas. O nome é único por
  condomínio sem distinguir maiúsculas (`uq_document_folder_name`, só entre pastas não apagadas; 409
  `FOLDER_NAME_TAKEN`). Uma pasta nova nasce privada.
- `core.document` é um ficheiro: `folder_id` (obrigatório), `name`, `document_date` (opcional) e
  `note`. O ficheiro em si continua em `core.attachment` (`entity_type = 'document'`,
  [ADR 0006](0006-polymorphic-attachment-table.md)), um por documento. Não há substituir o ficheiro:
  envia-se outro e apaga-se o antigo.
- O nome do documento repete-se à vontade. Ao enviar, vem do nome do ficheiro sem extensão e com `_`
  lido como espaço (`documentNameFromFilename`); data e nota começam vazias.
- A visibilidade é da pasta: o portal só vê documentos de pastas públicas. Mover um documento para
  uma pasta privada tira-o do portal.

### 2. Ordem

- Pastas por ordem alfabética (`sortFolders`, collator `pt`, sem distinguir acentos).
- Documentos do mais recente para o mais antigo por `document_date`; os sem data no fim, por nome
  (`sortDocuments`, numérico: "Piso 2" antes de "Piso 10").

### 3. Rotas

- `/v1/admin/condominiums/:cid/document-folders[/:folderId]` para as pastas. O GET de uma pasta traz
  os seus documentos. `POST .../:folderId/documents` envia um ficheiro (multipart `file`) e cria o
  documento; se o envio falhar o documento não fica.
- `/v1/admin/condominiums/:cid/documents/:documentId` para ver, alterar (nome, data, nota, pasta) e
  apagar. `.../:documentId/file` descarrega o ficheiro pelo id do documento.
- Uma pasta só se apaga vazia (409 `FOLDER_NOT_EMPTY`). Apagar um documento apaga o ficheiro no S3
  antes da linha ([ADR 0021](0021-s3-delete-before-db.md)).
- O portal tem `GET /v1/portal/condominiums/:cid/document-folders` (pastas públicas com os seus
  documentos) e `GET .../documents/:documentId/file`, que responde 404 a um documento de pasta
  privada.
- Uma API key lê as pastas e os documentos e descarrega o ficheiro; não escreve
  ([ADR 0042](0042-ai-api-keys.md)).

## Consequências

- As 28 atas vivem numa pasta "Atas", cada uma com a sua data e nota, e tornam-se públicas ou
  privadas de uma vez.
- `core.assembly.minutes_document_id` continua a apontar para um documento.
- A migração `015_document_folder.sql` criou uma pasta por categoria e visibilidade em uso, com o
  nome da categoria ("Atas", "Plantas", ...; " (privados)" quando a mesma categoria tinha documentos
  públicos e privados). `title`, `description` e `published_at` passaram a `name`, `note` e
  `document_date`. Aborta se algum documento vivo não tiver exatamente um ficheiro, e no fim
  confirma documento a documento que nada mudou.

## Alternativas rejeitadas

- **Documento com vários anexos** (uma "Ata" com as 28 atas dentro): cada ata tem a sua data e a sua
  nota, e o portal abre-as uma a uma. Seriam 28 anexos com metadados dentro de um registo.
- **Categorias fixas**: obrigavam a escolher "Outros"; uma pasta tem o nome que o condomínio quiser.
- **Visibilidade por documento**: 28 decisões iguais em vez de uma, e um documento esquecido privado
  numa pasta pública.
- **Subpastas**: os condomínios atuais têm 5 pastas; um nível chega.

## Sinais de alerta para code review

- Ler `is_public` no documento: a visibilidade é da pasta.
- Uma rota do portal que serve um documento sem `findPublicDocument` (documento vivo em pasta viva e
  pública).
- Apagar uma pasta com documentos, ou apagar documentos sem `softDeleteAttachmentsForEntity` antes.
- Um segundo anexo no mesmo documento.
- Ordenar documentos por `created_at`.

## Referências

- `src/db/migrations/015_document_folder.sql`; tenant guard em
  `src/db/components/020_trg_tenant_guard.sql`
- `$api/modules/admin/document/` (`_query.ts`, `_helpers.ts`, `folders.ts`, `documents.ts`)
- `$api/modules/portal/document.ts`, `document_attachments.ts`
- `$panel/controllers/documents.ts`, `templates/pages/documents/`, `pages/portal/documents.vto`
- Testes: `test_api/api_admin_document_test.ts`, `api_portal_document_test.ts`,
  `test_sql/tests/0049_documents.sql`
