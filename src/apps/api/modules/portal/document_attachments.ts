// Portal: serve o ficheiro de um documento numa pasta PÚBLICA (anti-IDOR: o de uma pasta
// privada responde 404). Só leitura; enviar e apagar são do admin.

import { makeAttachmentManager } from "$api/libs/attachments/manager.ts";
import { findPublicDocument } from "$api/modules/admin/document/_helpers.ts";

const portalDocumentFiles = makeAttachmentManager({
  entityType: "document",
  paramName: "documentId",
  entityNamePT: "Documento",
  ownershipQuery: (postgres, documentId, cid) => findPublicDocument(postgres, cid, documentId),
  serialize: (a) => a,
});

export const portalServeDocumentFileHandler = portalDocumentFiles.serveSole;
