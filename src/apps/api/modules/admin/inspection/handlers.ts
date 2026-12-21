// Handlers HTTP thin sobre `_helpers.ts`. Admin (super/manager) acede a tudo;
// occupants não (exceto /portal).

import type { Context } from "hono";
import { STATUS_CODE } from "@std/http";
import { Postgres } from "$api/libs/postgres/postgres.ts";
import { schema } from "$api/libs/postgres/schemas/mod.ts";
import { byIdInCondo } from "$api/libs/shared/by_id_in_condo.ts";
import { requireCondominiumId } from "$api/libs/shared/require_condominium.ts";
import { requireCondoAdmin } from "$api/libs/shared/require_condo_admin.ts";
import { requireParam } from "$api/libs/shared/require_param.ts";
import { findEntityOrFail } from "$api/libs/shared/find_entity.ts";
import { dtoValidator } from "$api/libs/shared/dto_validator.ts";
import { assertOwnership } from "$api/libs/shared/assert_ownership.ts";
import { AppError } from "$api/libs/error/app_error.ts";
import { requireActor } from "$api/middleware/api_auth.ts";
import { getObject } from "$api/libs/storage/s3.ts";
import {
  inspectionCreateSchema,
  inspectionItemCreateSchema,
  inspectionItemUpdateSchema,
  inspectionUpdateSchema,
} from "$api/libs/model/inspection.ts";
import {
  formatInspectionForResponse,
  formatInspectionItemForPortal,
  formatInspectionItemForResponse,
  type InspectionItemStatus,
} from "./_projection.ts";
import {
  safeAttachmentServeHeaders,
  validateAttachmentMime,
} from "$api/libs/shared/validate_attachment.ts";
import {
  addAttachment,
  countInspectionAlerts,
  createInspection,
  createInspectionItem,
  findInspectionOrFail,
  findItemOrFail,
  listAttachmentsFor,
  loadInspectionItems,
  softDeleteInspection,
  softDeleteInspectionAttachment,
  softDeleteInspectionItem,
  updateInspection,
  updateInspectionItem,
} from "./_helpers.ts";

import { env } from "$config/env.ts";
const MAX_FILE_SIZE = env.upload.maxFileSizeBytes;

const STATUSES = new Set<InspectionItemStatus>([
  "ok",
  "due_soon",
  "expired",
  "missing",
  "inactive",
]);

function adminContext(ctx: Context): string | undefined {
  const cid = requireCondominiumId(ctx);
  if (!cid) return;
  requireCondoAdmin(ctx, { action: "aceder a inspeções" });
  return cid;
}

/** Item com histórico e anexos, como o devolve o detalhe. */
async function itemResponse(postgres: Postgres, cid: string, itemId: string) {
  const { items, inspectionsByItem, attachmentsByInspection } = await loadInspectionItems(
    postgres,
    cid,
    { itemId, withAttachments: true },
  );
  const item = findEntityOrFail(items[0], "Item de inspeção");
  return formatInspectionItemForResponse(
    item,
    inspectionsByItem.get(item.id) ?? [],
    attachmentsByInspection,
    { withHistory: true },
  );
}

/** Uma inspeção com empresa e anexos. */
async function inspectionResponse(postgres: Postgres, cid: string, inspectionId: string) {
  const row = await postgres.query((db) =>
    db.query.inspection.findFirst({
      where: byIdInCondo(schema.inspection, inspectionId, cid),
      with: { supplier: { columns: { id: true, name: true, nif: true } } },
    })
  );
  const inspection = findEntityOrFail(row, "Inspeção");
  return formatInspectionForResponse(
    inspection,
    await listAttachmentsFor(postgres, cid, inspectionId),
  );
}

// ─── GET /v1/admin/condominiums/:cid/inspection-items ────────────────────────
export const listInspectionItemsHandler = async (ctx: Context, postgres: Postgres) => {
  const cid = adminContext(ctx);
  if (!cid) return;

  const status = ctx.req.query("status") as InspectionItemStatus | undefined;
  const { items, inspectionsByItem } = await loadInspectionItems(postgres, cid);
  const data = items
    .map((it) => formatInspectionItemForResponse(it, inspectionsByItem.get(it.id) ?? []))
    .filter((it) => !status || !STATUSES.has(status) || it.status === status);
  return ctx.json({ data });
};

// ─── GET /v1/admin/condominiums/:cid/inspection-items/portal ─────────────────
// Só itens ativos, para o condómino. Sem admin role: qualquer member do condo pode ler.
export const listPortalInspectionItemsHandler = async (ctx: Context, postgres: Postgres) => {
  const cid = requireCondominiumId(ctx);
  if (!cid) return;

  const { items, inspectionsByItem } = await loadInspectionItems(postgres, cid, {
    onlyActive: true,
  });
  const data = items.map((it) =>
    formatInspectionItemForPortal(it, inspectionsByItem.get(it.id) ?? [])
  );
  return ctx.json({ data });
};

// ─── GET /v1/admin/condominiums/:cid/inspection-items/alerts/count ───────────
export const countAlertsHandler = async (ctx: Context, postgres: Postgres) => {
  const cid = adminContext(ctx);
  if (!cid) return;
  const count = await countInspectionAlerts(postgres, cid);
  return ctx.json({ data: { count } });
};

// ─── GET /v1/admin/condominiums/:cid/inspection-items/:itemId ────────────────
export const retrieveInspectionItemHandler = async (ctx: Context, postgres: Postgres) => {
  const cid = adminContext(ctx);
  if (!cid) return;
  const itemId = requireParam(ctx, "itemId");
  return ctx.json({ data: await itemResponse(postgres, cid, itemId) });
};

// ─── POST /v1/admin/condominiums/:cid/inspection-items ───────────────────────
export const createInspectionItemHandler = async (ctx: Context, postgres: Postgres) => {
  const cid = adminContext(ctx);
  if (!cid) return;
  const actor = requireActor(ctx);

  const dto = await dtoValidator(inspectionItemCreateSchema, await ctx.req.json());
  const created = await createInspectionItem(postgres, {
    condominiumId: cid,
    actor,
    data: dto,
    // Ativo aparece aos condóminos: o de uma IA espera pela administração (ADR 0042).
    isActive: !ctx.get("apiKeyId"),
  });
  return ctx.json(
    { data: formatInspectionItemForResponse(created, [], new Map(), { withHistory: true }) },
    STATUS_CODE.Created,
  );
};

// ─── PATCH /v1/admin/condominiums/:cid/inspection-items/:itemId ──────────────
export const updateInspectionItemHandler = async (ctx: Context, postgres: Postgres) => {
  const cid = adminContext(ctx);
  if (!cid) return;
  const actor = requireActor(ctx);
  const itemId = requireParam(ctx, "itemId");

  const dto = await dtoValidator(inspectionItemUpdateSchema, await ctx.req.json());
  await updateInspectionItem(postgres, { condominiumId: cid, itemId, actor, patch: dto });
  return ctx.json({ data: await itemResponse(postgres, cid, itemId) });
};

// ─── POST /v1/admin/condominiums/:cid/inspection-items/:itemId/activate ──────
// ─── POST /v1/admin/condominiums/:cid/inspection-items/:itemId/deactivate ────
function makeSetActiveHandler(isActive: boolean) {
  return async (ctx: Context, postgres: Postgres) => {
    const cid = adminContext(ctx);
    if (!cid) return;
    const actor = requireActor(ctx);
    const itemId = requireParam(ctx, "itemId");
    await updateInspectionItem(postgres, {
      condominiumId: cid,
      itemId,
      actor,
      patch: { isActive },
    });
    return ctx.json({ data: await itemResponse(postgres, cid, itemId) });
  };
}

export const activateHandler = makeSetActiveHandler(true);
export const deactivateHandler = makeSetActiveHandler(false);

// ─── DELETE /v1/admin/condominiums/:cid/inspection-items/:itemId ─────────────
export const deleteInspectionItemHandler = async (ctx: Context, postgres: Postgres) => {
  const cid = adminContext(ctx);
  if (!cid) return;
  const actor = requireActor(ctx);
  const itemId = requireParam(ctx, "itemId");
  await softDeleteInspectionItem(postgres, { condominiumId: cid, itemId, actor });
  return new Response(null, { status: STATUS_CODE.NoContent });
};

// ═══ Inspeções de um item ═════════════════════════════════════════════════════

// ─── POST /v1/admin/condominiums/:cid/inspection-items/:itemId/inspections ───
export const createInspectionHandler = async (ctx: Context, postgres: Postgres) => {
  const cid = adminContext(ctx);
  if (!cid) return;
  const actor = requireActor(ctx);
  const itemId = requireParam(ctx, "itemId");

  const item = await findItemOrFail(postgres, cid, itemId);
  const dto = await dtoValidator(inspectionCreateSchema, await ctx.req.json());
  await assertOwnership(postgres, dto, cid, { supplier: "supplierId" });

  const created = await createInspection(postgres, {
    condominiumId: cid,
    item,
    actor,
    data: dto,
  });
  return ctx.json(
    { data: await inspectionResponse(postgres, cid, created.id) },
    STATUS_CODE.Created,
  );
};

// ─── PATCH /v1/admin/condominiums/:cid/inspection-items/:itemId/inspections/:inspectionId ─
export const updateInspectionHandler = async (ctx: Context, postgres: Postgres) => {
  const cid = adminContext(ctx);
  if (!cid) return;
  const actor = requireActor(ctx);
  const itemId = requireParam(ctx, "itemId");
  const inspectionId = requireParam(ctx, "inspectionId");

  await findInspectionOrFail(postgres, cid, itemId, inspectionId);
  const dto = await dtoValidator(inspectionUpdateSchema, await ctx.req.json());
  await assertOwnership(postgres, dto, cid, { supplier: "supplierId" });

  await updateInspection(postgres, { condominiumId: cid, inspectionId, actor, patch: dto });
  return ctx.json({ data: await inspectionResponse(postgres, cid, inspectionId) });
};

// ─── DELETE /v1/admin/condominiums/:cid/inspection-items/:itemId/inspections/:inspectionId ─
export const deleteInspectionHandler = async (ctx: Context, postgres: Postgres) => {
  const cid = adminContext(ctx);
  if (!cid) return;
  const actor = requireActor(ctx);
  const itemId = requireParam(ctx, "itemId");
  const inspectionId = requireParam(ctx, "inspectionId");

  await findInspectionOrFail(postgres, cid, itemId, inspectionId);
  await softDeleteInspection(postgres, { condominiumId: cid, inspectionId, actor });
  return new Response(null, { status: STATUS_CODE.NoContent });
};

// ═══ Anexos de uma inspeção ═══════════════════════════════════════════════════

// ─── POST .../inspection-items/:itemId/inspections/:inspectionId/attachments ─ (multipart) ─
export const uploadAttachmentHandler = async (ctx: Context, postgres: Postgres) => {
  const cid = adminContext(ctx);
  if (!cid) return;
  const actor = requireActor(ctx);
  const itemId = requireParam(ctx, "itemId");
  const inspectionId = requireParam(ctx, "inspectionId");

  // Verifica que a inspeção existe antes do upload (evita objeto S3 orfão).
  const inspection = await findInspectionOrFail(postgres, cid, itemId, inspectionId);

  const form = await ctx.req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) {
    throw new AppError({
      message: "Campo `file` em falta no multipart",
      statusCode: STATUS_CODE.BadRequest,
      code: "VALIDATION_ERROR",
    });
  }
  if (file.size === 0) {
    throw new AppError({
      message: "Ficheiro vazio",
      statusCode: STATUS_CODE.BadRequest,
      code: "EMPTY_FILE",
    });
  }
  if (file.size > MAX_FILE_SIZE) {
    throw new AppError({
      message: `Ficheiro muito grande (max ${MAX_FILE_SIZE / 1024 / 1024} MB)`,
      statusCode: STATUS_CODE.ContentTooLarge,
      code: "FILE_TOO_LARGE",
    });
  }

  const bytes = new Uint8Array(await file.arrayBuffer());

  // Validação MIME (allowlist + magic bytes) - defesa contra XSS via SVG/HTML.
  validateAttachmentMime(file.type || "application/octet-stream", bytes);

  const attachment = await addAttachment(postgres, {
    condominiumId: cid,
    inspectionId: inspection.id,
    actor,
    filename: file.name || "anexo",
    mimeType: file.type || "application/octet-stream",
    bytes,
  });
  return ctx.json(
    {
      data: await inspectionResponse(postgres, cid, inspection.id),
      attachment: { id: attachment.id, filename: attachment.filename },
    },
    STATUS_CODE.Created,
  );
};

// ─── GET .../inspections/:inspectionId/attachments/:attachmentId ─────────────
export const serveAttachmentHandler = async (ctx: Context, postgres: Postgres) => {
  const cid = adminContext(ctx);
  if (!cid) return;
  const itemId = requireParam(ctx, "itemId");
  const inspectionId = requireParam(ctx, "inspectionId");
  const attachmentId = requireParam(ctx, "attachmentId");

  await findInspectionOrFail(postgres, cid, itemId, inspectionId);
  const r = await postgres.query((db) =>
    db.query.attachment.findFirst({
      where: (a, ops) =>
        ops.and(
          ops.eq(a.id, attachmentId),
          ops.eq(a.entityType, "inspection"),
          ops.eq(a.entityId, inspectionId),
          ops.eq(a.condominiumId, cid),
          ops.isNull(a.deletedAt),
        ),
    })
  );
  const att = findEntityOrFail(r, "Anexo");

  try {
    const bytes = await getObject(att.storageKey);
    return new Response(bytes as unknown as BodyInit, {
      status: 200,
      headers: safeAttachmentServeHeaders(
        att.mimeType || "application/octet-stream",
        att.filename,
        bytes.byteLength,
      ),
    });
  } catch (e) {
    throw new AppError({
      message: `Erro a servir anexo: ${(e as Error).message}`,
      statusCode: STATUS_CODE.NotFound,
      code: "ATTACHMENT_NOT_FOUND",
    });
  }
};

// ─── DELETE .../inspections/:inspectionId/attachments/:attachmentId ──────────
export const deleteAttachmentHandler = async (ctx: Context, postgres: Postgres) => {
  const cid = adminContext(ctx);
  if (!cid) return;
  const actor = requireActor(ctx);
  const itemId = requireParam(ctx, "itemId");
  const inspectionId = requireParam(ctx, "inspectionId");
  const attachmentId = requireParam(ctx, "attachmentId");

  await findInspectionOrFail(postgres, cid, itemId, inspectionId);
  const deleted = await softDeleteInspectionAttachment(postgres, {
    condominiumId: cid,
    inspectionId,
    attachmentId,
    actor,
  });
  if (!deleted) {
    throw new AppError({
      message: "Anexo não encontrado",
      statusCode: STATUS_CODE.NotFound,
      code: "NOT_FOUND",
    });
  }
  return new Response(null, { status: STATUS_CODE.NoContent });
};
