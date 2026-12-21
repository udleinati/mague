import { assertEquals } from "@std/assert";
import {
  computeInspectionItemStatus,
  formatInspectionAttachmentForResponse,
  formatInspectionForResponse,
  formatInspectionItemForPortal,
  formatInspectionItemForResponse,
  isAlertStatus,
} from "./_projection.ts";

const TODAY = "2026-05-03";
const item = {
  id: "it1",
  condominiumId: "c1",
  name: "Extintores",
  validityMonths: 12,
  notifyDaysBefore: 30,
  notes: "Revisão em dezembro",
  isActive: true,
};

Deno.test("computeInspectionItemStatus: inativo sobrepõe tudo, até a falta de inspeção", () => {
  assertEquals(computeInspectionItemStatus("2020-01-01", 30, false, TODAY), "inactive");
  assertEquals(computeInspectionItemStatus(null, 30, false, TODAY), "inactive");
});

Deno.test("computeInspectionItemStatus: item ativo sem inspeção está em falta", () => {
  assertEquals(computeInspectionItemStatus(null, 30, true, TODAY), "missing");
});

Deno.test("computeInspectionItemStatus: o dia da validade já conta como vencida", () => {
  assertEquals(computeInspectionItemStatus("2026-04-30", 30, true, TODAY), "expired");
  assertEquals(computeInspectionItemStatus(TODAY, 30, true, TODAY), "expired");
});

Deno.test("computeInspectionItemStatus: janela de aviso decide entre a renovar e em ordem", () => {
  // validUntil - 30 dias = 2026-05-02: hoje já está dentro.
  assertEquals(computeInspectionItemStatus("2026-06-01", 30, true, "2026-05-15"), "due_soon");
  // threshold = 2026-07-02: hoje ainda fora.
  assertEquals(computeInspectionItemStatus("2026-08-01", 30, true, "2026-05-01"), "ok");
  // Cruza fronteira de mês: threshold = 2026-02-13.
  assertEquals(computeInspectionItemStatus("2026-03-15", 30, true, "2026-02-13"), "due_soon");
  assertEquals(computeInspectionItemStatus("2026-03-15", 30, true, "2026-02-12"), "ok");
});

Deno.test("isAlertStatus: o badge conta o que precisa de ação, incluindo sem inspeção", () => {
  assertEquals(isAlertStatus("due_soon"), true);
  assertEquals(isAlertStatus("expired"), true);
  assertEquals(isAlertStatus("missing"), true);
  assertEquals(isAlertStatus("ok"), false);
  assertEquals(isAlertStatus("inactive"), false);
});

Deno.test("formatInspectionItemForResponse: a atual é a de data mais recente, não a última criada", () => {
  // Registar uma inspeção antiga (histórico) depois da atual não a pode substituir.
  const out = formatInspectionItemForResponse(
    item,
    [
      {
        id: "new",
        doneDate: "2025-12-23",
        validUntil: "2026-12-23",
        createdAt: new Date("2026-01-01T00:00:00Z"),
      },
      {
        id: "old",
        doneDate: "2024-12-20",
        validUntil: "2025-12-20",
        createdAt: new Date("2026-02-01T00:00:00Z"),
      },
    ],
    new Map(),
    { withHistory: true, todayIso: TODAY },
  );
  assertEquals(out.current?.id, "new");
  assertEquals(out.inspections?.map((i) => i.id), ["new", "old"]);
  assertEquals(out.status, "ok");
  assertEquals(out.daysLeft, 234);
});

Deno.test("formatInspectionItemForResponse: duas no mesmo dia, ganha a criada por último", () => {
  const out = formatInspectionItemForResponse(
    item,
    [
      { id: "first", doneDate: "2026-01-10", createdAt: new Date("2026-01-10T09:00:00Z") },
      { id: "fix", doneDate: "2026-01-10", createdAt: new Date("2026-01-10T15:00:00Z") },
    ],
    new Map(),
    { todayIso: TODAY },
  );
  assertEquals(out.current?.id, "fix");
});

Deno.test("formatInspectionItemForResponse: sem inspeções fica em falta e sem dias", () => {
  const out = formatInspectionItemForResponse(item, [], new Map(), { todayIso: TODAY });
  assertEquals(out.status, "missing");
  assertEquals(out.current, null);
  assertEquals(out.daysLeft, null);
  // Na listagem o histórico não vem.
  assertEquals("inspections" in out, false);
});

Deno.test("formatInspectionItemForResponse: vencida tem dias negativos", () => {
  const out = formatInspectionItemForResponse(
    item,
    [
      { id: "i1", doneDate: "2025-04-01", validUntil: "2026-04-01" },
    ],
    new Map(),
    { todayIso: TODAY },
  );
  assertEquals(out.status, "expired");
  assertEquals(out.daysLeft, -32);
});

Deno.test("formatInspectionItemForPortal: o condómino não vê notas, anexos nem NIF", () => {
  const out = formatInspectionItemForPortal(item, [
    {
      id: "i1",
      doneDate: "2025-12-23",
      validUntil: "2026-12-23",
      notes: "Faltam 58 placas",
      supplier: { id: "s1", name: "Extinrisco", nif: "500000000" },
    },
  ], TODAY);
  assertEquals(out, {
    id: "it1",
    name: "Extintores",
    status: "ok",
    daysLeft: 234,
    current: { doneDate: "2025-12-23", validUntil: "2026-12-23", supplierName: "Extinrisco" },
  });
});

Deno.test("formatInspectionForResponse: sem fornecedor → supplierId/supplier a null", () => {
  const out = formatInspectionForResponse({ id: "i2", doneDate: "2026-01-01" });
  assertEquals(out.supplierId, null);
  assertEquals(out.supplier, null);
});

Deno.test("formatInspectionAttachmentForResponse: inclui createdAt (data de upload)", () => {
  // O template `attachments_list.vto` (layout list) mostra `a.createdAt`.
  const created = new Date("2026-06-16T10:00:00Z");
  const out = formatInspectionAttachmentForResponse({
    id: "att1",
    entityId: "insp1",
    filename: "certificado.pdf",
    mimeType: "application/pdf",
    fileSize: 1234,
    createdAt: created,
  });
  assertEquals(out.inspectionId, "insp1"); // entityId → inspectionId
  assertEquals(out.createdAt, created);
});
