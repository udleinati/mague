// Client admin para as API keys de IA (ADR 0042).

import { type AsyncResult } from "../http.ts";
import { ManagerResource } from "../admin.ts";

export interface ApiKey {
  id: string;
  name: string;
  last4: string;
  access: "read" | "write";
  status: "active" | "revoked" | "expired" | "password_changed";
  expiresAt: string;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface ApiKeyOverview {
  enabled: boolean;
  /** Endereço base e guia que se entregam à IA com a key. */
  baseUrl: string;
  docsUrl: string;
  keys: ApiKey[];
}

declare module "../admin.ts" {
  interface ManagerResource {
    listApiKeys(requestInit?: RequestInit): AsyncResult<ApiKeyOverview>;
    /** `key` completa: só existe nesta resposta. */
    createApiKey(
      body: { name: string; access: string; password: string },
      requestInit?: RequestInit,
    ): AsyncResult<ApiKey & { key: string }>;
    revokeApiKey(keyId: string, requestInit?: RequestInit): AsyncResult<ApiKey>;
  }
}

export function registerApiKeyMethods(): void {
  ManagerResource.prototype.listApiKeys = function (requestInit) {
    return this.request<ApiKeyOverview>("GET", "/api_keys", requestInit);
  };

  ManagerResource.prototype.createApiKey = function (body, requestInit) {
    return this.request<ApiKey & { key: string }>("POST", "/api_keys", requestInit, body);
  };

  ManagerResource.prototype.revokeApiKey = function (keyId, requestInit) {
    return this.request<ApiKey>("POST", `/api_keys/${keyId}/revoke`, requestInit, {});
  };
}
