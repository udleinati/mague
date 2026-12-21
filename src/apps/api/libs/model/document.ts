import { z } from "zod";

const note = z.string().max(2000).nullable();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const documentFolderCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  note: note.optional(),
  isPublic: z.boolean().default(false),
});

export const documentFolderUpdateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  note: note.optional(),
  isPublic: z.boolean().optional(),
});

export const documentUpdateSchema = z.object({
  name: z.string().trim().min(1).max(255).optional(),
  // undefined = mantém, null = limpa.
  date: isoDate.nullable().optional(),
  note: note.optional(),
  folderId: z.string().min(1).optional(),
});
