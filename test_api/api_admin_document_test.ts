// E2E: pastas de documentos e os documentos (um ficheiro cada).
//
// Cobre:
//   1. Pasta nasce privada; nome único por condomínio; só se apaga vazia.
//   2. Enviar um ficheiro cria o documento, com o nome do ficheiro; tipo não permitido não cria nada.
//   3. Ordem: o mais recente primeiro, os sem data no fim.
//   4. Mover de pasta, mudar nome/data/nota.
//   5. Descarregar o ficheiro pelo id do documento; outro condomínio 404.
//   6. Apagar o documento tira o ficheiro.

import { assert, assertEquals, assertRejects } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { ApiError, Client } from "$shared/client/mod.ts";
import { loginAsSuper } from "./_helpers/auth.ts";

const BASE_URL = "http://localhost:3000";
const SUPER = await loginAsSuper();
const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n${text}\n%%EOF\n`);

describe("admin documents - pastas e documentos", () => {
  const client = new Client({ baseUrl: BASE_URL });
  let condoAId = "";
  let condoBId = "";
  let atasId = "";
  let plantasId = "";
  const ids: Record<string, string> = {};

  const hdr = (cid: string) => ({ headers: { ...SUPER, "x-condominium-id": cid } });
  const A = () => hdr(condoAId);
  const upload = (folderId: string, name: string, bytes = pdf(name), type = "application/pdf") =>
    client.admin.uploadDocument(folderId, bytes, name, type, A());

  it("setup - 2 condos", async () => {
    condoAId = (await client.super.createCondominium(
      { name: "Docs A", fiscalNumber: "501600100" },
      { headers: SUPER },
    )).data.id;
    condoBId = (await client.super.createCondominium(
      { name: "Docs B", fiscalNumber: "501600200" },
      { headers: SUPER },
    )).data.id;
  });

  it("pasta nova nasce privada, com nota", async () => {
    const { data, status } = await client.admin.createDocumentFolder(
      { name: "Atas", note: "Assembleias gerais" },
      A(),
    );
    assertEquals(status, 201);
    assertEquals(data.isPublic, false);
    assertEquals(data.note, "Assembleias gerais");
    assertEquals(data.documentCount, 0);
    atasId = data.id;
    plantasId = (await client.admin.createDocumentFolder({ name: "Plantas", isPublic: true }, A()))
      .data.id;
  });

  it("nome de pasta repetido no mesmo condomínio → 409; noutro condomínio pode", async () => {
    const e = await assertRejects(
      () => client.admin.createDocumentFolder({ name: "atas" }, A()),
      ApiError,
    );
    assertEquals(e.statusCode, 409);
    assertEquals(e.message, "Já existe uma pasta com esse nome.");
    const { status } = await client.admin.createDocumentFolder({ name: "Atas" }, hdr(condoBId));
    assertEquals(status, 201);
  });

  it("enviar um ficheiro cria o documento, com o nome do ficheiro", async () => {
    const { data, status } = await upload(atasId, "Ata_1.pdf");
    assertEquals(status, 201);
    assertEquals(data.name, "Ata 1");
    assertEquals(data.folderId, atasId);
    assertEquals(data.date, null);
    assertEquals(data.filename, "Ata_1.pdf");
    assertEquals(data.mimeType, "application/pdf");
    assertEquals(data.fileSize, pdf("Ata_1.pdf").byteLength);
    assertEquals(data.folder, { id: atasId, name: "Atas", isPublic: false });
    assert(!("createdBy" in data), "a resposta não expõe o autor");
    ids.ata1 = data.id;
    ids.ata2 = (await upload(atasId, "Ata 2.pdf")).data.id;
    ids.planta = (await upload(atasId, "Planta piso 0.pdf")).data.id;
  });

  it("ficheiro de tipo não permitido é recusado e não cria documento", async () => {
    const e = await assertRejects(
      () => upload(atasId, "virus.exe", new TextEncoder().encode("MZ"), "application/x-msdownload"),
      ApiError,
    );
    assertEquals(e.statusCode, 415);
    const { data } = await client.admin.getDocumentFolder(atasId, A());
    assertEquals(data.documents.length, 3);
  });

  it("data, nota e nome mudam; a pasta ordena o mais recente primeiro e os sem data no fim", async () => {
    await client.admin.updateDocument(ids.ata1, { date: "2007-07-31", note: "AG Ordinária" }, A());
    await client.admin.updateDocument(ids.ata2, { date: "2007-10-18", name: "Ata 2 (AGE)" }, A());
    const { data } = await client.admin.getDocumentFolder(atasId, A());
    assertEquals(data.documents.map((d) => d.name), ["Ata 2 (AGE)", "Ata 1", "Planta piso 0"]);
    assertEquals(data.documents[1].note, "AG Ordinária");
    assertEquals(data.documentCount, 3);

    // null limpa a data.
    const { data: cleared } = await client.admin.updateDocument(ids.ata2, { date: null }, A());
    assertEquals(cleared.date, null);
  });

  it("mover para outra pasta", async () => {
    const { data } = await client.admin.updateDocument(ids.planta, { folderId: plantasId }, A());
    assertEquals(data.folder.name, "Plantas");
    const { data: folders } = await client.admin.listDocumentFolders(A());
    assertEquals(
      folders.map((f) => [f.name, f.documentCount]),
      [["Atas", 2], ["Plantas", 1]],
    );
  });

  it("mover para uma pasta de outro condomínio → 404, e o documento fica onde estava", async () => {
    const { data: foldersB } = await client.admin.listDocumentFolders(hdr(condoBId));
    const e = await assertRejects(
      () => client.admin.updateDocument(ids.ata1, { folderId: foldersB[0].id }, A()),
      ApiError,
    );
    assertEquals(e.statusCode, 404);
    assertEquals((await client.admin.getDocument(ids.ata1, A())).data.folderId, atasId);
  });

  it("descarregar pelo id do documento devolve o ficheiro inteiro", async () => {
    const res = await fetch(
      `${BASE_URL}/v1/admin/condominiums/${condoAId}/documents/${ids.ata1}/file`,
      { headers: SUPER, redirect: "manual" },
    );
    assertEquals(res.status, 200);
    assertEquals(res.headers.get("content-type"), "application/pdf");
    assertEquals(res.headers.get("content-disposition"), 'inline; filename="Ata_1.pdf"');
    assertEquals(new Uint8Array(await res.arrayBuffer()), pdf("Ata_1.pdf"));
  });

  it("outro condomínio não vê nem descarrega", async () => {
    const e = await assertRejects(
      () => client.admin.getDocument(ids.ata1, hdr(condoBId)),
      ApiError,
    );
    assertEquals(e.statusCode, 404);
    const e2 = await assertRejects(
      () => client.admin.getDocumentFolder(atasId, hdr(condoBId)),
      ApiError,
    );
    assertEquals(e2.statusCode, 404);
    const res = await fetch(
      `${BASE_URL}/v1/admin/condominiums/${condoBId}/documents/${ids.ata1}/file`,
      { headers: SUPER },
    );
    await res.body?.cancel();
    assertEquals(res.status, 404);
  });

  it("pasta com documentos não se apaga", async () => {
    const e = await assertRejects(() => client.admin.deleteDocumentFolder(atasId, A()), ApiError);
    assertEquals(e.statusCode, 409);
    assertEquals(e.message, "A pasta tem 2 documentos. Move-os ou apaga-os primeiro.");
  });

  it("apagar o documento tira-o da pasta e o ficheiro deixa de se descarregar", async () => {
    await client.admin.deleteDocument(ids.planta, A());
    const e = await assertRejects(() => client.admin.getDocument(ids.planta, A()), ApiError);
    assertEquals(e.statusCode, 404);
    const res = await fetch(
      `${BASE_URL}/v1/admin/condominiums/${condoAId}/documents/${ids.planta}/file`,
      { headers: SUPER },
    );
    await res.body?.cancel();
    assertEquals(res.status, 404);
  });

  it("pasta vazia apaga-se, e o nome fica livre", async () => {
    await client.admin.deleteDocumentFolder(plantasId, A());
    const { data } = await client.admin.listDocumentFolders(A());
    assertEquals(data.map((f) => f.name), ["Atas"]);
    const { status } = await client.admin.createDocumentFolder({ name: "Plantas" }, A());
    assertEquals(status, 201);
  });

  it("renomear para um nome que já existe → 409", async () => {
    const { data } = await client.admin.listDocumentFolders(A());
    const plantas = data.find((f) => f.name === "Plantas")!;
    const e = await assertRejects(
      () => client.admin.updateDocumentFolder(plantas.id, { name: "ATAS" }, A()),
      ApiError,
    );
    assertEquals(e.statusCode, 409);
  });

  it("teardown", async () => {
    for (const id of [ids.ata1, ids.ata2]) await client.admin.deleteDocument(id, A());
    await client.super.deleteCondominium(condoAId, { headers: SUPER });
    await client.super.deleteCondominium(condoBId, { headers: SUPER });
  });
});
