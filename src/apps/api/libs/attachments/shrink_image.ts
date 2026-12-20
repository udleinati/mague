// Reduz fotos JPEG e PNG antes de as guardar e tira-lhes os metadados (a foto de um
// telemóvel traz o local onde foi tirada). Usa o `gm` do container. Ver ADR 0006.

import { env } from "$config/env.ts";
import type { UploadArgs } from "./mod.ts";

// Abaixo disto não vale a pena mexer.
const MIN_BYTES = 500 * 1024;
// Uma folha A4 fotografada fica a cerca de 200 pontos por polegada: lê-se bem.
const MAX_SIDE = 2400;
const QUALITY = 80;
const TIMEOUT_MS = 20_000;
const FORMATS: Record<string, string> = { "image/jpeg": "jpeg", "image/png": "png" };

export type UploadedFile = Pick<UploadArgs, "filename" | "mimeType" | "bytes">;

/** Best-effort: se não der para reduzir, ou não compensar, devolve o ficheiro como veio. */
export async function shrinkImage(
  { filename, mimeType, bytes }: UploadedFile,
  convert: typeof toSmallJpeg = toSmallJpeg,
): Promise<UploadedFile> {
  const original = { filename, mimeType, bytes };
  const format = FORMATS[mimeType.toLowerCase().trim()];
  // Acima do limite de upload fica como está, para ser recusado.
  if (!format || bytes.length < MIN_BYTES || bytes.length > env.upload.maxFileSizeBytes) {
    return original;
  }
  try {
    const small = await convert(bytes, format);
    if (small.length === 0 || small.length >= bytes.length) return original;
    return {
      filename: format === "png" ? filename.replace(/\.png$/i, "") + ".jpg" : filename,
      mimeType: "image/jpeg",
      bytes: small,
    };
  } catch (e) {
    console.warn("[attachments] foto guardada sem reduzir:", (e as Error).message.trim());
    return original;
  }
}

async function toSmallJpeg(bytes: Uint8Array, format: string): Promise<Uint8Array> {
  const box = `${MAX_SIDE}x${MAX_SIDE}`;
  const child = new Deno.Command("gm", {
    args: [
      "convert",
      // Uma imagem pequena em bytes pode ocupar gigabytes depois de aberta.
      ...["-limit", "Pixels", "100MP", "-limit", "Memory", "1GB", "-limit", "Disk", "0"],
      ...["-size", box, `${format}:-`],
      ...["-auto-orient", "-background", "white", "-flatten", "-resize", `${box}>`],
      // Fica só o perfil de cor, sem ele as cores mudam.
      ...["+profile", "!icc,*", "-quality", String(QUALITY), "jpeg:-"],
    ],
    stdin: "piped",
    stdout: "piped",
    stderr: "piped",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).spawn();
  const writer = child.stdin.getWriter();
  // Se o programa parar a meio, o erro que interessa é o dele.
  const sent = writer.write(bytes).then(() => writer.close()).catch(() => {});
  const [{ code, stdout, stderr }] = await Promise.all([child.output(), sent]);
  if (code !== 0) {
    throw new Error(`gm exit ${code}: ${new TextDecoder().decode(stderr).slice(0, 200)}`);
  }
  return stdout;
}
