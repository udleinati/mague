// Render das páginas de documentos (admin e portal) com dados mock. Sem BD/API.

import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { render } from "./render.ts";
import { testAdminNav } from "./_admin_nav_fixture.ts";
import type { Document, DocumentFolder } from "$shared/client/mod.ts";

const base = { currentCondominiumId: "c1", adminNav: testAdminNav };

const folder = (over: Partial<DocumentFolder> = {}): DocumentFolder => ({
  id: "f1",
  name: "Atas",
  note: null,
  isPublic: true,
  documentCount: 0,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  ...over,
});

const doc = (id: string, name: string, date: string | null, over: Partial<Document> = {}) => ({
  id,
  folderId: "f1",
  name,
  date,
  note: null,
  filename: `${name.replace(/ /g, "_")}.pdf`,
  mimeType: "application/pdf",
  fileSize: 2_500_000,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  ...over,
});

Deno.test("lista: cada pasta com o número de documentos e se é pública", async () => {
  const html = await render("pages/documents/list.vto", {
    ...base,
    folders: [
      folder({ documentCount: 28 }),
      folder({ id: "f2", name: "Contratos", isPublic: false, documentCount: 3 }),
    ],
  });
  assertStringIncludes(html, 'href="/admin/c/c1/documents/folders/f1"');
  assertStringIncludes(html, "Privada");
  // "Nova pasta" cria pela rota de pastas e nasce privada (o toggle vem desligado).
  assertStringIncludes(html, 'action="/admin/c/c1/documents/folders"');
  const toggle = html.match(/<input type="checkbox" name="isPublic"[^>]*>/)![0];
  assert(!toggle.includes("checked"), toggle);
});

Deno.test("pasta com documentos: abre o ficheiro pelo documento e não deixa apagar a pasta", async () => {
  const html = await render("pages/documents/folder.vto", {
    ...base,
    currentUser: { email: "a@b.pt" },
    folder: {
      ...folder({ note: "Assembleias gerais", documentCount: 2 }),
      documents: [
        doc("d29", "Ata 29", "2026-07-01", { note: "AG Extraordinária de 24/06/2026" }),
        doc("d1", "Ata 1", "2007-07-31"),
      ],
    },
    folders: [folder(), folder({ id: "f2", name: "Contratos", isPublic: false })],
  });
  // A ordem vem da API (mais recente primeiro) e a página respeita-a.
  assert(html.indexOf("Ata 29") < html.indexOf(">Ata 1<"));
  assertStringIncludes(html, 'href="/admin/c/c1/documents/d29/file"');
  assertStringIncludes(html, "2,4 MB");
  assertStringIncludes(html, "Assembleias gerais");
  // Mover para uma pasta privada vê-se na escolha da pasta.
  assertStringIncludes(html, "Contratos (privada)");
  assertStringIncludes(html, 'action="/admin/c/c1/documents/folders/f1/upload"');
  assert(!html.includes("data-danger-zone"), "pasta com documentos não mostra a zona perigosa");
  assertStringIncludes(html, "primeiro move ou apaga os seus 2 documentos");
});

Deno.test("pasta vazia: mostra a zona perigosa para a apagar", async () => {
  const html = await render("pages/documents/folder.vto", {
    ...base,
    currentUser: { email: "a@b.pt" },
    folder: { ...folder(), documents: [] },
    folders: [folder()],
  });
  assertStringIncludes(html, "data-danger-zone");
  assertStringIncludes(html, 'action="/admin/c/c1/documents/folders/f1/delete"');
  assert(!html.includes("data-folder-not-empty"));
});

Deno.test("portal: abas por pasta e cada documento abre o seu ficheiro", async () => {
  const atas = [doc("d29", "Ata 29", "2026-07-01")];
  const plantas = [doc("p0", "Planta Piso 0", null, { folderId: "f3" })];
  const html = await render("pages/portal/documents.vto", {
    title: "Documentos",
    section: "documents",
    condominium: { name: "Edifício Central" },
    unit: { id: "u1", designation: "1ºA" },
    currentPortalUnitId: "u1",
    currentCondominiumId: "c1",
    folders: [
      { id: "f1", name: "Atas", note: null, documents: atas },
      { id: "f3", name: "Plantas", note: null, documents: plantas },
    ],
    folderName: { f1: "Atas", f3: "Plantas" },
    totalCount: 2,
    documents: [...plantas, ...atas],
    yearGroups: [{ year: null, docs: plantas }, { year: "2026", docs: atas }],
    filterFolder: null,
  });
  assertStringIncludes(html, 'href="?folder=f1"');
  assertStringIncludes(html, 'href="?folder=f3"');
  assertStringIncludes(html, 'href="/portal/c/c1/u/u1/documents/d29/file"');
  // Um grupo sem data (plantas) e um por ano.
  assertEquals(html.match(/data-doc-year-group>/g)?.length, 2);
});
