// Leituras de pastas e documentos, partilhadas por admin, portal e keys. A visibilidade é sempre
// da pasta (`buildFolderWhere`).

import { and, count, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { STATUS_CODE } from "@std/http";
import type { Postgres } from "$api/libs/postgres/postgres.ts";
import { schema } from "$api/libs/postgres/schemas/mod.ts";
import type { AttachmentSelect } from "$api/libs/postgres/schemas/attachment.ts";
import type { DocumentFolderSelect, DocumentSelect } from "$api/libs/postgres/schemas/document.ts";
import { byIdInCondo } from "$api/libs/shared/by_id_in_condo.ts";
import { AppError } from "$api/libs/error/app_error.ts";
import { type DocumentResponse, formatDocument } from "./_projection.ts";
import { buildFolderWhere, type FolderScope, sortDocuments, sortFolders } from "./_query.ts";

const { document, documentFolder, attachment } = schema;

export function notFound(message: string): AppError {
  return new AppError({ message, statusCode: STATUS_CODE.NotFound, code: "NOT_FOUND" });
}

export async function loadFolders(
  postgres: Postgres,
  condominiumId: string,
  scope: FolderScope,
): Promise<DocumentFolderSelect[]> {
  const rows = await postgres.query((db) =>
    db.query.documentFolder.findMany({ where: buildFolderWhere({ condominiumId, scope }) })
  );
  return sortFolders(rows);
}

export async function findFolder(
  postgres: Postgres,
  condominiumId: string,
  folderId: string,
  scope: FolderScope,
): Promise<DocumentFolderSelect | undefined> {
  return await postgres.query((db) =>
    db.query.documentFolder.findFirst({
      where: buildFolderWhere({ condominiumId, scope, folderId }),
    })
  );
}

export async function findFolderOrFail(
  postgres: Postgres,
  condominiumId: string,
  folderId: string,
): Promise<DocumentFolderSelect> {
  const folder = await findFolder(postgres, condominiumId, folderId, "all");
  if (!folder) throw notFound("Pasta não encontrada");
  return folder;
}

/** Documentos ativos por pasta. */
export async function countDocuments(
  postgres: Postgres,
  condominiumId: string,
): Promise<Map<string, number>> {
  const rows = await postgres.query((db) =>
    db.select({ folderId: document.folderId, n: count() }).from(document)
      .where(and(eq(document.condominiumId, condominiumId), isNull(document.deletedAt)))
      .groupBy(document.folderId)
  );
  return new Map(rows.map((r) => [r.folderId, Number(r.n)]));
}

/** O ficheiro de cada documento (o anexo ativo mais recente). */
export async function filesFor(
  postgres: Postgres,
  condominiumId: string,
  documentIds: string[],
): Promise<Map<string, AttachmentSelect>> {
  if (documentIds.length === 0) return new Map();
  const rows = await postgres.query((db) =>
    db.select().from(attachment).where(and(
      eq(attachment.condominiumId, condominiumId),
      eq(attachment.entityType, "document"),
      inArray(attachment.entityId, documentIds),
      isNull(attachment.deletedAt),
    )).orderBy(sql`${attachment.createdAt} ASC`)
  );
  return new Map(rows.map((a) => [a.entityId, a]));
}

/** Documentos ativos destas pastas, com o ficheiro, na ordem de mostrar. */
export async function loadDocuments(
  postgres: Postgres,
  condominiumId: string,
  folderIds: string[],
): Promise<DocumentResponse[]> {
  if (folderIds.length === 0) return [];
  const rows = await postgres.query((db) =>
    db.select().from(document).where(and(
      eq(document.condominiumId, condominiumId),
      inArray(document.folderId, folderIds),
      isNull(document.deletedAt),
    ))
  );
  const files = await filesFor(postgres, condominiumId, rows.map((d) => d.id));
  return sortDocuments(rows.map((d) => formatDocument(d, files.get(d.id))));
}

export async function findDocument(
  postgres: Postgres,
  condominiumId: string,
  documentId: string,
): Promise<DocumentSelect | undefined> {
  const [row] = await postgres.query((db) =>
    db.select().from(document).where(byIdInCondo(document, documentId, condominiumId))
  );
  return row;
}

/** Documento que o portal pode ver: ativo e numa pasta pública. */
export async function findPublicDocument(
  postgres: Postgres,
  condominiumId: string,
  documentId: string,
): Promise<DocumentSelect | undefined> {
  const doc = await findDocument(postgres, condominiumId, documentId);
  if (!doc) return undefined;
  const folder = await findFolder(postgres, condominiumId, doc.folderId, "public");
  return folder ? doc : undefined;
}

/** Recusa um nome de pasta já usado neste condomínio (sem distinguir maiúsculas). */
export async function assertFolderNameFree(
  postgres: Postgres,
  condominiumId: string,
  name: string,
  exceptFolderId?: string,
): Promise<void> {
  const [taken] = await postgres.query((db) =>
    db.select({ id: documentFolder.id }).from(documentFolder).where(and(
      eq(documentFolder.condominiumId, condominiumId),
      isNull(documentFolder.deletedAt),
      sql`lower(${documentFolder.name}) = lower(${name})`,
      exceptFolderId ? ne(documentFolder.id, exceptFolderId) : undefined,
    )).limit(1)
  );
  if (taken) {
    throw new AppError({
      message: "Já existe uma pasta com esse nome.",
      statusCode: STATUS_CODE.Conflict,
      code: "FOLDER_NAME_TAKEN",
    });
  }
}
