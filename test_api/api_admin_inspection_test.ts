import { assertEquals, assertRejects } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { ApiError, Client } from "$shared/client/mod.ts";
import { loginAsSuper } from "./_helpers/auth.ts";
import { deleteTestUser, seedTestUser, sqlExec } from "./_helpers/db.ts";
import { type ScenarioFixture, seedScenario } from "./_helpers/fixtures.ts";

const BASE_URL = "http://localhost:3000";
const client = new Client({ baseUrl: BASE_URL });
const MASTER = await loginAsSuper();

// PDF mínimo válido para upload (header + EOF). Suficiente para o handler
// aceitar (mime_type='application/pdf', size > 0).
const MIN_PDF_BYTES = new Uint8Array([
  0x25,
  0x50,
  0x44,
  0x46,
  0x2D,
  0x31,
  0x2E,
  0x34,
  0x0A,
  0x25,
  0xE2,
  0xE3,
  0xCF,
  0xD3,
  0x0A,
  0x25,
  0x25,
  0x45,
  0x4F,
  0x46,
  0x0A,
]);
// PNG 1x1 transparente para testar upload de imagem (mime_type qualquer).
const MIN_PNG_BYTES = new Uint8Array([
  0x89,
  0x50,
  0x4E,
  0x47,
  0x0D,
  0x0A,
  0x1A,
  0x0A,
  0x00,
  0x00,
  0x00,
  0x0D,
  0x49,
  0x48,
  0x44,
  0x52,
  0x00,
  0x00,
  0x00,
  0x01,
  0x00,
  0x00,
  0x00,
  0x01,
  0x08,
  0x06,
  0x00,
  0x00,
  0x00,
  0x1F,
  0x15,
  0xC4,
  0x89,
  0x00,
  0x00,
  0x00,
  0x0D,
  0x49,
  0x44,
  0x41,
  0x54,
  0x78,
  0x9C,
  0x62,
  0x00,
  0x01,
  0x00,
  0x00,
  0x05,
  0x00,
  0x01,
  0x0D,
  0x0A,
  0x2D,
  0xB4,
  0x00,
  0x00,
  0x00,
  0x00,
  0x49,
  0x45,
  0x4E,
  0x44,
  0xAE,
  0x42,
  0x60,
  0x82,
]);
const NON_EXISTENT_ID = "doesNotExst";

// Datas relativas a hoje: os estados dependem do dia em que a suite corre.
function isoDaysFromToday(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}
// Como o PostgreSQL: 31/01 + 1 mês = 28/02 (ou 29/02).
function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0))
    .getUTCDate();
  first.setUTCDate(Math.min(d, lastDay));
  return first.toISOString().slice(0, 10);
}
const isoMonthsAgo = (months: number) => addMonths(isoDaysFromToday(0), -months);

describe("admin inspection items", () => {
  let fx: ScenarioFixture;
  let itemId = "";
  let otherItemId = "";
  let currentId = "";
  let olderId = "";
  let supplierId = "";
  let attachmentPdfId = "";

  it("setup - create condominium", async () => {
    fx = await seedScenario(client, MASTER)
      .withCondo("Inspection Test Condo")
      .build();
  });

  const hdr = () => fx.hdr();
  const attUrl = (inspectionId: string, attachmentId: string) =>
    `${BASE_URL}/v1/admin/condominiums/${fx.condominium.id}/inspection-items/${itemId}` +
    `/inspections/${inspectionId}/attachments/${attachmentId}`;

  it("list - empty returns []", async () => {
    const { data, status } = await client.admin.listInspectionItems({}, { headers: hdr() });
    assertEquals(status, 200);
    assertEquals(data, []);
  });

  // ═══ Validações do item ═══════════════════════════════════════════════════════

  for (
    const [label, body] of [
      ["sem nome", { name: "", validityMonths: 12 }],
      ["periodicidade 0", { name: "X", validityMonths: 0 }],
      ["periodicidade acima de 10 anos", { name: "X", validityMonths: 121 }],
      ["aviso acima de 365 dias", { name: "X", validityMonths: 12, notifyDaysBefore: 400 }],
      ["notas acima de 2000", { name: "X", validityMonths: 12, notes: "n".repeat(2001) }],
      ["body vazio", {}],
    ] as const
  ) {
    it(`create item - ${label} returns 400`, async () => {
      const e = await assertRejects(
        () =>
          client.admin.createInspectionItem(
            body as Parameters<typeof client.admin.createInspectionItem>[0],
            { headers: hdr() },
          ),
        ApiError,
      );
      assertEquals(e.statusCode, 400);
    });
  }

  // ═══ Item sem inspeção ════════════════════════════════════════════════════════

  it("create item - nasce ativo e sem inspeção (missing)", async () => {
    const { data, status } = await client.admin.createInspectionItem(
      { name: "Extintores", validityMonths: 12, notes: "Bloco 2" },
      { headers: hdr() },
    );
    assertEquals(status, 201);
    assertEquals(data.isActive, true);
    assertEquals(data.notifyDaysBefore, 30);
    assertEquals(data.status, "missing");
    assertEquals(data.current, null);
    assertEquals(data.daysLeft, null);
    assertEquals(data.inspections, []);
    // O código é do item (ADR 0044): é por ele que a administração o reconhece.
    assertEquals(/^I[0-9A-Z]{3,}$/.test(data.code ?? ""), true);
    itemId = data.id;
  });

  it("alerts/count - item ativo sem inspeção conta uma vez, por mais que se leia", async () => {
    for (let i = 0; i < 3; i++) {
      const { data } = await client.admin.countInspectionAlerts({ headers: hdr() });
      assertEquals(data.count, 1);
    }
  });

  it("create item - isActive: false nasce inativo e não conta para alertas", async () => {
    const { data, status } = await client.admin.createInspectionItem(
      { name: "Pára-raios", validityMonths: 48, isActive: false },
      { headers: hdr() },
    );
    assertEquals(status, 201);
    assertEquals([data.isActive, data.status], [false, "inactive"]);
    const { data: count } = await client.admin.countInspectionAlerts({ headers: hdr() });
    assertEquals(count.count, 1);
    await client.admin.deleteInspectionItem(data.id, { headers: hdr() });
  });

  // ═══ Registar inspeções ═══════════════════════════════════════════════════════

  it("setup - cria a empresa que faz a inspeção", async () => {
    const { data, status } = await client.admin.createSupplier(
      { name: "Extintores Teste, Lda", nif: "500000000" },
      { headers: hdr() },
    );
    assertEquals(status, 201);
    supplierId = data.id;
  });

  it("create inspection - data no futuro returns 400", async () => {
    const e = await assertRejects(
      () =>
        client.admin.createInspection(itemId, { doneDate: isoDaysFromToday(2) }, {
          headers: hdr(),
        }),
      ApiError,
    );
    assertEquals(e.statusCode, 400);
  });

  it("create inspection - formato de data inválido returns 400", async () => {
    const e = await assertRejects(
      () => client.admin.createInspection(itemId, { doneDate: "ontem" }, { headers: hdr() }),
      ApiError,
    );
    assertEquals(e.statusCode, 400);
  });

  it("create inspection - validade 0 meses returns 400", async () => {
    const e = await assertRejects(
      () =>
        client.admin.createInspection(itemId, { doneDate: isoMonthsAgo(1), validityMonths: 0 }, {
          headers: hdr(),
        }),
      ApiError,
    );
    assertEquals(e.statusCode, 400);
  });

  it("create inspection - item inexistente returns 404", async () => {
    const e = await assertRejects(
      () =>
        client.admin.createInspection(NON_EXISTENT_ID, { doneDate: isoMonthsAgo(1) }, {
          headers: hdr(),
        }),
      ApiError,
    );
    assertEquals(e.statusCode, 404);
  });

  const getItem = async () =>
    (await client.admin.getInspectionItem(itemId, { headers: hdr() })).data;

  it("create inspection - herda a periodicidade do item e passa a atual", async () => {
    const doneDate = isoMonthsAgo(1);
    const { data, status } = await client.admin.createInspection(
      itemId,
      { doneDate, supplierId, notes: "46 extintores" },
      { headers: hdr() },
    );
    assertEquals(status, 201);
    assertEquals(data.doneDate, doneDate);
    assertEquals(data.validityMonths, 12);
    assertEquals(data.validUntil, addMonths(doneDate, 12));
    assertEquals(data.supplier?.name, "Extintores Teste, Lda");
    assertEquals("code" in data, false);
    currentId = data.id;

    const item = await getItem();
    assertEquals(item.status, "ok");
    assertEquals(item.current?.id, currentId);
  });

  it("alerts/count - com inspeção em dia já não conta", async () => {
    const { data } = await client.admin.countInspectionAlerts({ headers: hdr() });
    assertEquals(data.count, 0);
  });

  it("create inspection - uma antiga entra no histórico sem tirar o lugar à atual", async () => {
    const { data } = await client.admin.createInspection(
      itemId,
      { doneDate: isoMonthsAgo(13), supplierId },
      { headers: hdr() },
    );
    olderId = data.id;
    const item = await getItem();
    assertEquals(item.current?.id, currentId);
    assertEquals(item.inspections?.map((i) => i.id), [currentId, olderId]);
  });

  it("update inspection - validade curta faz o item vencer", async () => {
    await client.admin.updateInspection(itemId, currentId, { validityMonths: 1 }, {
      headers: hdr(),
    });
    assertEquals((await getItem()).status, "expired");
    const { data: count } = await client.admin.countInspectionAlerts({ headers: hdr() });
    assertEquals(count.count, 1);

    const { data: back } = await client.admin.updateInspection(
      itemId,
      currentId,
      { validityMonths: 12 },
      { headers: hdr() },
    );
    assertEquals(back.validityMonths, 12);
    assertEquals((await getItem()).status, "ok");
  });

  it("update inspection - data no futuro returns 400", async () => {
    const e = await assertRejects(
      () =>
        client.admin.updateInspection(itemId, currentId, { doneDate: isoDaysFromToday(2) }, {
          headers: hdr(),
        }),
      ApiError,
    );
    assertEquals(e.statusCode, 400);
  });

  it("update inspection - supplierId: null limpa a empresa", async () => {
    const { data } = await client.admin.updateInspection(
      itemId,
      currentId,
      { supplierId: null },
      { headers: hdr() },
    );
    assertEquals(data.supplierId, null);
    assertEquals(data.supplier, null);
  });

  it("update item - mudar a periodicidade não mexe nas inspeções já feitas", async () => {
    const { data } = await client.admin.updateInspectionItem(
      itemId,
      { name: "Extintores (Bloco 2)", validityMonths: 24 },
      { headers: hdr() },
    );
    assertEquals(data.name, "Extintores (Bloco 2)");
    assertEquals(data.validityMonths, 24);
    assertEquals(data.current?.validityMonths, 12);
  });

  it("update item - isActive desativa e reativa sem mexer no histórico nem no estado", async () => {
    const before = (await client.admin.getInspectionItem(itemId, { headers: hdr() })).data;
    assertEquals(before.status, "ok");

    const off = await client.admin.updateInspectionItem(itemId, { isActive: false }, {
      headers: hdr(),
    });
    assertEquals([off.data.isActive, off.data.status], [false, "inactive"]);

    const on = await client.admin.updateInspectionItem(itemId, { isActive: true }, {
      headers: hdr(),
    });
    assertEquals([on.data.isActive, on.data.status], [true, "ok"]);
    assertEquals(on.data.current?.id, before.current?.id);
    assertEquals(on.data.inspections, before.inspections);
  });

  // ═══ Ativar / desativar + filtros ═════════════════════════════════════════════

  it("setup - segundo item, sem inspeção", async () => {
    const { data } = await client.admin.createInspectionItem(
      { name: "Elevador", validityMonths: 24 },
      { headers: hdr() },
    );
    otherItemId = data.id;
  });

  it("list - filtros por estado", async () => {
    const ok = await client.admin.listInspectionItems({ status: "ok" }, { headers: hdr() });
    assertEquals(ok.data.map((i) => i.id), [itemId]);
    const missing = await client.admin.listInspectionItems({ status: "missing" }, {
      headers: hdr(),
    });
    assertEquals(missing.data.map((i) => i.id), [otherItemId]);
  });

  it("deactivate - item sem inspeção deixa de contar", async () => {
    const { data } = await client.admin.deactivateInspectionItem(otherItemId, { headers: hdr() });
    assertEquals(data.isActive, false);
    assertEquals(data.status, "inactive");
    const { data: count } = await client.admin.countInspectionAlerts({ headers: hdr() });
    assertEquals(count.count, 0);
  });

  it("activate - volta ao estado real", async () => {
    const { data } = await client.admin.activateInspectionItem(otherItemId, { headers: hdr() });
    assertEquals(data.status, "missing");
  });

  // ═══ 404 ══════════════════════════════════════════════════════════════════════

  it("update item inexistente returns 404", async () => {
    const e = await assertRejects(
      () => client.admin.updateInspectionItem(NON_EXISTENT_ID, { name: "x" }, { headers: hdr() }),
      ApiError,
    );
    assertEquals(e.statusCode, 404);
  });

  it("activate item inexistente returns 404", async () => {
    const e = await assertRejects(
      () => client.admin.activateInspectionItem(NON_EXISTENT_ID, { headers: hdr() }),
      ApiError,
    );
    assertEquals(e.statusCode, 404);
  });

  it("delete item inexistente returns 404", async () => {
    const e = await assertRejects(
      () => client.admin.deleteInspectionItem(NON_EXISTENT_ID, { headers: hdr() }),
      ApiError,
    );
    assertEquals(e.statusCode, 404);
  });

  it("update inspection pelo item errado returns 404", async () => {
    // A inspeção é do primeiro item: o caminho do segundo não lhe chega.
    const e = await assertRejects(
      () =>
        client.admin.updateInspection(otherItemId, currentId, { notes: "x" }, { headers: hdr() }),
      ApiError,
    );
    assertEquals(e.statusCode, 404);
  });

  // ═══ Anexos ═══════════════════════════════════════════════════════════════════

  it("attachment - upload em inspeção inexistente returns 404", async () => {
    const e = await assertRejects(
      () =>
        client.admin.addInspectionAttachment(
          itemId,
          NON_EXISTENT_ID,
          MIN_PDF_BYTES,
          "x.pdf",
          "application/pdf",
          { headers: hdr() },
        ),
      ApiError,
    );
    assertEquals(e.statusCode, 404);
  });

  it("attachment - upload PDF e PNG ficam na inspeção", async () => {
    const { status } = await client.admin.addInspectionAttachment(
      itemId,
      currentId,
      MIN_PDF_BYTES,
      "relatorio-2026.pdf",
      "application/pdf",
      { headers: hdr() },
    );
    assertEquals(status, 201);
    await client.admin.addInspectionAttachment(
      itemId,
      currentId,
      MIN_PNG_BYTES,
      "foto-extintor.png",
      "image/png",
      { headers: hdr() },
    );
    const { data } = await client.admin.getInspectionItem(itemId, { headers: hdr() });
    const atts = data.current!.attachments;
    assertEquals(atts.length, 2);
    const pdf = atts.find((a) => a.filename === "relatorio-2026.pdf")!;
    assertEquals(pdf.mimeType, "application/pdf");
    assertEquals(pdf.fileSize, MIN_PDF_BYTES.byteLength);
    assertEquals(typeof pdf.createdAt, "string");
    // A inspeção antiga continua sem anexos.
    assertEquals(data.inspections?.find((i) => i.id === olderId)?.attachments, []);
    attachmentPdfId = pdf.id;
  });

  it("attachment - upload empty file rejected (400)", async () => {
    const e = await assertRejects(
      () =>
        client.admin.addInspectionAttachment(
          itemId,
          currentId,
          new Uint8Array(0),
          "vazio.txt",
          "text/plain",
          { headers: hdr() },
        ),
      ApiError,
    );
    assertEquals(e.statusCode, 400);
  });

  it("attachment - file too large rejected (413)", async () => {
    // Acima do limite UPLOAD_MAX_MB (default 20MB, ver `config/env.ts`).
    const huge = new Uint8Array(21 * 1024 * 1024).fill(0x41);
    huge.set(MIN_PDF_BYTES.subarray(0, 8), 0); // %PDF-1.4 prefix
    const e = await assertRejects(
      () =>
        client.admin.addInspectionAttachment(
          itemId,
          currentId,
          huge,
          "muito-grande.pdf",
          "application/pdf",
          { headers: hdr() },
        ),
      ApiError,
    );
    assertEquals(e.statusCode, 413);
  });

  it("attachment - download PDF returns content + correct mime", async () => {
    const r = await fetch(attUrl(currentId, attachmentPdfId), { headers: MASTER as HeadersInit });
    assertEquals(r.status, 200);
    assertEquals(r.headers.get("content-type"), "application/pdf");
    const buf = new Uint8Array(await r.arrayBuffer());
    assertEquals(buf.byteLength, MIN_PDF_BYTES.byteLength);
  });

  it("attachment - download pela inspeção errada returns 404", async () => {
    const r = await fetch(attUrl(olderId, attachmentPdfId), { headers: MASTER as HeadersInit });
    assertEquals(r.status, 404);
    await r.body?.cancel();
  });

  it("attachment - delete one keeps the other", async () => {
    const { status } = await client.admin.deleteInspectionAttachment(
      itemId,
      currentId,
      attachmentPdfId,
      { headers: hdr() },
    );
    assertEquals(status, 204);
    const { data } = await client.admin.getInspectionItem(itemId, { headers: hdr() });
    assertEquals(data.current?.attachments.map((a) => a.mimeType), ["image/png"]);
  });

  it("attachment - download deleted returns 404", async () => {
    const r = await fetch(attUrl(currentId, attachmentPdfId), { headers: MASTER as HeadersInit });
    assertEquals(r.status, 404);
    await r.body?.cancel();
  });

  it("attachment - delete inexistente returns 404", async () => {
    const e = await assertRejects(
      () =>
        client.admin.deleteInspectionAttachment(itemId, currentId, "att_does_not_exist", {
          headers: hdr(),
        }),
      ApiError,
    );
    assertEquals(e.statusCode, 404);
  });

  // ═══ Apagar ═══════════════════════════════════════════════════════════════════

  it("delete inspection - a anterior volta a ser a atual", async () => {
    const { status } = await client.admin.deleteInspection(itemId, currentId, { headers: hdr() });
    assertEquals(status, 204);
    const { data } = await client.admin.getInspectionItem(itemId, { headers: hdr() });
    assertEquals(data.current?.id, olderId);
    assertEquals(data.inspections?.length, 1);
    // A antiga venceu há um mês.
    assertEquals(data.status, "expired");
  });

  it("delete item - apaga também as inspeções e os anexos", async () => {
    await client.admin.addInspectionAttachment(
      itemId,
      olderId,
      MIN_PDF_BYTES,
      "antigo.pdf",
      "application/pdf",
      { headers: hdr() },
    );
    const { data: before } = await client.admin.getInspectionItem(itemId, { headers: hdr() });
    const attId = before.current!.attachments[0].id;

    const { status } = await client.admin.deleteInspectionItem(itemId, { headers: hdr() });
    assertEquals(status, 204);

    const e = await assertRejects(
      () => client.admin.getInspectionItem(itemId, { headers: hdr() }),
      ApiError,
    );
    assertEquals(e.statusCode, 404);
    const rows = await sqlExec(
      `SELECT count(*) FROM core.inspection WHERE inspection_item_id = '${itemId}' ` +
        `AND deleted_at IS NULL`,
    );
    assertEquals(rows.trim(), "0");
    const att = await sqlExec(
      `SELECT deleted_at IS NOT NULL FROM core.attachment WHERE id = '${attId}'`,
    );
    assertEquals(att.trim(), "t");
  });

  it("teardown - delete condominium", async () => {
    await fx.cleanup();
  });
});

// ═══ Auth: 401 sem Bearer + 403 manager doutro condo ════════════════════════

describe("admin inspection items - auth", () => {
  let condoAId = "";
  let condoBId = "";
  const mgrId = "usr_insp_mgrA";
  const mgrEmail = `${mgrId}@test.pt`;
  const mgrPass = "mgr-pass-12345";
  let mgrToken = "";
  let superHeaders: { Authorization: string };

  it("setup: super cria 2 condomínios + manager ativo só de A", async () => {
    superHeaders = await loginAsSuper();
    const { data: a } = await client.super.createCondominium(
      { name: "Insp Auth A" },
      { headers: superHeaders },
    );
    const { data: b } = await client.super.createCondominium(
      { name: "Insp Auth B" },
      { headers: superHeaders },
    );
    condoAId = a.id;
    condoBId = b.id;

    await deleteTestUser(mgrId).catch(() => {});
    await seedTestUser({ id: mgrId, email: mgrEmail, password: mgrPass });
    await sqlExec(`
      INSERT INTO core.manager (id, condominium_id, user_id, is_active)
      VALUES ('mgrA_${condoAId}', '${condoAId}', '${mgrId}', true)
    `);
    const { data } = await client.auth.login(mgrEmail, mgrPass);
    mgrToken = data.token;
  });

  it("sem Bearer → 401", async () => {
    const r = await fetch(`${BASE_URL}/v1/admin/condominiums/${condoAId}/inspection-items`);
    assertEquals(r.status, 401);
    await r.body?.cancel();
  });

  it("Bearer inválido → 401", async () => {
    const r = await fetch(`${BASE_URL}/v1/admin/condominiums/${condoAId}/inspection-items`, {
      headers: { Authorization: "Bearer invalid_token_xyz" },
    });
    assertEquals(r.status, 401);
    await r.body?.cancel();
  });

  it("manager de A → list de A retorna 200", async () => {
    const { status } = await client.admin.listInspectionItems({}, {
      headers: { Authorization: `Bearer ${mgrToken}`, "x-condominium-id": condoAId },
    });
    assertEquals(status, 200);
  });

  it("manager de A → list de B retorna 403", async () => {
    const e = await assertRejects(
      () =>
        client.admin.listInspectionItems({}, {
          headers: { Authorization: `Bearer ${mgrToken}`, "x-condominium-id": condoBId },
        }),
      ApiError,
    );
    assertEquals(e.statusCode, 403);
  });

  it("manager de A → count alerts de B retorna 403", async () => {
    const e = await assertRejects(
      () =>
        client.admin.countInspectionAlerts({
          headers: { Authorization: `Bearer ${mgrToken}`, "x-condominium-id": condoBId },
        }),
      ApiError,
    );
    assertEquals(e.statusCode, 403);
  });

  it("teardown", async () => {
    await client.super.deleteCondominium(condoAId, { headers: superHeaders });
    await client.super.deleteCondominium(condoBId, { headers: superHeaders });
    await deleteTestUser(mgrId);
  });
});
