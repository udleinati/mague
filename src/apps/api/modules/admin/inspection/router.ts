import { Hono } from "hono";
import type { ApiEnv } from "$api/middleware/api_auth.ts";
import { postgres } from "$api/libs/postgres/postgres.ts";
import {
  activateHandler,
  countAlertsHandler,
  createInspectionHandler,
  createInspectionItemHandler,
  deactivateHandler,
  deleteAttachmentHandler,
  deleteInspectionHandler,
  deleteInspectionItemHandler,
  listInspectionItemsHandler,
  listPortalInspectionItemsHandler,
  retrieveInspectionItemHandler,
  serveAttachmentHandler,
  updateInspectionHandler,
  updateInspectionItemHandler,
  uploadAttachmentHandler,
} from "./handlers.ts";

export const inspectionRoutes = () => {
  const route = new Hono<ApiEnv>();
  const base = "/inspection-items";
  const item = `${base}/:itemId`;
  const inspection = `${item}/inspections/:inspectionId`;

  // /alerts/count e /portal têm de vir antes de /:itemId.
  route.get(`${base}/alerts/count`, (ctx) => countAlertsHandler(ctx, postgres));
  route.get(`${base}/portal`, (ctx) => listPortalInspectionItemsHandler(ctx, postgres));

  route.get(base, (ctx) => listInspectionItemsHandler(ctx, postgres));
  route.post(base, (ctx) => createInspectionItemHandler(ctx, postgres));

  route.get(item, (ctx) => retrieveInspectionItemHandler(ctx, postgres));
  route.patch(item, (ctx) => updateInspectionItemHandler(ctx, postgres));
  route.delete(item, (ctx) => deleteInspectionItemHandler(ctx, postgres));
  route.post(`${item}/activate`, (ctx) => activateHandler(ctx, postgres));
  route.post(`${item}/deactivate`, (ctx) => deactivateHandler(ctx, postgres));

  route.post(`${item}/inspections`, (ctx) => createInspectionHandler(ctx, postgres));
  route.patch(inspection, (ctx) => updateInspectionHandler(ctx, postgres));
  route.delete(inspection, (ctx) => deleteInspectionHandler(ctx, postgres));

  route.post(`${inspection}/attachments`, (ctx) => uploadAttachmentHandler(ctx, postgres));
  route.get(
    `${inspection}/attachments/:attachmentId`,
    (ctx) => serveAttachmentHandler(ctx, postgres),
  );
  route.delete(
    `${inspection}/attachments/:attachmentId`,
    (ctx) => deleteAttachmentHandler(ctx, postgres),
  );

  return route;
};
