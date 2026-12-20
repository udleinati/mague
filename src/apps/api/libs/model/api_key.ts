import { z } from "zod";
import { API_KEY_ACCESSES } from "$api/libs/postgres/schemas/api_key.ts";

export const apiKeyCreateSchema = z.object({
  name: z.string().trim().min(1, "O nome é obrigatório").max(60, "Nome até 60 caracteres"),
  access: z.enum(API_KEY_ACCESSES).default("read"),
  password: z.string().min(1, "A senha é obrigatória"),
});
