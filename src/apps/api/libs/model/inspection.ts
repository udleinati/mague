import { z } from "zod";

const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
const validityMonths = z.number().int().min(1).max(120);

export const inspectionItemCreateSchema = z.object({
  name: z.string().min(1, "Nome é obrigatório").max(200),
  validityMonths,
  notifyDaysBefore: z.number().int().min(0).max(365).optional(),
  notes: z.string().max(2000).nullable().optional(),
  /** Por omissão, ativo: aparece aos condóminos e conta para os alertas. */
  isActive: z.boolean().optional(),
});

export const inspectionItemUpdateSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  validityMonths: validityMonths.optional(),
  notifyDaysBefore: z.number().int().min(0).max(365).optional(),
  notes: z.string().max(2000).nullable().optional(),
  isActive: z.boolean().optional(),
});

export const inspectionCreateSchema = z.object({
  doneDate: z.string().regex(dateRegex, "Data deve ser YYYY-MM-DD"),
  /** Por omissão, a periodicidade do item. */
  validityMonths: validityMonths.optional(),
  supplierId: z.string().nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
});

export const inspectionUpdateSchema = z.object({
  doneDate: z.string().regex(dateRegex, "Data deve ser YYYY-MM-DD").optional(),
  validityMonths: validityMonths.optional(),
  supplierId: z.string().nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
});
