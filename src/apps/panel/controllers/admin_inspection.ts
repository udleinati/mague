// Controller de itens de inspeção e das suas inspeções (admin). Wrapper fino sobre o Client.

import { render } from "$panel/render.ts";
import type { InspectionItem, InspectionItemStatus } from "$shared/client/mod.ts";
import { parseFormBool, parseFormInt, parseFormString } from "$panel/libs/form_parsing.ts";
import { proxyDownload } from "$panel/libs/download_proxy.ts";
import { listAccessibleCondominiums } from "./auth.ts";
import { client } from "$panel/client.ts";
import { extractApiErrorMessage } from "../routes/_form_error.ts";

const STATUS_BADGE: Record<InspectionItemStatus, { label: string; tone: string }> = {
  ok: { label: "Em ordem", tone: "success" },
  due_soon: { label: "A renovar", tone: "warning" },
  expired: { label: "Vencida", tone: "error" },
  missing: { label: "Sem inspeção", tone: "error" },
  inactive: { label: "Desativado", tone: "muted" },
};

// Mais urgente primeiro na listagem.
const STATUS_RANK: Record<InspectionItemStatus, number> = {
  expired: 0,
  missing: 1,
  due_soon: 2,
  ok: 3,
  inactive: 4,
};

/** Atalhos do campo de validade, em meses. */
const VALIDITY_PRESETS = [6, 12, 24, 36, 60];

export function validityLabel(months: number): string {
  if (months % 12 === 0) return months === 12 ? "1 ano" : `${months / 12} anos`;
  return months === 1 ? "1 mês" : `${months} meses`;
}

/** "faltam 12 dias", "vence hoje", "venceu há 3 dias"; null sem inspeção. */
export function daysLeftLabel(daysLeft: number | null): string | null {
  if (daysLeft === null) return null;
  if (daysLeft > 1) return `faltam ${daysLeft} dias`;
  if (daysLeft === 1) return "falta 1 dia";
  if (daysLeft === 0) return "vence hoje";
  return daysLeft === -1 ? "venceu há 1 dia" : `venceu há ${-daysLeft} dias`;
}

function summarize(items: InspectionItem[]) {
  const summary: Record<InspectionItemStatus, number> = {
    ok: 0,
    due_soon: 0,
    expired: 0,
    missing: 0,
    inactive: 0,
  };
  for (const it of items) summary[it.status]++;
  return summary;
}

export function sortByUrgency(items: InspectionItem[]): InspectionItem[] {
  return [...items].sort((a, b) =>
    STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
    (a.current?.validUntil ?? "").localeCompare(b.current?.validUntil ?? "") ||
    a.name.localeCompare(b.name, "pt")
  );
}

export const viewHelpers = {
  statusBadge: STATUS_BADGE,
  validityLabel,
  daysLeftLabel,
  validityPresets: VALIDITY_PRESETS,
};

export async function listPage(): Promise<string> {
  const [{ data: items }, availableCondominiums] = await Promise.all([
    client.admin.listInspectionItems(),
    listAccessibleCondominiums(),
  ]);
  return await render("pages/inspection/list.vto", {
    title: "Inspeções",
    section: "inspection",
    availableCondominiums,
    items: sortByUrgency(items),
    summary: summarize(items),
    ...viewHelpers,
  });
}

export async function showPage(itemId: string): Promise<string> {
  const [{ data: item }, availableCondominiums, { data: suppliers }] = await Promise.all([
    client.admin.getInspectionItem(itemId),
    listAccessibleCondominiums(),
    client.admin.listSuppliers().catch(() => ({ data: [] })),
  ]);
  return await render("pages/inspection/show.vto", {
    title: `Inspeções: ${item.name}`,
    section: "inspection",
    availableCondominiums,
    item,
    suppliers,
    today: new Date().toISOString().slice(0, 10),
    ...viewHelpers,
  });
}

// ─── Item ────────────────────────────────────────────────────────────────

export function itemBody(form: Record<string, string | File>) {
  const name = parseFormString(form, "name");
  const validityMonths = parseFormInt(form, "validityMonths");
  if (!name) throw new Error("O nome é obrigatório.");
  if (validityMonths < 1) throw new Error("A periodicidade é obrigatória.");
  return {
    name,
    validityMonths,
    notifyDaysBefore: parseFormInt(form, "notifyDaysBefore", { default: 30 }),
    notes: parseFormString(form, "notes", { emptyAsNull: true }),
    // Checkbox do modal: marcado por omissão ao criar, reflete o estado ao editar.
    isActive: parseFormBool(form, "isActive"),
  };
}

export async function createItem(form: Record<string, string | File>): Promise<{ id: string }> {
  const { data } = await client.admin.createInspectionItem(itemBody(form));
  return { id: data.id };
}

export async function updateItem(itemId: string, form: Record<string, string | File>) {
  await client.admin.updateInspectionItem(itemId, itemBody(form));
}

export async function deleteItem(itemId: string): Promise<void> {
  await client.admin.deleteInspectionItem(itemId);
}

export async function activateItem(itemId: string): Promise<void> {
  await client.admin.activateInspectionItem(itemId);
}

export async function deactivateItem(itemId: string): Promise<void> {
  await client.admin.deactivateInspectionItem(itemId);
}

// ─── Inspeção ────────────────────────────────────────────────────────────

function inspectionBody(form: Record<string, string | File>) {
  const doneDate = parseFormString(form, "doneDate");
  if (!doneDate) throw new Error("A data da inspeção é obrigatória.");
  const validityMonths = parseFormInt(form, "validityMonths");
  return {
    doneDate,
    // Vazio: a API usa a periodicidade do item.
    ...(validityMonths > 0 ? { validityMonths } : {}),
    supplierId: parseFormString(form, "supplierId", { emptyAsNull: true }),
    notes: parseFormString(form, "notes", { emptyAsNull: true }),
  };
}

async function uploadAll(itemId: string, inspectionId: string, files: File[]): Promise<void> {
  for (const file of files) {
    try {
      await client.admin.addInspectionAttachment(
        itemId,
        inspectionId,
        new Uint8Array(await file.arrayBuffer()),
        file.name || "anexo",
        file.type || undefined,
      );
    } catch (err) {
      const msg = extractApiErrorMessage(err, "erro desconhecido");
      throw new Error(`A inspeção ficou guardada, mas o anexo ${file.name} falhou: ${msg}`);
    }
  }
}

/** Cria (sem `inspectionId`) ou altera uma inspeção e carrega os ficheiros escolhidos. */
export async function saveInspection(
  itemId: string,
  inspectionId: string | null,
  form: Record<string, string | File>,
  files: File[],
): Promise<string> {
  const body = inspectionBody(form);
  const { data } = inspectionId
    ? await client.admin.updateInspection(itemId, inspectionId, body)
    : await client.admin.createInspection(itemId, body);
  await uploadAll(itemId, data.id, files);
  return inspectionId ? "Inspeção alterada." : "Inspeção registada.";
}

export async function deleteInspection(itemId: string, inspectionId: string): Promise<void> {
  await client.admin.deleteInspection(itemId, inspectionId);
}

export async function deleteAttachment(
  itemId: string,
  inspectionId: string,
  attachmentId: string,
): Promise<void> {
  await client.admin.deleteInspectionAttachment(itemId, inspectionId, attachmentId);
}

export async function downloadAttachment(
  itemId: string,
  inspectionId: string,
  attachmentId: string,
): Promise<Response> {
  const upstream = await client.admin.downloadStream(
    `/inspection-items/${itemId}/inspections/${inspectionId}/attachments/${attachmentId}`,
  );
  return proxyDownload(upstream, { errorPrefix: "Erro a obter anexo" });
}
