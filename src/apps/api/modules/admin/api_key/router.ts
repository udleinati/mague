import { Hono } from "hono";
import type { ApiEnv } from "$api/middleware/api_auth.ts";
import { postgres } from "$api/libs/postgres/postgres.ts";
import { createApiKey, listApiKeys, revokeApiKey } from "./handlers.ts";

export const apiKeyRoutes = () => {
  const route = new Hono<ApiEnv>();
  const basePath = "/api_keys";

  route.get(basePath, (ctx) => listApiKeys(ctx, postgres));
  route.post(basePath, (ctx) => createApiKey(ctx, postgres));
  route.post(`${basePath}/:keyId/revoke`, (ctx) => revokeApiKey(ctx, postgres));

  return route;
};
