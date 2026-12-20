// Routes /admin/c/:cid/api-keys - keys que o administrador entrega a uma IA (ADR 0042).

import type { Hono } from "hono";
import { condoUrl } from "../../urls.ts";
import { runFormAction } from "../_form_action.ts";
import { extractApiErrorMessage } from "../_form_error.ts";

export function registerApiKeysRoutes(panelRouter: Hono): void {
  panelRouter.get("/admin/c/:cid/api-keys", async (c) => {
    const { listApiKeys } = await import("../../controllers/api_keys.ts");
    return c.html(await listApiKeys());
  });

  // Sucesso devolve HTML, nunca redirect: a key vai no corpo e não pode passar por URL.
  panelRouter.post("/admin/c/:cid/api-keys", async (c) => {
    const form = (await c.req.parseBody()) as Record<string, string | File>;
    try {
      const { createApiKey } = await import("../../controllers/api_keys.ts");
      const html = await createApiKey(form);
      c.header("Cache-Control", "no-store");
      return c.html(html);
    } catch (err) {
      const msg = extractApiErrorMessage(err, "Erro ao criar a key.");
      return c.redirect(
        condoUrl(`api-keys?flash=${encodeURIComponent(msg)}&flashType=danger`),
      );
    }
  });

  panelRouter.post("/admin/c/:cid/api-keys/:id/revoke", (c) =>
    runFormAction(c, async () => {
      const { revokeApiKey } = await import("../../controllers/api_keys.ts");
      await revokeApiKey(c.req.param("id"));
    }, {
      successPath: "api-keys",
      successMsg: "Key revogada. Deixou de funcionar.",
      errorPrefix: "Erro ao revogar a key",
    }));
}
