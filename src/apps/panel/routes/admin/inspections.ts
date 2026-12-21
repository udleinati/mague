// Routes /admin/c/:cid/inspections/* - itens de inspeção, as suas inspeções e anexos.

import type { Context, Hono } from "hono";
import { runFormAction } from "../_form_action.ts";
import { extractApiErrorMessage } from "../_form_error.ts";
import { htmxAction } from "../_htmx_response.ts";
import { condoUrl } from "../../urls.ts";

const controller = () => import("../../controllers/admin_inspection.ts");

// Campos + ficheiros do mesmo form multipart (runFormAction só guarda 1 valor por key).
async function parseInspectionForm(c: Context) {
  const body = await c.req.parseBody({ all: true });
  const files = [body.file ?? []].flat()
    .filter((v): v is File => v instanceof File && v.size > 0);
  const form: Record<string, string | File> = {};
  for (const [key, value] of Object.entries(body)) {
    if (key !== "file") form[key] = Array.isArray(value) ? value[0] : value;
  }
  return { form, files };
}

export function registerInspectionsRoutes(panelRouter: Hono): void {
  panelRouter.get("/admin/c/:cid/inspections", async (c) => {
    const { listPage } = await controller();
    return c.html(await listPage());
  });

  panelRouter.post("/admin/c/:cid/inspections", (c) =>
    runFormAction(c, async (form) => {
      const { createItem } = await controller();
      return await createItem(form);
    }, {
      successPath: (r) => `inspections/${r.id}`,
      successMsg: "Item criado.",
      errorPath: "inspections",
      errorPrefix: "Erro a criar item",
      preserveQuery: false,
    }));

  panelRouter.get("/admin/c/:cid/inspections/:itemId", async (c) => {
    const { showPage } = await controller();
    return c.html(await showPage(c.req.param("itemId")));
  });

  panelRouter.post("/admin/c/:cid/inspections/:itemId", (c) => {
    const id = c.req.param("itemId");
    return runFormAction(c, async (form) => {
      const { updateItem } = await controller();
      await updateItem(id, form);
    }, {
      successPath: `inspections/${id}`,
      successMsg: "Alterações guardadas.",
      errorPrefix: "Erro a guardar",
    });
  });

  panelRouter.post("/admin/c/:cid/inspections/:itemId/delete", (c) => {
    const id = c.req.param("itemId");
    return runFormAction(c, async () => {
      const { deleteItem } = await controller();
      await deleteItem(id);
    }, {
      successPath: "inspections",
      successMsg: "Item apagado.",
      errorPath: `inspections/${id}`,
      errorPrefix: "Erro a apagar",
    });
  });

  for (const [action, msg] of [["activate", "Item ativado."], ["deactivate", "Item desativado."]]) {
    panelRouter.post(`/admin/c/:cid/inspections/:itemId/${action}`, (c) => {
      const id = c.req.param("itemId");
      return runFormAction(c, async () => {
        const { activateItem, deactivateItem } = await controller();
        await (action === "activate" ? activateItem(id) : deactivateItem(id));
      }, {
        successPath: `inspections/${id}`,
        successMsg: msg,
        errorPrefix: action === "activate" ? "Erro a ativar" : "Erro a desativar",
      });
    });
  }

  // ─── Inspeções (criar e alterar, com ficheiros no mesmo form) ──────────

  const saveInspection = async (c: Context, inspectionId: string | null) => {
    const itemId = c.req.param("itemId")!;
    const { form, files } = await parseInspectionForm(c);
    const { saveInspection } = await controller();
    let message: string;
    let flashType = "success";
    try {
      message = await saveInspection(itemId, inspectionId, form, files);
    } catch (err) {
      message = extractApiErrorMessage(err, "Erro a guardar a inspeção.");
      flashType = "danger";
    }
    return c.redirect(condoUrl(
      `inspections/${itemId}?flash=${encodeURIComponent(message)}&flashType=${flashType}`,
    ));
  };

  panelRouter.post("/admin/c/:cid/inspections/:itemId/inspections", (c) => saveInspection(c, null));

  panelRouter.post(
    "/admin/c/:cid/inspections/:itemId/inspections/:inspectionId",
    (c) => saveInspection(c, c.req.param("inspectionId")),
  );

  panelRouter.post("/admin/c/:cid/inspections/:itemId/inspections/:inspectionId/delete", (c) => {
    const itemId = c.req.param("itemId");
    return runFormAction(c, async () => {
      const { deleteInspection } = await controller();
      await deleteInspection(itemId, c.req.param("inspectionId"));
    }, {
      successPath: `inspections/${itemId}`,
      successMsg: "Inspeção apagada.",
      errorPrefix: "Erro a apagar a inspeção",
    });
  });

  // ─── Anexos de uma inspeção ────────────────────────────────────────────

  const ATT =
    "/admin/c/:cid/inspections/:itemId/inspections/:inspectionId/attachments/:attachmentId" as const;

  panelRouter.get(ATT, async (c) => {
    const { downloadAttachment } = await controller();
    return await downloadAttachment(
      c.req.param("itemId"),
      c.req.param("inspectionId"),
      c.req.param("attachmentId"),
    );
  });

  panelRouter.post(`${ATT}/delete`, (c) => {
    const itemId = c.req.param("itemId");
    return htmxAction(c, {
      action: async () => {
        const { deleteAttachment } = await controller();
        await deleteAttachment(itemId, c.req.param("inspectionId"), c.req.param("attachmentId"));
      },
      renderSuccess: async () => (await controller()).showPage(itemId),
      redirectPath: `inspections/${itemId}`,
      successMsg: "Anexo removido.",
      errorPrefix: "Erro a remover o anexo",
    });
  });
}
