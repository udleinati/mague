// As fotos de telemóvel enchiam o armazenamento. Reduzir não pode estragar um anexo nem
// impedir o upload. O programa verdadeiro é testado em `test_api/api_ai_key_test.ts`.

import { assertEquals } from "@std/assert";
import { shrinkImage } from "./shrink_image.ts";

const MB = 1024 * 1024;
const file = (filename: string, mimeType: string, size = 3 * MB) => ({
  filename,
  mimeType,
  bytes: new Uint8Array(size),
});
const small = () => Promise.resolve(new Uint8Array(10));
const never = () => Promise.reject(new Error("não devia ser chamado"));

Deno.test("uma foto grande fica em JPEG, com o nome a condizer", async () => {
  const jpg = await shrinkImage(file("fatura.JPG", "image/jpeg"), small);
  assertEquals([jpg.filename, jpg.mimeType, jpg.bytes.length], ["fatura.JPG", "image/jpeg", 10]);
  const png = await shrinkImage(file("Fatura 1.PNG", "image/png"), small);
  assertEquals([png.filename, png.mimeType, png.bytes.length], ["Fatura 1.jpg", "image/jpeg", 10]);
});

Deno.test("PDF, outros formatos, ficheiros pequenos e acima do limite ficam como vieram", async () => {
  for (
    const original of [
      file("a.pdf", "application/pdf"),
      file("a.heic", "image/heic"),
      file("a.jpg", "image/jpeg", 1000),
      file("a.jpg", "image/jpeg", 21 * MB),
    ]
  ) {
    assertEquals(await shrinkImage(original, never), original, original.mimeType);
  }
});

Deno.test("se falhar ou não compensar, guarda-se o original", async () => {
  const original = file("a.png", "image/png");
  assertEquals(await shrinkImage(original, never), original);
  assertEquals(await shrinkImage(original, () => Promise.resolve(new Uint8Array(0))), original);
  assertEquals(
    await shrinkImage(original, () => Promise.resolve(new Uint8Array(4 * MB))),
    original,
  );
});
