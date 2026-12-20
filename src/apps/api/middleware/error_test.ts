import { assertEquals, assertStringIncludes } from "@std/assert";
import { Hono } from "hono";
import { AppError } from "$api/libs/error/app_error.ts";
import { errorHandler } from "./error.ts";

// O log de erros é onde se investiga um incidente: o cid tem de ser o do path
// que a API autorizou, não o header que o cliente escreve.
Deno.test("errorHandler: o log grava o cid do path, não o header x-condominium-id", async () => {
  const app = new Hono();
  app.get("/v1/admin/condominiums/:cid/boom", () => {
    throw new AppError({ message: "x", statusCode: 404, code: "NOT_FOUND" });
  });
  app.onError(errorHandler);

  const lines: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => lines.push(args.map(String).join(" "));
  try {
    const res = await app.request("/v1/admin/condominiums/A/boom", {
      headers: { "x-condominium-id": "B" },
    });
    await res.body?.cancel();
  } finally {
    console.error = original;
  }

  assertStringIncludes(lines[0], "cid=A ");
});

Deno.test("errorHandler: erro da BD não mostra tabelas nem constraints ao cliente", async () => {
  const app = new Hono();
  app.get("/v1/x", () => {
    throw new AppError({
      message: "Já existe um registo com estes dados.",
      statusCode: 409,
      code: "UNIQUE_VIOLATION",
      detail: { sqlState: "23505", table: "user", constraint: "user_email_unique" },
    });
  });
  app.onError(errorHandler);
  const original = console.error;
  console.error = () => {};
  try {
    const body = await (await app.request("/v1/x")).json();
    assertEquals(body, {
      error: { code: "UNIQUE_VIOLATION", message: "Já existe um registo com estes dados." },
    });
  } finally {
    console.error = original;
  }
});
