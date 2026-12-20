// Projection das API keys: nunca devolve o hash.

import type { ApiKeySelect } from "$api/libs/postgres/schemas/api_key.ts";

export type ApiKeyStatus = "active" | "revoked" | "expired" | "password_changed";

export function apiKeyStatus(row: ApiKeySelect, passwordChangedAt: Date | null): ApiKeyStatus {
  if (row.revokedAt) return "revoked";
  if (row.expiresAt <= new Date()) return "expired";
  if (row.passwordChangedAt?.getTime() !== passwordChangedAt?.getTime()) return "password_changed";
  return "active";
}

export function formatApiKeyForResponse(row: ApiKeySelect, passwordChangedAt: Date | null) {
  return {
    id: row.id,
    name: row.name,
    last4: row.last4,
    access: row.access,
    status: apiKeyStatus(row, passwordChangedAt),
    expiresAt: row.expiresAt,
    lastUsedAt: row.lastUsedAt,
    createdAt: row.createdAt,
  };
}
