// E2E: portal - o condómino vê e descarrega só os documentos de pastas públicas.

import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import postgresjs from "postgresjs";
import bcrypt from "npm:bcryptjs@2.4.3";
import { Client } from "$shared/client/mod.ts";
import { loginAsSuper } from "./_helpers/auth.ts";

const BASE_URL = "http://localhost:3000";
const DATABASE_URL = Deno.env.get("DATABASE_URL") ??
  "postgres://mague:mague@localhost:5432/mague";
const SUPER = await loginAsSuper();
const sql = postgresjs(DATABASE_URL, { max: 2 });
const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n${text}\n%%EOF\n`);

describe("portal documents - só pastas públicas", () => {
  const stamp = Date.now();
  const ownerEmail = `portal-doc-${stamp}@test.pt`;
  const password = "TestPass1234";
  let condoId = "";
  let unitId = "";
  let occupantId = "";
  let userId = "";
  let atasId = "";
  let contratosId = "";
  let ataId = "";
  let contratoId = "";
  let token = "";

  const adm = () =>
    new Client({ baseUrl: BASE_URL, condominiumId: condoId, defaultHeaders: SUPER });
  const portal = () =>
    new Client({
      baseUrl: BASE_URL,
      condominiumId: condoId,
      defaultHeaders: { Authorization: `Bearer ${token}` },
    });
  const portalFile = (documentId: string) =>
    fetch(`${BASE_URL}/v1/portal/condominiums/${condoId}/documents/${documentId}/file`, {
      headers: { Authorization: `Bearer ${token}` },
    });

  it("setup - condomínio, condómino, pasta pública (Atas) e privada (Contratos)", async () => {
    const root = new Client({ baseUrl: BASE_URL });
    condoId = (await root.super.createCondominium(
      { name: "Portal Doc Test", fiscalNumber: "501700100" },
      { headers: SUPER },
    )).data.id;
    unitId = (await root.super.createUnit(
      condoId,
      { designation: "X", permillage: 1000 },
      { headers: SUPER },
    )).data.id;

    const hash = await bcrypt.hash(password, 10);
    const u = await sql<{ id: string }[]>`
      INSERT INTO core.user (name, email, role, is_active, password_hash)
      VALUES ('Portal Doc User', ${ownerEmail}, NULL, true, ${hash}) RETURNING id
    `;
    userId = u[0].id;
    occupantId = (await adm().admin.createOccupant(
      { name: "Owner Doc", type: "owner", email: ownerEmail },
    )).data.id;
    await sql`UPDATE core.occupant SET user_id = ${userId} WHERE id = ${occupantId}`;
    await adm().admin.createUnitOccupant(unitId, {
      unitId,
      occupantId,
      relationshipType: "owner",
      startDate: "2025-01-01",
    });

    atasId = (await adm().admin.createDocumentFolder({ name: "Atas", isPublic: true })).data.id;
    contratosId = (await adm().admin.createDocumentFolder({ name: "Contratos" })).data.id;
    ataId = (await adm().admin.uploadDocument(atasId, pdf("ata"), "Ata_1.pdf", "application/pdf"))
      .data.id;
    contratoId = (await adm().admin.uploadDocument(
      contratosId,
      pdf("contrato"),
      "Contrato limpeza.pdf",
      "application/pdf",
    )).data.id;

    token = (await root.auth.login(ownerEmail, password)).data.token;
  });

  it("o portal vê só a pasta pública, com os seus documentos", async () => {
    const { data } = await portal().portal.listDocumentFolders();
    assertEquals(data.map((f) => f.name), ["Atas"]);
    assertEquals(data[0].documents.map((d) => d.name), ["Ata 1"]);
    assertEquals(data[0].documents[0].filename, "Ata_1.pdf");
  });

  it("descarrega o documento da pasta pública; o da privada responde 404", async () => {
    const ok = await portalFile(ataId);
    assertEquals(ok.status, 200);
    assertEquals(new Uint8Array(await ok.arrayBuffer()), pdf("ata"));
    const hidden = await portalFile(contratoId);
    await hidden.body?.cancel();
    assertEquals(hidden.status, 404);
  });

  it("mover um documento para a pasta privada tira-o do portal", async () => {
    await adm().admin.updateDocument(ataId, { folderId: contratosId });
    const { data } = await portal().portal.listDocumentFolders();
    assertEquals(data[0].documents, []);
    const res = await portalFile(ataId);
    await res.body?.cancel();
    assertEquals(res.status, 404);
  });

  it("tornar a pasta pública mostra todos os seus documentos", async () => {
    await adm().admin.updateDocumentFolder(contratosId, { isPublic: true });
    const { data } = await portal().portal.listDocumentFolders();
    const contratos = data.find((f) => f.id === contratosId)!;
    assertEquals(contratos.documents.map((d) => d.name).sort(), ["Ata 1", "Contrato limpeza"]);
  });

  it("teardown", async () => {
    try {
      await sql`DELETE FROM core.attachment WHERE condominium_id = ${condoId}`;
      await sql`DELETE FROM core.unit_occupant WHERE unit_id = ${unitId}`;
      await sql`DELETE FROM core.occupant WHERE id = ${occupantId}`;
      await sql`DELETE FROM core.user WHERE id = ${userId}`;
      await sql`DELETE FROM core.document WHERE condominium_id = ${condoId}`;
      await sql`DELETE FROM core.document_folder WHERE condominium_id = ${condoId}`;
      await sql`DELETE FROM core.unit WHERE id = ${unitId}`;
      await sql`DELETE FROM core.condominium WHERE id = ${condoId}`;
    } finally {
      await sql.end();
    }
  });
});
