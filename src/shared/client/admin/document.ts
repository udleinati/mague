import { type AsyncResult } from "../http.ts";
import { ManagerResource } from "../admin.ts";
import type { DocumentDetail, DocumentFolder, DocumentFolderDetail } from "../types.ts";

type FolderBody = { name?: string; note?: string | null; isPublic?: boolean };
type DocumentBody = {
  name?: string;
  date?: string | null;
  note?: string | null;
  folderId?: string;
};

declare module "../admin.ts" {
  interface ManagerResource {
    listDocumentFolders(requestInit?: RequestInit): AsyncResult<DocumentFolder[]>;
    getDocumentFolder(
      folderId: string,
      requestInit?: RequestInit,
    ): AsyncResult<DocumentFolderDetail>;
    createDocumentFolder(
      body: FolderBody & { name: string },
      requestInit?: RequestInit,
    ): AsyncResult<DocumentFolder>;
    updateDocumentFolder(
      folderId: string,
      body: FolderBody,
      requestInit?: RequestInit,
    ): AsyncResult<DocumentFolder>;
    deleteDocumentFolder(folderId: string, requestInit?: RequestInit): AsyncResult<void>;
    /** Um ficheiro por chamada; o nome do documento sai do nome do ficheiro. */
    uploadDocument(
      folderId: string,
      bytes: Uint8Array | Blob,
      fileName: string,
      contentType?: string,
      requestInit?: RequestInit,
    ): AsyncResult<DocumentDetail>;
    getDocument(documentId: string, requestInit?: RequestInit): AsyncResult<DocumentDetail>;
    updateDocument(
      documentId: string,
      body: DocumentBody,
      requestInit?: RequestInit,
    ): AsyncResult<DocumentDetail>;
    deleteDocument(documentId: string, requestInit?: RequestInit): AsyncResult<void>;
  }
}

export function registerDocumentMethods(): void {
  ManagerResource.prototype.listDocumentFolders = function (requestInit) {
    return this.request<DocumentFolder[]>("GET", "/document-folders", requestInit);
  };

  ManagerResource.prototype.getDocumentFolder = function (folderId, requestInit) {
    return this.request<DocumentFolderDetail>("GET", `/document-folders/${folderId}`, requestInit);
  };

  ManagerResource.prototype.createDocumentFolder = function (body, requestInit) {
    return this.request<DocumentFolder>("POST", "/document-folders", requestInit, body);
  };

  ManagerResource.prototype.updateDocumentFolder = function (folderId, body, requestInit) {
    return this.request<DocumentFolder>(
      "PATCH",
      `/document-folders/${folderId}`,
      requestInit,
      body,
    );
  };

  ManagerResource.prototype.deleteDocumentFolder = function (folderId, requestInit) {
    return this.request<void>("DELETE", `/document-folders/${folderId}`, requestInit);
  };

  ManagerResource.prototype.uploadDocument = function (
    folderId,
    bytes,
    fileName,
    contentType,
    requestInit,
  ) {
    return this.upload<DocumentDetail>(
      `/document-folders/${folderId}/documents`,
      bytes,
      fileName,
      contentType,
      requestInit,
    );
  };

  ManagerResource.prototype.getDocument = function (documentId, requestInit) {
    return this.request<DocumentDetail>("GET", `/documents/${documentId}`, requestInit);
  };

  ManagerResource.prototype.updateDocument = function (documentId, body, requestInit) {
    return this.request<DocumentDetail>("PATCH", `/documents/${documentId}`, requestInit, body);
  };

  ManagerResource.prototype.deleteDocument = function (documentId, requestInit) {
    return this.request<void>("DELETE", `/documents/${documentId}`, requestInit);
  };
}
