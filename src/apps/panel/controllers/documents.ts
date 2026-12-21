// Controller de documentos (admin): pastas e os documentos de cada uma. Wrapper fino sobre o Client.

import { render } from "$panel/render.ts";
import { parseFormBool, parseFormString } from "$panel/libs/form_parsing.ts";
import { proxyDownload } from "$panel/libs/download_proxy.ts";
import { client } from "$panel/client.ts";
import { extractApiErrorMessage } from "../routes/_form_error.ts";

type Form = Record<string, string | File>;

export async function listPage() {
  const { data: folders } = await client.admin.listDocumentFolders();
  return await render("pages/documents/list.vto", {
    title: "Documentos",
    section: "documents",
    folders,
  });
}

export async function folderPage(folderId: string) {
  const [{ data: folder }, { data: folders }] = await Promise.all([
    client.admin.getDocumentFolder(folderId),
    client.admin.listDocumentFolders(),
  ]);
  return await render("pages/documents/folder.vto", {
    title: folder.name,
    section: "documents",
    folder,
    folders,
  });
}

function folderBody(form: Form) {
  return {
    name: parseFormString(form, "name"),
    note: parseFormString(form, "note", { emptyAsNull: true }),
    isPublic: parseFormBool(form, "isPublic"),
  };
}

export async function createFolder(form: Form) {
  return (await client.admin.createDocumentFolder(folderBody(form))).data;
}

export async function updateFolder(folderId: string, form: Form) {
  await client.admin.updateDocumentFolder(folderId, folderBody(form));
}

export async function deleteFolder(folderId: string) {
  await client.admin.deleteDocumentFolder(folderId);
}

/** Um envio por ficheiro; os que falham não travam os outros. */
export async function uploadDocuments(folderId: string, files: File[]) {
  const failed: string[] = [];
  for (const file of files) {
    try {
      await client.admin.uploadDocument(
        folderId,
        new Uint8Array(await file.arrayBuffer()),
        file.name || "documento",
        file.type || "application/octet-stream",
      );
    } catch (err) {
      failed.push(`${file.name}: ${extractApiErrorMessage(err, "erro a enviar")}`);
    }
  }
  const sent = files.length - failed.length;
  if (failed.length === 0) {
    return {
      message: sent === 1 ? "Documento enviado." : `${sent} documentos enviados.`,
      flashType: "success" as const,
    };
  }
  return {
    message: `${sent} de ${files.length} enviados. Falharam: ${failed.join("; ")}`,
    flashType: sent > 0 ? "warning" as const : "danger" as const,
  };
}

/** Guarda nome, data, nota e pasta. Volta à pasta de onde se editou. */
export async function updateDocument(documentId: string, form: Form) {
  const { data } = await client.admin.updateDocument(documentId, {
    name: parseFormString(form, "name"),
    date: parseFormString(form, "date", { emptyAsNull: true }),
    note: parseFormString(form, "note", { emptyAsNull: true }),
    folderId: parseFormString(form, "folderId"),
  });
  const fromFolderId = parseFormString(form, "fromFolderId");
  return { fromFolderId, movedTo: data.folder.id !== fromFolderId ? data.folder.name : null };
}

export async function deleteDocument(documentId: string) {
  await client.admin.deleteDocument(documentId);
}

export async function downloadDocument(documentId: string): Promise<Response> {
  const upstream = await client.admin.downloadStream(`/documents/${documentId}/file`);
  return proxyDownload(upstream, {
    errorPrefix: "Erro a obter o documento",
    fallbackDisposition: `inline; filename="documento-${documentId}"`,
  });
}
