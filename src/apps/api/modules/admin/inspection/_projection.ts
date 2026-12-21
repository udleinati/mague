// Projection de itens de inspeção e das suas inspeções (mesmo padrão de charge/_projection.ts).
// O estado do item deriva da inspeção atual: a de data de realização mais recente.

import type {
  InspectionAttachmentSelect,
  InspectionItemSelect,
  InspectionSelect,
} from "$api/libs/postgres/schemas/mod.ts";

// Estado derivado (não persistido): inactive (sobrepõe) > missing (sem inspeção) > expired
// (passou valid_until) > due_soon (janela de aviso) > ok.
export type InspectionItemStatus = "inactive" | "missing" | "ok" | "due_soon" | "expired";

export function computeInspectionItemStatus(
  validUntil: string | null,
  notifyDaysBefore: number,
  isActive: boolean,
  todayIso: string,
): InspectionItemStatus {
  if (!isActive) return "inactive";
  if (!validUntil) return "missing";
  if (validUntil <= todayIso) return "expired";
  const validTo = new Date(`${validUntil}T00:00:00Z`);
  const threshold = new Date(validTo.getTime() - notifyDaysBefore * 86_400_000);
  const thresholdIso = threshold.toISOString().slice(0, 10);
  return todayIso >= thresholdIso ? "due_soon" : "ok";
}

/** Estados que contam para o badge do menu e para o dashboard. */
export function isAlertStatus(status: InspectionItemStatus): boolean {
  return status === "due_soon" || status === "expired" || status === "missing";
}

function daysBetween(fromIso: string, toIso: string): number {
  const ms = new Date(`${toIso}T00:00:00Z`).getTime() - new Date(`${fromIso}T00:00:00Z`).getTime();
  return Math.round(ms / 86_400_000);
}

type InspectionNestedSupplier = { id: string; name: string; nif: string | null };

export type InspectionRowLike = Partial<InspectionSelect> & {
  supplier?: InspectionNestedSupplier | null;
};

/** Mais recente primeiro: data de realização, depois criação (duas no mesmo dia). */
export function sortInspectionsNewestFirst<T extends InspectionRowLike>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const byDate = (b.doneDate ?? "").localeCompare(a.doneDate ?? "");
    if (byDate !== 0) return byDate;
    return (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0);
  });
}

export function formatInspectionForResponse(
  row: InspectionRowLike,
  attachments: InspectionAttachmentSelect[] = [],
) {
  return {
    id: row.id,
    inspectionItemId: row.inspectionItemId,
    doneDate: row.doneDate,
    validityMonths: row.validityMonths,
    validUntil: row.validUntil ?? null,
    supplierId: row.supplierId ?? null,
    supplier: row.supplier ?? null,
    notes: row.notes ?? null,
    attachments: attachments.map(formatInspectionAttachmentForResponse),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function formatInspectionItemForResponse(
  item: Partial<InspectionItemSelect>,
  inspections: InspectionRowLike[],
  attachmentsByInspection: Map<string, InspectionAttachmentSelect[]> = new Map(),
  options: { withHistory?: boolean; todayIso?: string } = {},
) {
  const today = options.todayIso ?? new Date().toISOString().slice(0, 10);
  const sorted = sortInspectionsNewestFirst(inspections);
  const format = (r: InspectionRowLike) =>
    formatInspectionForResponse(r, attachmentsByInspection.get(r.id ?? "") ?? []);
  const current = sorted[0] ? format(sorted[0]) : null;
  const validUntil = current?.validUntil ?? null;
  return {
    id: item.id,
    code: item.code ?? null,
    condominiumId: item.condominiumId,
    name: item.name,
    validityMonths: item.validityMonths,
    notifyDaysBefore: item.notifyDaysBefore,
    notes: item.notes ?? null,
    isActive: item.isActive ?? true,
    status: computeInspectionItemStatus(
      validUntil,
      item.notifyDaysBefore ?? 30,
      item.isActive ?? true,
      today,
    ),
    /** Dias até ao fim da validade da inspeção atual (negativo = vencida). */
    daysLeft: validUntil ? daysBetween(today, validUntil) : null,
    current,
    ...(options.withHistory ? { inspections: sorted.map(format) } : {}),
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

/** O que o condómino vê: sem notas, sem anexos, da empresa só o nome. */
export function formatInspectionItemForPortal(
  item: Partial<InspectionItemSelect>,
  inspections: InspectionRowLike[],
  todayIso?: string,
) {
  const full = formatInspectionItemForResponse(item, inspections, new Map(), { todayIso });
  return {
    id: full.id,
    name: full.name,
    status: full.status,
    daysLeft: full.daysLeft,
    current: full.current
      ? {
        doneDate: full.current.doneDate,
        validUntil: full.current.validUntil,
        supplierName: full.current.supplier?.name ?? null,
      }
      : null,
  };
}

type InspectionAttachmentRowLike = Partial<InspectionAttachmentSelect>;

export function formatInspectionAttachmentForResponse(row: InspectionAttachmentRowLike) {
  return {
    id: row.id,
    // Polimórfica core.attachment: caller garante o filtro por entity_type.
    inspectionId: row.entityId,
    filename: row.filename,
    mimeType: row.mimeType,
    fileSize: row.fileSize,
    createdAt: row.createdAt,
  };
}
