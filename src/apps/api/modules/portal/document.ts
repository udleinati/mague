// Portal: pastas públicas do condomínio, cada uma com os seus documentos. Read-only.
// Multi-tenant via cid no path + `requirePortalAccessToCondo` upstream.

import type { Context } from "hono";
import type { Postgres } from "$api/libs/postgres/postgres.ts";
import { requireCondominiumId } from "$api/libs/shared/require_condominium.ts";
import { loadDocuments, loadFolders } from "$api/modules/admin/document/_helpers.ts";

export const portalListDocumentFolders = async (ctx: Context, postgres: Postgres) => {
  const cid = requireCondominiumId(ctx);
  const folders = await loadFolders(postgres, cid, "public");
  const documents = await loadDocuments(postgres, cid, folders.map((f) => f.id));
  const data = folders.map((f) => ({
    id: f.id,
    name: f.name,
    note: f.note ?? null,
    documents: documents.filter((d) => d.folderId === f.id),
  }));
  return ctx.json({ data });
};
