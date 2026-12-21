// Routes /admin/c/:cid/documents/* - pastas e os seus documentos.
import type { Hono } from "hono";
import { runFormAction } from "../_form_action.ts";
import { condoUrl } from "../../urls.ts";

const controller = () => import("../../controllers/documents.ts");
const folderPath = (id: string) => `documents/folders/${id}`;

export function registerDocumentsRoutes(panelRouter: Hono): void {
  panelRouter.get("/admin/c/:cid/documents", async (c) => {
    const { listPage } = await controller();
    return c.html(await listPage());
  });

  panelRouter.post("/admin/c/:cid/documents/folders", (c) =>
    runFormAction(c, async (form) => {
      const { createFolder } = await controller();
      return await createFolder(form);
    }, {
      successPath: (created) => folderPath(created.id),
      errorPath: "documents",
      successMsg: "Pasta criada.",
      errorPrefix: "Erro a criar a pasta",
      preserveQuery: false,
    }));

  panelRouter.get("/admin/c/:cid/documents/folders/:folderId", async (c) => {
    const { folderPage } = await controller();
    return c.html(await folderPage(c.req.param("folderId")));
  });

  panelRouter.post("/admin/c/:cid/documents/folders/:folderId/update", (c) => {
    const id = c.req.param("folderId");
    return runFormAction(c, async (form) => {
      const { updateFolder } = await controller();
      await updateFolder(id, form);
    }, {
      successPath: folderPath(id),
      successMsg: "Pasta guardada.",
      errorPrefix: "Erro a guardar a pasta",
    });
  });

  panelRouter.post("/admin/c/:cid/documents/folders/:folderId/delete", (c) => {
    const id = c.req.param("folderId");
    return runFormAction(c, async () => {
      const { deleteFolder } = await controller();
      await deleteFolder(id);
    }, {
      successPath: "documents",
      errorPath: folderPath(id),
      successMsg: "Pasta apagada.",
      errorPrefix: "Erro a apagar a pasta",
    });
  });

  // Vários ficheiros de uma vez: `getAll` (o parseBody de runFormAction guarda só o último).
  panelRouter.post("/admin/c/:cid/documents/folders/:folderId/upload", async (c) => {
    const id = c.req.param("folderId");
    const files = (await c.req.formData()).getAll("files")
      .filter((v): v is File => v instanceof File && v.size > 0);
    let result: { message: string; flashType: string };
    if (files.length === 0) {
      result = { message: "Escolhe pelo menos um ficheiro.", flashType: "danger" };
    } else {
      const { uploadDocuments } = await controller();
      result = await uploadDocuments(id, files);
    }
    return c.redirect(condoUrl(
      `${folderPath(id)}?flash=${encodeURIComponent(result.message)}&flashType=${result.flashType}`,
    ));
  });

  panelRouter.post("/admin/c/:cid/documents/:documentId/update", (c) => {
    const id = c.req.param("documentId");
    return runFormAction(c, async (form) => {
      const { updateDocument } = await controller();
      return await updateDocument(id, form);
    }, {
      successPath: (r) => folderPath(r.fromFolderId),
      errorPath: (form) => folderPath(String(form.fromFolderId ?? "")),
      successMsg: (r) =>
        r.movedTo ? `Documento movido para «${r.movedTo}».` : "Documento guardado.",
      errorPrefix: "Erro a guardar o documento",
      preserveQuery: false,
    });
  });

  panelRouter.post(
    "/admin/c/:cid/documents/:documentId/delete",
    (c) =>
      runFormAction(c, async (form) => {
        const { deleteDocument } = await controller();
        await deleteDocument(c.req.param("documentId"));
        return String(form.fromFolderId ?? "");
      }, {
        successPath: (fromFolderId) => folderPath(fromFolderId),
        errorPath: (form) => folderPath(String(form.fromFolderId ?? "")),
        successMsg: "Documento apagado.",
        errorPrefix: "Erro a apagar o documento",
        preserveQuery: false,
      }),
  );

  panelRouter.get("/admin/c/:cid/documents/:documentId/file", async (c) => {
    const { downloadDocument } = await controller();
    return await downloadDocument(c.req.param("documentId"));
  });
}
