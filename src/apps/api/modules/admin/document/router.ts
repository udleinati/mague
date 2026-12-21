import { Hono } from "hono";
import type { ApiEnv } from "$api/middleware/api_auth.ts";
import { postgres } from "$api/libs/postgres/postgres.ts";
import { createFolder, deleteFolder, getFolder, listFolders, updateFolder } from "./folders.ts";
import {
  deleteDocument,
  getDocument,
  serveDocumentFile,
  updateDocument,
  uploadDocument,
} from "./documents.ts";

export const documentRoutes = () => {
  const route = new Hono<ApiEnv>();

  route.get("/document-folders", (ctx) => listFolders(ctx, postgres));
  route.post("/document-folders", (ctx) => createFolder(ctx, postgres));
  route.get("/document-folders/:folderId", (ctx) => getFolder(ctx, postgres));
  route.patch("/document-folders/:folderId", (ctx) => updateFolder(ctx, postgres));
  route.delete("/document-folders/:folderId", (ctx) => deleteFolder(ctx, postgres));
  route.post("/document-folders/:folderId/documents", (ctx) => uploadDocument(ctx, postgres));

  route.get("/documents/:documentId", (ctx) => getDocument(ctx, postgres));
  route.patch("/documents/:documentId", (ctx) => updateDocument(ctx, postgres));
  route.delete("/documents/:documentId", (ctx) => deleteDocument(ctx, postgres));
  route.get("/documents/:documentId/file", (ctx) => serveDocumentFile(ctx, postgres));

  return route;
};
