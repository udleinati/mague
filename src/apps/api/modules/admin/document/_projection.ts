// Formato das pastas e documentos nas respostas (admin, portal e keys). Sem colunas de autor.

import type { AttachmentSelect } from "$api/libs/postgres/schemas/attachment.ts";
import type { DocumentFolderSelect, DocumentSelect } from "$api/libs/postgres/schemas/document.ts";

export function formatFolder(row: DocumentFolderSelect, documentCount: number) {
  return {
    id: row.id,
    name: row.name,
    note: row.note ?? null,
    isPublic: row.isPublic,
    documentCount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** `file` é o único anexo do documento: dá o nome, o tipo e o tamanho do ficheiro. */
export function formatDocument(row: DocumentSelect, file: AttachmentSelect | undefined) {
  return {
    id: row.id,
    folderId: row.folderId,
    name: row.name,
    date: row.documentDate ?? null,
    note: row.note ?? null,
    filename: file?.filename ?? null,
    mimeType: file?.mimeType ?? null,
    fileSize: file?.fileSize ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export type DocumentResponse = ReturnType<typeof formatDocument>;
