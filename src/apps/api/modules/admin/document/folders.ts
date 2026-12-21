// Pastas de documentos: /document-folders[/:folderId]. Apaga-se só uma pasta vazia.

import type { Context } from "hono";
import { STATUS_CODE } from "@std/http";
import type { Postgres } from "$api/libs/postgres/postgres.ts";
import { schema } from "$api/libs/postgres/schemas/mod.ts";
import { byIdInCondo } from "$api/libs/shared/by_id_in_condo.ts";
import { dtoValidator } from "$api/libs/shared/dto_validator.ts";
import { requireCondominiumId } from "$api/libs/shared/require_condominium.ts";
import { requireParam } from "$api/libs/shared/require_param.ts";
import { AppError } from "$api/libs/error/app_error.ts";
import { requireActor } from "$api/middleware/api_auth.ts";
import {
  documentFolderCreateSchema,
  documentFolderUpdateSchema,
} from "$api/libs/model/document.ts";
import { formatFolder } from "./_projection.ts";
import {
  assertFolderNameFree,
  countDocuments,
  findFolderOrFail,
  loadDocuments,
  loadFolders,
} from "./_helpers.ts";

export const listFolders = async (ctx: Context, postgres: Postgres) => {
  const cid = requireCondominiumId(ctx);
  const [folders, counts] = await Promise.all([
    loadFolders(postgres, cid, "all"),
    countDocuments(postgres, cid),
  ]);
  return ctx.json({ data: folders.map((f) => formatFolder(f, counts.get(f.id) ?? 0)) });
};

export const getFolder = async (ctx: Context, postgres: Postgres) => {
  const cid = requireCondominiumId(ctx);
  const folder = await findFolderOrFail(postgres, cid, requireParam(ctx, "folderId"));
  const documents = await loadDocuments(postgres, cid, [folder.id]);
  return ctx.json({ data: { ...formatFolder(folder, documents.length), documents } });
};

export const createFolder = async (ctx: Context, postgres: Postgres) => {
  const cid = requireCondominiumId(ctx);
  const actor = requireActor(ctx);
  const body = await dtoValidator(documentFolderCreateSchema, await ctx.req.json());
  await assertFolderNameFree(postgres, cid, body.name);

  const [created] = await postgres.query((db) =>
    db.insert(schema.documentFolder).values({
      condominiumId: cid,
      name: body.name,
      note: body.note ?? null,
      isPublic: body.isPublic,
      createdBy: actor,
      updatedBy: actor,
    }).returning()
  );
  return ctx.json({ data: formatFolder(created, 0) }, STATUS_CODE.Created);
};

export const updateFolder = async (ctx: Context, postgres: Postgres) => {
  const cid = requireCondominiumId(ctx);
  const folderId = requireParam(ctx, "folderId");
  const body = await dtoValidator(documentFolderUpdateSchema, await ctx.req.json());
  await findFolderOrFail(postgres, cid, folderId);
  if (body.name !== undefined) await assertFolderNameFree(postgres, cid, body.name, folderId);

  const [updated] = await postgres.query((db) =>
    db.update(schema.documentFolder)
      .set({ ...body, updatedAt: new Date(), updatedBy: requireActor(ctx) })
      .where(byIdInCondo(schema.documentFolder, folderId, cid))
      .returning()
  );
  const counts = await countDocuments(postgres, cid);
  return ctx.json({ data: formatFolder(updated, counts.get(folderId) ?? 0) });
};

export const deleteFolder = async (ctx: Context, postgres: Postgres) => {
  const cid = requireCondominiumId(ctx);
  const folderId = requireParam(ctx, "folderId");
  await findFolderOrFail(postgres, cid, folderId);

  const inside = (await countDocuments(postgres, cid)).get(folderId) ?? 0;
  if (inside > 0) {
    throw new AppError({
      message: `A pasta tem ${inside} ${
        inside === 1 ? "documento" : "documentos"
      }. Move-os ou apaga-os primeiro.`,
      statusCode: STATUS_CODE.Conflict,
      code: "FOLDER_NOT_EMPTY",
    });
  }

  const actor = requireActor(ctx);
  await postgres.query((db) =>
    db.update(schema.documentFolder)
      .set({ deletedAt: new Date(), updatedAt: new Date(), deletedBy: actor })
      .where(byIdInCondo(schema.documentFolder, folderId, cid))
  );
  return new Response(null, { status: STATUS_CODE.NoContent });
};
