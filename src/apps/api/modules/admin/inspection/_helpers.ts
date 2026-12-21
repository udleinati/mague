// Helpers core de itens de inspeção e das suas inspeções: leitura com a inspeção atual,
// CRUD, activate/deactivate, anexos (por inspeção) e counter de alertas.

import { STATUS_CODE } from "@std/http";
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Postgres } from "$api/libs/postgres/postgres.ts";
import { schema } from "$api/libs/postgres/schemas/mod.ts";
import { byIdInCondo } from "$api/libs/shared/by_id_in_condo.ts";
import { AppError } from "$api/libs/error/app_error.ts";
import type { ActorSnapshot } from "$api/libs/postgres/schemas/_audit.ts";
import type {
  InspectionAttachmentSelect,
  InspectionItemSelect,
  InspectionItemUpdate,
  InspectionSelect,
  InspectionUpdate,
} from "$api/libs/postgres/schemas/mod.ts";
import {
  softDeleteAttachment as sharedSoftDelete,
  softDeleteAttachmentsForEntity,
  uploadAttachment as sharedUpload,
} from "$api/libs/attachments/mod.ts";
import { shrinkImage } from "$api/libs/attachments/shrink_image.ts";
import {
  computeInspectionItemStatus,
  type InspectionItemStatus,
  type InspectionRowLike,
  isAlertStatus,
  sortInspectionsNewestFirst,
} from "./_projection.ts";

const SUPPLIER_COLUMNS = { columns: { id: true, name: true, nif: true } } as const;

export type InspectionWithSupplier = InspectionSelect & {
  supplier: { id: string; name: string; nif: string | null } | null;
};

export interface LoadedItems {
  items: InspectionItemSelect[];
  inspectionsByItem: Map<string, InspectionWithSupplier[]>;
  attachmentsByInspection: Map<string, InspectionAttachmentSelect[]>;
}

// ═══ Leitura ══════════════════════════════════════════════════════════════════

/** Itens do condomínio com todas as inspeções vivas (3 queries, sem N+1). */
export async function loadInspectionItems(
  postgres: Postgres,
  condominiumId: string,
  options: { onlyActive?: boolean; itemId?: string; withAttachments?: boolean } = {},
): Promise<LoadedItems> {
  const items = await postgres.query((db) =>
    db.query.inspectionItem.findMany({
      where: (it, ops) =>
        ops.and(
          ops.eq(it.condominiumId, condominiumId),
          ops.isNull(it.deletedAt),
          options.itemId ? ops.eq(it.id, options.itemId) : undefined,
          options.onlyActive ? ops.eq(it.isActive, true) : undefined,
        ),
      orderBy: (it, ops) => [ops.asc(it.name)],
      limit: 500,
    })
  );
  const inspectionsByItem = new Map<string, InspectionWithSupplier[]>();
  const attachmentsByInspection = new Map<string, InspectionAttachmentSelect[]>();
  if (items.length === 0) return { items, inspectionsByItem, attachmentsByInspection };

  const inspections = await postgres.query((db) =>
    db.query.inspection.findMany({
      where: (i, ops) =>
        ops.and(
          ops.eq(i.condominiumId, condominiumId),
          inArray(i.inspectionItemId, items.map((it) => it.id)),
          ops.isNull(i.deletedAt),
        ),
      with: { supplier: SUPPLIER_COLUMNS },
    })
  ) as InspectionWithSupplier[];
  for (const row of sortInspectionsNewestFirst(inspections)) {
    const arr = inspectionsByItem.get(row.inspectionItemId) ?? [];
    arr.push(row);
    inspectionsByItem.set(row.inspectionItemId, arr);
  }

  if (options.withAttachments && inspections.length > 0) {
    const attachments = await postgres.query((db) =>
      db.query.attachment.findMany({
        where: (a, ops) =>
          ops.and(
            ops.eq(a.condominiumId, condominiumId),
            ops.eq(a.entityType, "inspection"),
            inArray(a.entityId, inspections.map((i) => i.id)),
            ops.isNull(a.deletedAt),
          ),
        orderBy: (a, ops) => [ops.desc(a.createdAt)],
      })
    );
    for (const att of attachments) {
      const arr = attachmentsByInspection.get(att.entityId) ?? [];
      arr.push(att as unknown as InspectionAttachmentSelect);
      attachmentsByInspection.set(att.entityId, arr);
    }
  }
  return { items, inspectionsByItem, attachmentsByInspection };
}

export function itemStatus(
  item: InspectionItemSelect,
  inspections: InspectionRowLike[],
  todayIso: string,
): InspectionItemStatus {
  return computeInspectionItemStatus(
    inspections[0]?.validUntil ?? null,
    item.notifyDaysBefore,
    item.isActive,
    todayIso,
  );
}

/** Badge do menu: itens ativos a renovar, vencidos ou sem inspeção. */
export async function countInspectionAlerts(
  postgres: Postgres,
  condominiumId: string,
): Promise<number> {
  const { items, inspectionsByItem } = await loadInspectionItems(postgres, condominiumId, {
    onlyActive: true,
  });
  const today = new Date().toISOString().slice(0, 10);
  return items.filter((it) =>
    isAlertStatus(itemStatus(it, inspectionsByItem.get(it.id) ?? [], today))
  ).length;
}

export async function findItemOrFail(
  postgres: Postgres,
  condominiumId: string,
  itemId: string,
): Promise<InspectionItemSelect> {
  const item = await postgres.query((db) =>
    db.query.inspectionItem.findFirst({
      where: byIdInCondo(schema.inspectionItem, itemId, condominiumId),
    })
  );
  if (!item) throw notFound("Item de inspeção não encontrado");
  return item;
}

export async function findInspectionOrFail(
  postgres: Postgres,
  condominiumId: string,
  itemId: string,
  inspectionId: string,
): Promise<InspectionSelect> {
  const row = await postgres.query((db) =>
    db.query.inspection.findFirst({
      where: and(
        byIdInCondo(schema.inspection, inspectionId, condominiumId),
        eq(schema.inspection.inspectionItemId, itemId),
      ),
    })
  );
  if (!row) throw notFound("Inspeção não encontrada");
  return row;
}

function notFound(message: string): AppError {
  return new AppError({ message, statusCode: STATUS_CODE.NotFound, code: "NOT_FOUND" });
}

// ═══ CRUD item ════════════════════════════════════════════════════════════════

export async function createInspectionItem(
  postgres: Postgres,
  args: {
    condominiumId: string;
    actor: ActorSnapshot;
    data: {
      name: string;
      validityMonths: number;
      notifyDaysBefore?: number;
      notes?: string | null;
    };
    isActive: boolean;
  },
): Promise<InspectionItemSelect> {
  const inserted = await postgres.query((db) =>
    db.insert(schema.inspectionItem).values({
      condominiumId: args.condominiumId,
      name: args.data.name,
      validityMonths: args.data.validityMonths,
      notifyDaysBefore: args.data.notifyDaysBefore ?? 30,
      notes: args.data.notes ?? null,
      isActive: args.isActive,
      createdBy: args.actor,
    }).returning()
  );
  return inserted[0];
}

export async function updateInspectionItem(
  postgres: Postgres,
  args: {
    condominiumId: string;
    itemId: string;
    actor: ActorSnapshot;
    patch: {
      name?: string;
      validityMonths?: number;
      notifyDaysBefore?: number;
      notes?: string | null;
      isActive?: boolean;
    };
  },
): Promise<InspectionItemSelect> {
  const patch: InspectionItemUpdate = { updatedBy: args.actor, updatedAt: new Date() };
  if (args.patch.name !== undefined) patch.name = args.patch.name;
  if (args.patch.validityMonths !== undefined) patch.validityMonths = args.patch.validityMonths;
  if (args.patch.notifyDaysBefore !== undefined) {
    patch.notifyDaysBefore = args.patch.notifyDaysBefore;
  }
  if (args.patch.notes !== undefined) patch.notes = args.patch.notes;
  if (args.patch.isActive !== undefined) patch.isActive = args.patch.isActive;

  const rows = await postgres.query((db) =>
    db.update(schema.inspectionItem)
      .set(patch)
      .where(byIdInCondo(schema.inspectionItem, args.itemId, args.condominiumId))
      .returning()
  );
  if (!rows[0]) throw notFound("Item de inspeção não encontrado");
  return rows[0];
}

/** Apaga o item e as suas inspeções; os anexos saem do S3 primeiro (ADR 0021). */
export async function softDeleteInspectionItem(
  postgres: Postgres,
  args: { condominiumId: string; itemId: string; actor: ActorSnapshot },
): Promise<void> {
  await findItemOrFail(postgres, args.condominiumId, args.itemId);
  const inspections = await postgres.query((db) =>
    db.query.inspection.findMany({
      columns: { id: true },
      where: and(
        eq(schema.inspection.condominiumId, args.condominiumId),
        eq(schema.inspection.inspectionItemId, args.itemId),
        isNull(schema.inspection.deletedAt),
      ),
    })
  );
  for (const row of inspections) {
    await softDeleteInspection(postgres, {
      condominiumId: args.condominiumId,
      inspectionId: row.id,
      actor: args.actor,
    });
  }
  await postgres.query((db) =>
    db.update(schema.inspectionItem)
      .set({ deletedAt: new Date(), deletedBy: args.actor, updatedAt: new Date() })
      .where(byIdInCondo(schema.inspectionItem, args.itemId, args.condominiumId))
  );
}

// ═══ CRUD inspeção ════════════════════════════════════════════════════════════

function assertNotFuture(doneDate: string): void {
  const today = new Date().toISOString().slice(0, 10);
  if (doneDate > today) {
    throw new AppError({
      message: "A data da inspeção não pode ser no futuro",
      statusCode: STATUS_CODE.BadRequest,
      code: "VALIDATION_ERROR",
    });
  }
}

export async function createInspection(
  postgres: Postgres,
  args: {
    condominiumId: string;
    item: InspectionItemSelect;
    actor: ActorSnapshot;
    data: {
      doneDate: string;
      validityMonths?: number;
      supplierId?: string | null;
      notes?: string | null;
    };
  },
): Promise<InspectionSelect> {
  assertNotFuture(args.data.doneDate);
  const inserted = await postgres.query((db) =>
    db.insert(schema.inspection).values({
      condominiumId: args.condominiumId,
      inspectionItemId: args.item.id,
      doneDate: args.data.doneDate,
      validityMonths: args.data.validityMonths ?? args.item.validityMonths,
      supplierId: args.data.supplierId ?? null,
      notes: args.data.notes ?? null,
      createdBy: args.actor,
    }).returning()
  );
  return inserted[0];
}

export async function updateInspection(
  postgres: Postgres,
  args: {
    condominiumId: string;
    inspectionId: string;
    actor: ActorSnapshot;
    patch: {
      doneDate?: string;
      validityMonths?: number;
      supplierId?: string | null;
      notes?: string | null;
    };
  },
): Promise<InspectionSelect> {
  const patch: InspectionUpdate = { updatedBy: args.actor, updatedAt: new Date() };
  if (args.patch.doneDate !== undefined) {
    assertNotFuture(args.patch.doneDate);
    patch.doneDate = args.patch.doneDate;
  }
  if (args.patch.validityMonths !== undefined) patch.validityMonths = args.patch.validityMonths;
  if (args.patch.supplierId !== undefined) patch.supplierId = args.patch.supplierId;
  if (args.patch.notes !== undefined) patch.notes = args.patch.notes;

  const rows = await postgres.query((db) =>
    db.update(schema.inspection)
      .set(patch)
      .where(byIdInCondo(schema.inspection, args.inspectionId, args.condominiumId))
      .returning()
  );
  if (!rows[0]) throw notFound("Inspeção não encontrada");
  return rows[0];
}

export async function softDeleteInspection(
  postgres: Postgres,
  args: { condominiumId: string; inspectionId: string; actor: ActorSnapshot },
): Promise<void> {
  // Cascata S3 aos anexos PRIMEIRO, depois soft-delete (ADR 0021).
  await softDeleteAttachmentsForEntity({
    postgres,
    condominiumId: args.condominiumId,
    entityType: "inspection",
    entityId: args.inspectionId,
    actor: args.actor,
  });
  await postgres.query((db) =>
    db.update(schema.inspection)
      .set({ deletedAt: new Date(), deletedBy: args.actor, updatedAt: new Date() })
      .where(byIdInCondo(schema.inspection, args.inspectionId, args.condominiumId))
  );
}

// ═══ Anexos (por inspeção) ════════════════════════════════════════════════════

export async function listAttachmentsFor(
  postgres: Postgres,
  condominiumId: string,
  inspectionId: string,
): Promise<InspectionAttachmentSelect[]> {
  const rows = await postgres.query((db) =>
    db.query.attachment.findMany({
      where: (a, ops) =>
        ops.and(
          ops.eq(a.condominiumId, condominiumId),
          ops.eq(a.entityType, "inspection"),
          ops.eq(a.entityId, inspectionId),
          ops.isNull(a.deletedAt),
        ),
      orderBy: (a, ops) => [ops.desc(a.createdAt)],
    })
  );
  return rows as unknown as InspectionAttachmentSelect[];
}

export async function addAttachment(
  postgres: Postgres,
  args: {
    condominiumId: string;
    inspectionId: string;
    actor: ActorSnapshot;
    filename: string;
    mimeType: string;
    bytes: Uint8Array;
  },
): Promise<InspectionAttachmentSelect> {
  const att = await sharedUpload({
    postgres,
    condominiumId: args.condominiumId,
    entityType: "inspection",
    entityId: args.inspectionId,
    actor: args.actor,
    ...await shrinkImage(args),
  });
  return att as unknown as InspectionAttachmentSelect;
}

/** Nome próprio (não `softDeleteAttachment`) para não sombrear o canónico de
 *  `libs/attachments/mod.ts` - a colisão obrigava a um comentário em cada uso. */
export async function softDeleteInspectionAttachment(
  postgres: Postgres,
  args: {
    condominiumId: string;
    inspectionId: string;
    attachmentId: string;
    actor: ActorSnapshot;
  },
): Promise<boolean> {
  return await sharedSoftDelete({
    postgres,
    condominiumId: args.condominiumId,
    entityType: "inspection",
    entityId: args.inspectionId,
    attachmentId: args.attachmentId,
    actor: args.actor,
  });
}
