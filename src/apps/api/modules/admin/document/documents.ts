// Documentos: cada um é um ficheiro numa pasta. Envia-se para a pasta
// (POST /document-folders/:folderId/documents), muda-se e descarrega-se em /documents/:documentId.

import type { Context } from "hono";
import { STATUS_CODE } from "@std/http";
import type { Postgres } from "$api/libs/postgres/postgres.ts";
import { schema } from "$api/libs/postgres/schemas/mod.ts";
import { makeAttachmentManager } from "$api/libs/attachments/manager.ts";
import {
  assertUploadable,
  softDeleteAttachmentsForEntity,
  uploadAttachment,
} from "$api/libs/attachments/mod.ts";
import { shrinkImage } from "$api/libs/attachments/shrink_image.ts";
import { byIdInCondo } from "$api/libs/shared/by_id_in_condo.ts";
import { dtoValidator } from "$api/libs/shared/dto_validator.ts";
import { requireCondominiumId } from "$api/libs/shared/require_condominium.ts";
import { requireParam } from "$api/libs/shared/require_param.ts";
import { AppError } from "$api/libs/error/app_error.ts";
import { requireActor } from "$api/middleware/api_auth.ts";
import { documentUpdateSchema } from "$api/libs/model/document.ts";
import { formatDocument } from "./_projection.ts";
import { documentNameFromFilename } from "./_query.ts";
import { filesFor, findDocument, findFolderOrFail, notFound } from "./_helpers.ts";

const files = makeAttachmentManager({
  entityType: "document",
  paramName: "documentId",
  entityNamePT: "Documento",
  ownershipQuery: (postgres, documentId, cid) => findDocument(postgres, cid, documentId),
  serialize: (a) => a,
});

/** GET /documents/:documentId/file - o ficheiro em si. */
export const serveDocumentFile = files.serveSole;

async function findDocumentOrFail(postgres: Postgres, cid: string, documentId: string) {
  const doc = await findDocument(postgres, cid, documentId);
  if (!doc) throw notFound("Documento não encontrado");
  return doc;
}

async function respondDocument(
  ctx: Context,
  postgres: Postgres,
  cid: string,
  documentId: string,
  status: 200 | 201 = STATUS_CODE.OK,
) {
  const doc = await findDocumentOrFail(postgres, cid, documentId);
  const [folder, fileMap] = await Promise.all([
    findFolderOrFail(postgres, cid, doc.folderId),
    filesFor(postgres, cid, [doc.id]),
  ]);
  return ctx.json({
    data: {
      ...formatDocument(doc, fileMap.get(doc.id)),
      folder: { id: folder.id, name: folder.name, isPublic: folder.isPublic },
    },
  }, status);
}

export const getDocument = async (ctx: Context, postgres: Postgres) => {
  const cid = requireCondominiumId(ctx);
  return await respondDocument(ctx, postgres, cid, requireParam(ctx, "documentId"));
};

/** Multipart, campo `file`. O nome do documento sai do nome do ficheiro. */
export const uploadDocument = async (ctx: Context, postgres: Postgres) => {
  const cid = requireCondominiumId(ctx);
  const folder = await findFolderOrFail(postgres, cid, requireParam(ctx, "folderId"));
  const actor = requireActor(ctx);

  const file = (await ctx.req.formData()).get("file");
  if (!(file instanceof File)) {
    throw new AppError({
      message: "Campo `file` em falta no multipart",
      statusCode: STATUS_CODE.BadRequest,
      code: "VALIDATION_ERROR",
    });
  }
  const upload = await shrinkImage({
    filename: file.name || "documento",
    mimeType: file.type || "application/octet-stream",
    bytes: new Uint8Array(await file.arrayBuffer()),
  });
  assertUploadable(upload.bytes, upload.mimeType);

  const [doc] = await postgres.query((db) =>
    db.insert(schema.document).values({
      condominiumId: cid,
      folderId: folder.id,
      name: documentNameFromFilename(file.name),
      createdBy: actor,
      updatedBy: actor,
    }).returning()
  );
  try {
    await uploadAttachment({
      postgres,
      condominiumId: cid,
      entityType: "document",
      entityId: doc.id,
      actor,
      ...upload,
    });
  } catch (err) {
    // Sem ficheiro não há documento.
    await postgres.query((db) =>
      db.update(schema.document)
        .set({ deletedAt: new Date(), deletedBy: actor })
        .where(byIdInCondo(schema.document, doc.id, cid))
    );
    throw err;
  }
  return await respondDocument(ctx, postgres, cid, doc.id, STATUS_CODE.Created);
};

export const updateDocument = async (ctx: Context, postgres: Postgres) => {
  const cid = requireCondominiumId(ctx);
  const documentId = requireParam(ctx, "documentId");
  const body = await dtoValidator(documentUpdateSchema, await ctx.req.json());
  await findDocumentOrFail(postgres, cid, documentId);
  if (body.folderId !== undefined) await findFolderOrFail(postgres, cid, body.folderId);

  await postgres.query((db) =>
    db.update(schema.document)
      .set({
        name: body.name,
        note: body.note,
        documentDate: body.date,
        folderId: body.folderId,
        updatedAt: new Date(),
        updatedBy: requireActor(ctx),
      })
      .where(byIdInCondo(schema.document, documentId, cid))
  );
  return await respondDocument(ctx, postgres, cid, documentId);
};

export const deleteDocument = async (ctx: Context, postgres: Postgres) => {
  const cid = requireCondominiumId(ctx);
  const documentId = requireParam(ctx, "documentId");
  await findDocumentOrFail(postgres, cid, documentId);
  const actor = requireActor(ctx);

  // Ficheiro no S3 primeiro, depois a linha (ADR 0021).
  await softDeleteAttachmentsForEntity({
    postgres,
    condominiumId: cid,
    entityType: "document",
    entityId: documentId,
    actor,
  });
  await postgres.query((db) =>
    db.update(schema.document)
      .set({ deletedAt: new Date(), updatedAt: new Date(), deletedBy: actor })
      .where(byIdInCondo(schema.document, documentId, cid))
  );
  return new Response(null, { status: STATUS_CODE.NoContent });
};
