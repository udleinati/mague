import { type AsyncResult } from "../http.ts";
import { ManagerResource } from "../admin.ts";
import type { Inspection, InspectionItem, InspectionItemStatus } from "../types.ts";

interface InspectionBody {
  doneDate?: string;
  validityMonths?: number;
  supplierId?: string | null;
  notes?: string | null;
}

declare module "../admin.ts" {
  interface ManagerResource {
    listInspectionItems(
      params?: { status?: InspectionItemStatus },
      requestInit?: RequestInit,
    ): AsyncResult<InspectionItem[]>;
    getInspectionItem(itemId: string, requestInit?: RequestInit): AsyncResult<InspectionItem>;
    createInspectionItem(
      body: {
        name: string;
        validityMonths: number;
        notifyDaysBefore?: number;
        notes?: string | null;
        isActive?: boolean;
      },
      requestInit?: RequestInit,
    ): AsyncResult<InspectionItem>;
    updateInspectionItem(
      itemId: string,
      body: Record<string, unknown>,
      requestInit?: RequestInit,
    ): AsyncResult<InspectionItem>;
    deleteInspectionItem(itemId: string, requestInit?: RequestInit): AsyncResult<void>;
    activateInspectionItem(itemId: string, requestInit?: RequestInit): AsyncResult<InspectionItem>;
    deactivateInspectionItem(
      itemId: string,
      requestInit?: RequestInit,
    ): AsyncResult<InspectionItem>;
    countInspectionAlerts(requestInit?: RequestInit): AsyncResult<{ count: number }>;
    createInspection(
      itemId: string,
      body: InspectionBody & { doneDate: string },
      requestInit?: RequestInit,
    ): AsyncResult<Inspection>;
    updateInspection(
      itemId: string,
      inspectionId: string,
      body: InspectionBody,
      requestInit?: RequestInit,
    ): AsyncResult<Inspection>;
    deleteInspection(
      itemId: string,
      inspectionId: string,
      requestInit?: RequestInit,
    ): AsyncResult<void>;
    addInspectionAttachment(
      itemId: string,
      inspectionId: string,
      bytes: Uint8Array | Blob,
      fileName: string,
      mimeType?: string,
      requestInit?: RequestInit,
    ): AsyncResult<Inspection>;
    deleteInspectionAttachment(
      itemId: string,
      inspectionId: string,
      attachmentId: string,
      requestInit?: RequestInit,
    ): AsyncResult<void>;
  }
}

// ─── Itens de inspeção e inspeções ───────────────────────────────────────

export function registerInspectionMethods(): void {
  const items = "/inspection-items";
  const inspections = (itemId: string) => `${items}/${itemId}/inspections`;

  /** Na listagem, `current` vem sem anexos e não há histórico. */
  ManagerResource.prototype.listInspectionItems = function (params = {}, requestInit) {
    const qs = new URLSearchParams(params as Record<string, string>).toString();
    return this.request<InspectionItem[]>("GET", `${items}${qs ? `?${qs}` : ""}`, requestInit);
  };

  ManagerResource.prototype.getInspectionItem = function (itemId, requestInit) {
    return this.request<InspectionItem>("GET", `${items}/${itemId}`, requestInit);
  };

  ManagerResource.prototype.createInspectionItem = function (body, requestInit) {
    return this.request<InspectionItem>("POST", items, requestInit, body);
  };

  ManagerResource.prototype.updateInspectionItem = function (itemId, body, requestInit) {
    return this.request<InspectionItem>("PATCH", `${items}/${itemId}`, requestInit, body);
  };

  ManagerResource.prototype.deleteInspectionItem = function (itemId, requestInit) {
    return this.request<void>("DELETE", `${items}/${itemId}`, requestInit);
  };

  ManagerResource.prototype.activateInspectionItem = function (itemId, requestInit) {
    return this.request<InspectionItem>("POST", `${items}/${itemId}/activate`, requestInit, {});
  };

  /** Desativa: deixa de contar para o badge e sai do portal. */
  ManagerResource.prototype.deactivateInspectionItem = function (itemId, requestInit) {
    return this.request<InspectionItem>("POST", `${items}/${itemId}/deactivate`, requestInit, {});
  };

  /** Itens ativos a renovar, vencidos ou sem inspeção - badge do menu. */
  ManagerResource.prototype.countInspectionAlerts = function (requestInit) {
    return this.request<{ count: number }>("GET", `${items}/alerts/count`, requestInit);
  };

  ManagerResource.prototype.createInspection = function (itemId, body, requestInit) {
    return this.request<Inspection>("POST", inspections(itemId), requestInit, body);
  };

  ManagerResource.prototype.updateInspection = function (
    itemId,
    inspectionId,
    body,
    requestInit,
  ) {
    return this.request<Inspection>(
      "PATCH",
      `${inspections(itemId)}/${inspectionId}`,
      requestInit,
      body,
    );
  };

  ManagerResource.prototype.deleteInspection = function (itemId, inspectionId, requestInit) {
    return this.request<void>("DELETE", `${inspections(itemId)}/${inspectionId}`, requestInit);
  };

  ManagerResource.prototype.addInspectionAttachment = function (
    itemId,
    inspectionId,
    bytes,
    fileName,
    mimeType,
    requestInit,
  ) {
    return this.upload<Inspection>(
      `${inspections(itemId)}/${inspectionId}/attachments`,
      bytes,
      fileName,
      mimeType,
      requestInit,
    );
  };

  ManagerResource.prototype.deleteInspectionAttachment = function (
    itemId,
    inspectionId,
    attachmentId,
    requestInit,
  ) {
    return this.request<void>(
      "DELETE",
      `${inspections(itemId)}/${inspectionId}/attachments/${attachmentId}`,
      requestInit,
    );
  };
}
